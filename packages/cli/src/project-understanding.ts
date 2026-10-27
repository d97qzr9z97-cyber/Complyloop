import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { readWithinRoot, resolveWithinRoot } from "./fs.js";

const IGNORED_DIRS = new Set([
  ".git", "node_modules", ".complyloop", "dist", "build", "coverage",
  ".agents", ".claude", ".cursor", ".codex", ".windsurf", ".roo", ".mcp", ".github", ".vercel", ".graphify",
]);
const MAX_INSPECT_BYTES = 8 * 1024;
export const REVIEW_CHUNK_BYTES = 4 * 1024;
const LINE_TRUNCATION_MARKER = " …[line truncated]";
const MAX_FILES = 2_000;
const MAX_BYTES_PER_FILE = 256 * 1024;
const REVIEWABLE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".java", ".go", ".rs", ".rb", ".php", ".swift", ".kt", ".kts", ".c", ".h", ".cpp", ".hpp", ".cs", ".sh", ".bash", ".zsh", ".fish", ".r",
  ".md", ".markdown", ".json", ".yaml", ".yml", ".toml", ".ini", ".sql", ".html", ".css", ".scss", ".vue", ".svelte", ".txt", ".csv", ".xml",
]);
const REVIEWABLE_FILENAMES = new Set(["Dockerfile", "Makefile", "Gemfile", "Rakefile", "Procfile"]);
const AGENT_DOCUMENT_NAMES = new Set([
  "agent.md", "agents.md", "claude.md", "codex.md", "copilot.md", "gemini.md",
  "mcp.md", "skill.md", "skills.md", "contributing.md",
]);

function isReviewableFile(entryName: string): boolean {
  const lowerName = entryName.toLowerCase();
  if (AGENT_DOCUMENT_NAMES.has(lowerName) || lowerName === ".mcp.json" || lowerName.startsWith(".env")) return false;
  if (lowerName.endsWith(".env") || lowerName.includes("secret") || lowerName.endsWith(".pem") || lowerName.endsWith(".key")) return false;
  if (lowerName.endsWith(".md") && /(agent|skill|mcp)/.test(lowerName)) return false;
  if (lowerName.endsWith(".md")) return /^readme(?:\.[^.]+)?\.md$|^readme\.md$/i.test(entryName);
  const ext = lowerName.slice(lowerName.lastIndexOf("."));
  return REVIEWABLE_EXTENSIONS.has(ext) || REVIEWABLE_FILENAMES.has(entryName);
}

interface SourceFile {
  path: string;
  content: string;
}

export interface ProjectUnderstanding {
  /** Short text shown to the person running the assessment. */
  summary: string;
  /** Bounded, path-aware context supplied to the local assistant only. */
  details: string;
  files: number;
  paths: string[];
  languages: Record<string, number>;
  signals: string[];
  sourceHash: string;
}

/** Read one repository-relative source file for the local assistant. The
 * assistant receives bounded content, never an arbitrary absolute path, so it
 * can reason from real evidence without weakening the local-only boundary. */
export async function inspectProjectFile(scanPath: string, relativePath: string): Promise<string> {
  const content = await readWithinRoot(scanPath, relativePath);
  if (Buffer.byteLength(content) <= MAX_INSPECT_BYTES)
    return `FILE: ${relativePath}\n\n${content}`;
  return `FILE: ${relativePath} (truncated to ${MAX_INSPECT_BYTES} bytes)\n\n${content.slice(0, MAX_INSPECT_BYTES)}`;
}

async function collect(root: string, dir = root, files: SourceFile[] = []): Promise<SourceFile[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (files.length >= MAX_FILES) break;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) await collect(root, join(dir, entry.name), files);
      continue;
    }
    if (!isReviewableFile(entry.name)) continue;
    const path = join(dir, entry.name);
    try {
      const safePath = resolveWithinRoot(root, relative(root, path));
      const content = await readFile(safePath, "utf-8");
      if (Buffer.byteLength(content) <= MAX_BYTES_PER_FILE)
        files.push({ path: relative(root, path), content });
    } catch {
      // A file can disappear or be unreadable during a scan; omit it from the snapshot.
    }
  }
  return files;
}

