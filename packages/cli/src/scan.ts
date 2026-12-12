import { existsSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import {
  FINDINGS_FORMAT_VERSION,
  FindingsFile,
  MAX_CONTEXT_CHARS,
  type Finding,
} from "@complyloop/shared";
import {
  DETECTORS,
  discoverDocuments,
  discoverEndpoints,
  discoverHttpAiUsage,
  discoverPersonalData,
  extractHeadings,
  runDetectors,
  type ScanContext,
  type ScannedFile,
} from "@complyloop/detectors";
import { ENGINE_VERSION, systimaEngine, type Engine } from "./engine.js";
import { readWithinRoot, ScanPathBoundaryError } from "./fs.js";
import {
  collectDetections,
  detectionsToAiFiles,
  detectionsToCallSites,
  detectionsToSystems,
  httpUsageToSystem,
  systemForPath,
} from "./translate.js";

/** complyloop scan — the client-side artifact (§1.3 trust boundary). Emits
 * the §4.1 findings file: control-mapped facts, no source beyond the optional
 * ≤120-char context line (strippable with --no-context). */

const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".java",
  ".kt",
  ".rb",
  ".php",
  ".cs",
  ".rs",
  ".swift",
]);
const MAX_FILE_BYTES = 512 * 1024;

/** Markdown is read separately from source: document discovery falls back to a
 * file's own headings when its name says nothing (`notes-2024.md` whose H1 is
 * "Personal Data Impact Assessment"). Only markdown — PDFs and .docx need real
 * parsers and belong to Phase 2 docanalysis, so those match on filename alone. */
const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"]);
const MAX_DOC_BYTES = 256 * 1024;

async function readDocHeadings(
  scanPath: string,
  paths: string[],
): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const path of paths) {
    if (!MARKDOWN_EXTENSIONS.has(ext(path))) continue;
    try {
      const content = await readWithinRoot(scanPath, path);
      if (Buffer.byteLength(content) > MAX_DOC_BYTES) continue;
      const headings = extractHeadings(content);
      if (headings.length > 0) out[path] = headings;
    } catch (err) {
      if (err instanceof ScanPathBoundaryError) throw err;
      // unreadable file — skip, never abort the scan
    }
  }
  return out;
}

const ext = (p: string) => p.slice(p.lastIndexOf("."));

async function readSources(scanPath: string, paths: string[]): Promise<ScannedFile[]> {
  const out: ScannedFile[] = [];
  for (const path of paths) {
    if (!SOURCE_EXTENSIONS.has(ext(path))) continue;
    try {
      const content = await readWithinRoot(scanPath, path);
      if (Buffer.byteLength(content) <= MAX_FILE_BYTES) out.push({ path, content });
    } catch (err) {
      if (err instanceof ScanPathBoundaryError) throw err;
      // unreadable file (permissions, race with deletion) — skip, never abort the scan
    }
  }
  return out;
}

export interface ScanCommandOptions {
  scanPath: string;
  /** ISO datetime, caller-supplied for determinism (§8.6) */
  startedAt: string;
  repoLabel: string;
  commit?: string;
  /** strip context lines (the client's --no-context escape hatch) */
  includeContext: boolean;
  outFile?: string;
  /** test seam — defaults to the pinned systima engine */
  engine?: Engine;
  /** Optional UX hook. Core stays UX-agnostic; main.ts wires it to a progress
   *  bar. Events are emitted in a stable order so tests can assert on them. */
  onProgress?: (e: ScanProgress) => void;
}

/** Stable progress event stream. discriminant: `phase`. The CLI renders a
 *  multi-phase single-line bar from these; tests assert on ordering. Variants
 *  with `error` carry a message so the UI can render a non-fatal warning
 *  (e.g. an unreadable file during the read phase) without aborting. */
export type ScanProgress =
  | { phase: "walk"; files: number }
  | { phase: "translate"; callSites: number; aiFiles: number }
  | { phase: "detect"; detector: string; fired: number }
  | { phase: "write"; out: string };

export interface ScanCommandResult {
  file: FindingsFile;
  detectionCount: number;
  warnings: string[];
}

