import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { readWithinRoot } from "./fs.js";

const IGNORED_DIRS = new Set([".git", "node_modules", ".complyloop", "dist", "build", "coverage"]);
const MAX_FILES = 2_000;
const MAX_BYTES_PER_FILE = 256 * 1024;
const MAX_INSPECT_BYTES = 8 * 1024;
const REVIEWABLE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".java", ".go", ".rs", ".rb", ".php",
  ".md", ".markdown", ".json", ".yaml", ".yml", ".toml", ".ini", ".sql", ".html", ".css", ".txt", ".csv", ".xml", ".env",
]);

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
  if (files.length >= MAX_FILES) return files;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (files.length >= MAX_FILES) break;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) await collect(root, join(dir, entry.name), files);
      continue;
    }
    const ext = entry.name.slice(entry.name.lastIndexOf(".")).toLowerCase();
    if (!REVIEWABLE_EXTENSIONS.has(ext)) continue;
    const path = join(dir, entry.name);
    try {
      const content = await readFile(path, "utf-8");
      if (Buffer.byteLength(content) <= MAX_BYTES_PER_FILE) files.push({ path: relative(root, path), content });
    } catch {
      // A file can disappear or be unreadable during a scan; omit it from the snapshot.
    }
  }
  return files;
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
    `Project files reviewed: ${files.length}${files.length >= MAX_FILES ? " (review limit reached)" : ""}`,
    `AI features: ${conciseSignals.includes("AI capabilities") ? "found" : "not clearly identified"}`,
    `People or accounts: ${conciseSignals.includes("People and customer records") || conciseSignals.includes("Sign-in and account handling") ? "found" : "not clearly identified"}`,
    personalDataLine,
    `Activity records: ${conciseSignals.includes("Activity records and audit trail") ? "found" : "not clearly identified"}`,
    "These are preliminary observations from the project files, not final conclusions.",
  ].join("\n");
  const details = [
    "LOCAL PRODUCT UNDERSTANDING FOR THE ASSISTANT (observed locally; do not present heuristics as certainty)",
    `Source files inspected: ${files.length}${files.length >= MAX_FILES ? " (bounded at the safety limit)" : ""}`,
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