export interface ProjectReviewChunk {
  file_index: number;
  file_path: string;
  line_start: number;
  line_end: number;
  total_files: number;
  next_cursor: { file_index: number; line_start: number } | null;
  content: string;
}

export interface ReviewManifest {
  paths: string[];
  hash: string;
}

function hashManifest(files: SourceFile[]): string {
  return createHash("sha256")
    .update(files.map((file) => `${file.path}\0${createHash("sha256").update(file.content).digest("hex")}`).join("\0"))
    .digest("hex");
}

export async function createReviewManifest(scanPath: string): Promise<ReviewManifest> {
  const files = await collect(scanPath);
  const paths = files.map((file) => file.path);
  return {
    paths,
    hash: hashManifest(files),
  };
}

/** Return the next complete-line chunk in a deterministic repository walk.
 * The caller must advance using `next_cursor`; this makes it possible to prove
 * that the local model has been shown every line before it reaches a conclusion. */
export async function reviewProjectChunk(
  scanPath: string,
  fileIndex = 0,
  lineStart = 1,
  manifest?: ReviewManifest,
): Promise<ProjectReviewChunk> {
  const files = await collect(scanPath);
  const activeManifest = manifest ?? await createReviewManifest(scanPath);
  const currentPaths = files.map((file) => file.path);
  const currentHash = hashManifest(files);
  if (currentHash !== activeManifest.hash || currentPaths.length !== activeManifest.paths.length)
    throw new Error("repository review manifest changed; restart the assessment to refresh the source snapshot");
  if (fileIndex < 0 || lineStart < 1 || fileIndex >= files.length) {
    throw new Error(`invalid repository review cursor: ${fileIndex}:${lineStart}`);
  }
  const file = files[fileIndex]!;
  const lines = file.content.split(/\r?\n/);
  let lineEnd = lineStart - 1;
  let bytes = 0;
  const selected: string[] = [];
  for (let index = lineStart - 1; index < lines.length; index++) {
    const line = lines[index]!;
    const lineBytes = Buffer.byteLength(line, "utf-8") + 1;
    if (selected.length > 0 && bytes + lineBytes > REVIEW_CHUNK_BYTES) break;
    const available = Math.max(0, REVIEW_CHUNK_BYTES - bytes - Buffer.byteLength(`${index + 1}: `, "utf-8"));
    const encoded = Buffer.from(line, "utf-8");
    const markerBytes = Buffer.byteLength(LINE_TRUNCATION_MARKER, "utf-8");
    const content = encoded.length > available
      ? `${encoded.subarray(0, Math.max(0, available - markerBytes)).toString("utf-8")}${LINE_TRUNCATION_MARKER}`
      : line;
    selected.push(`${index + 1}: ${content}`);
    bytes += Buffer.byteLength(`${index + 1}: ${content}`, "utf-8") + 1;
    lineEnd = index + 1;
  }
  const next_cursor = lineEnd < lines.length
    ? { file_index: fileIndex, line_start: lineEnd + 1 }
    : fileIndex + 1 < files.length
      ? { file_index: fileIndex + 1, line_start: 1 }
      : null;
  return {
    file_index: fileIndex,
    file_path: file.path,
    line_start: lineStart,
    line_end: lineEnd,
    total_files: files.length,
    next_cursor,
    content: selected.join("\n"),
  };
}

function matchedPaths(files: SourceFile[], pattern: RegExp): string[] {
  return files.filter((file) => pattern.test(file.content)).map((file) => file.path).slice(0, 8);
}