export async function runScan(opts: ScanCommandOptions): Promise<ScanCommandResult> {
  const engine = opts.engine ?? systimaEngine;
  const emit = opts.onProgress ?? (() => {});

  // Fail fast on a bad target (§3 "validate at every system boundary"). Both
  // the engine and the walker return empty for a path that does not exist, so
  // a typo'd or wrongly-relative path otherwise renders as a clean
  // "scanned 0 files" — the most dangerous possible output for a compliance
  // scanner, since it reads as "nothing to worry about".
  if (!existsSync(opts.scanPath)) {
    throw new Error(`scan path does not exist: ${opts.scanPath}`);
  }
  if (!statSync(opts.scanPath).isDirectory()) {
    throw new Error(`scan path is not a directory: ${opts.scanPath}`);
  }

  const [result, walked] = await Promise.all([engine.scan(opts.scanPath), engine.walk(opts.scanPath)]);
  emit({ phase: "walk", files: walked.length });
  const files = await readSources(opts.scanPath, walked);

  const detections = collectDetections(result);

  // Engine detections (SDK imports) + engine-independent HTTP discovery, so a
  // gateway-based codebase is never invisible (PLAN §0 blind spot).
  const http = discoverHttpAiUsage(files);
  const engineAiFiles = detectionsToAiFiles(opts.scanPath, detections);
  const ctx: ScanContext = {
    files,
    callSites: [...detectionsToCallSites(opts.scanPath, detections, files), ...http.callSites],
    aiFiles: [...new Set([...engineAiFiles, ...http.aiFiles])].sort(),
  };
  emit({ phase: "translate", callSites: ctx.callSites.length, aiFiles: ctx.aiFiles?.length ?? 0 });

  const systems = detectionsToSystems(opts.scanPath, result);
  const httpOnlyFiles = http.aiFiles.filter((f) => !engineAiFiles.includes(f));
  const httpSystem = httpUsageToSystem(httpOnlyFiles, systems.length + 1);
  if (httpSystem) systems.push(httpSystem);
  const detectorsRun: string[] = [];
  const raw = runDetectors(ctx, DETECTORS, (d, fired) => {
    detectorsRun.push(d.id);
    emit({ phase: "detect", detector: d.id, fired });
  });

  const findings: Finding[] = raw.map((r, i) => ({
    id: `f-${String(i + 1).padStart(3, "0")}`,
    detector: r.detector,
    ...(systemForPath(systems, r.locations[0]?.path) !== undefined && {
      system: systemForPath(systems, r.locations[0]?.path),
    }),
    severity: r.severity,
    locations: r.locations,
    count: r.count,
    ...(opts.includeContext &&
      r.context !== undefined && { context: r.context.slice(0, MAX_CONTEXT_CHARS) }),
    data: r.data ?? {},
  }));

  // Scope discovery: what applies to this client, and what evidence do they
  // already have? Kept out of `findings` — these feed a question, not a score
  // (§4.1 `discovered`). Personal-data context lines honour --no-context like
  // every other source excerpt: the trust boundary has no exceptions.
  const personalData = discoverPersonalData(files);
  const docHeadings = await readDocHeadings(opts.scanPath, walked);
  const documents = discoverDocuments(walked, docHeadings);
  const endpoints = discoverEndpoints(files, {
    ...(ctx.aiFiles !== undefined && { aiFiles: ctx.aiFiles }),
    personalDataPaths: personalData.signals.map((s) => s.path),
  });
  const discovered = {
    personal_data: personalData.signals.map((s) => ({
      category: s.category,
      path: s.path,
      line: s.line,
      match: s.match,
      ...(opts.includeContext && { context: s.context }),
    })),
    documents,
    endpoints,
  };

  const file = FindingsFile.parse({
    complyloop_findings: FINDINGS_FORMAT_VERSION,
    discovered,
    scan: {
      tool_version: ENGINE_VERSION,
      started_at: opts.startedAt,
      repo_label: opts.repoLabel,
      ...(opts.commit !== undefined && { commit: opts.commit }),
      file_count: walked.length,
      context_included: opts.includeContext,
      detectors_run: detectorsRun,
    },
    systems,
    findings,
  });

  if (opts.outFile) {
    await writeFile(opts.outFile, `${JSON.stringify(file, null, 2)}\n`, "utf-8");
    emit({ phase: "write", out: opts.outFile });
  }
  return { file, detectionCount: detections.length, warnings: result.scanWarnings ?? [] };
}