/** Build a bounded, local-only fact sheet for the conversational agent. */
export async function inspectProject(scanPath: string, personalDataSignals = 0): Promise<ProjectUnderstanding> {
  const files = await collect(scanPath);
  const sourceHash = createHash("sha256")
    .update(files.map((file) => `${file.path}\0${file.content}`).join("\0"))
    .digest("hex");
  const languages = files.reduce<Record<string, number>>((counts, file) => {
    const ext = file.path.slice(file.path.lastIndexOf(".")).toLowerCase() || "(none)";
    counts[ext] = (counts[ext] ?? 0) + 1;
    return counts;
  }, {});
  const signals: string[] = [];
  const addSignal = (label: string, pattern: RegExp) => {
    const paths = matchedPaths(files, pattern);
    if (paths.length > 0) signals.push(`${label}: ${paths.join(", ")}`);
  };

  addSignal("Sign-in and account handling", /\b(login|logIn|signIn|signUp|register|session|oauth|jwt|passport|auth)\b/i);
  addSignal("People and customer records", /\b(user|account|profile|customer|member|tenant)\b/i);
  addSignal("Personal information", /\b(email|phone|address|dateOfBirth|dob|passport|national.?id|health|payment|credit.?card)\b/i);
  addSignal("AI capabilities", /\b(openai|anthropic|gemini|llama|hugging.?face|langchain|embedding|inference|chat\.completions)\b/i);
  addSignal("Activity records and audit trail", /\b(audit.?log|auditTrail|logger|logging|observability|telemetry)\b/i);
  if (personalDataSignals > 0) signals.push(`The scan also found ${personalDataSignals} personal-information signal(s).`);
  if (signals.length === 0) signals.push("No clear product signals were found in the project materials reviewed.");

  const languageSummary = Object.entries(languages)
    .sort((a, b) => b[1] - a[1])
    .map(([language, count]) => `${language} (${count})`)
    .join(", ");
  const conciseSignals = signals
    .filter((signal) => !signal.startsWith("The scan also found"))
    .map((signal) => signal.split(":", 1)[0] ?? signal);
  const personalDataLine = personalDataSignals > 0
    ? `Personal information: may be involved (${personalDataSignals} signals found)`
    : conciseSignals.includes("Personal information")
      ? "Personal information: may be involved"
      : "Personal information: not clearly identified";
  const concise = [
    `Project files reviewed: ${files.length}`,
    `AI features: ${conciseSignals.includes("AI capabilities") ? "found" : "not clearly identified"}`,
    `People or accounts: ${conciseSignals.includes("People and customer records") || conciseSignals.includes("Sign-in and account handling") ? "found" : "not clearly identified"}`,
    personalDataLine,
    `Activity records: ${conciseSignals.includes("Activity records and audit trail") ? "found" : "not clearly identified"}`,
    "These are preliminary observations from the project files, not final conclusions.",
  ].join("\n");
  const details = [
    "LOCAL PRODUCT UNDERSTANDING FOR THE ASSISTANT (observed locally; do not present heuristics as certainty)",
    `Source files inspected: ${files.length}`,
    `Languages/extensions: ${languageSummary || "none"}`,
    "Signals:",
    ...signals.map((signal) => `- ${signal}`),
    "Available project files:",
    ...files.map((file) => `- ${file.path}`),
  ].join("\n");
  return {
    files: files.length,
    paths: files.map((file) => file.path),
    languages,
    signals,
    sourceHash,
    summary: concise,
    details,
  };
}

/** Read a user-approved source path with stable line numbers and a hard output cap. */
export async function readProjectFile(scanPath: string, requestedPath: string): Promise<string> {
  const relativePath = requestedPath.replace(/^[/\\]+/, "");
  const file = (await collect(scanPath)).find((entry) => entry.path === relativePath);
  if (!file) return JSON.stringify({ ok: false, error: `source file not found or unsupported: ${requestedPath}` });
  const lines = file.content.split(/\r?\n/).slice(0, 240);
  return JSON.stringify({
    ok: true,
    path: file.path,
    lines: lines.map((line, index) => `${index + 1}: ${line}`).join("\n"),
    truncated: file.content.split(/\r?\n/).length > lines.length,
  });
}

/** Search source text locally and return bounded path/line evidence. */
export async function searchProjectSource(scanPath: string, query: string): Promise<string> {
  const term = query.trim().slice(0, 120);
  if (!term) return JSON.stringify({ ok: false, error: "source search query is empty" });
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const matches = [] as { path: string; lines: string[] }[];
  for (const file of await collect(scanPath)) {
    const lines = file.content.split(/\r?\n/).flatMap((line, index) =>
      pattern.test(line) ? [`${index + 1}: ${line.slice(0, 240)}`] : [],
    );
    if (lines.length > 0) matches.push({ path: file.path, lines: lines.slice(0, 8) });
    if (matches.length >= 12) break;
  }
  return JSON.stringify({ ok: true, query: term, matches });
}
