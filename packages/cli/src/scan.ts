import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  FINDINGS_FORMAT_VERSION,
  FindingsFile,
  MAX_CONTEXT_CHARS,
  type Finding,
} from "@complyloop/shared";
import {
  discoverHttpAiUsage,
  runDetectors,
  type ScanContext,
  type ScannedFile,
} from "@complyloop/detectors";
import { ENGINE_VERSION, systimaEngine, type Engine } from "./engine.js";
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

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py"]);
const MAX_FILE_BYTES = 512 * 1024;

const ext = (p: string) => p.slice(p.lastIndexOf("."));

async function readSources(scanPath: string, paths: string[]): Promise<ScannedFile[]> {
  const out: ScannedFile[] = [];
  for (const path of paths) {
    if (!SOURCE_EXTENSIONS.has(ext(path))) continue;
    try {
      const content = await readFile(join(scanPath, path), "utf-8");
      if (Buffer.byteLength(content) <= MAX_FILE_BYTES) out.push({ path, content });
    } catch {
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
}

export interface ScanCommandResult {
  file: FindingsFile;
  detectionCount: number;
}

export async function runScan(opts: ScanCommandOptions): Promise<ScanCommandResult> {
  const engine = opts.engine ?? systimaEngine;

  const [result, walked] = await Promise.all([engine.scan(opts.scanPath), engine.walk(opts.scanPath)]);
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

  const systems = detectionsToSystems(opts.scanPath, result);
  const httpOnlyFiles = http.aiFiles.filter((f) => !engineAiFiles.includes(f));
  const httpSystem = httpUsageToSystem(httpOnlyFiles, systems.length + 1);
  if (httpSystem) systems.push(httpSystem);
  const raw = runDetectors(ctx);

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

  const file = FindingsFile.parse({
    complyloop_findings: FINDINGS_FORMAT_VERSION,
    scan: {
      tool_version: ENGINE_VERSION,
      started_at: opts.startedAt,
      repo_label: opts.repoLabel,
      ...(opts.commit !== undefined && { commit: opts.commit }),
      file_count: walked.length,
      context_included: opts.includeContext,
    },
    systems,
    findings,
  });

  if (opts.outFile) await writeFile(opts.outFile, `${JSON.stringify(file, null, 2)}\n`, "utf-8");
  return { file, detectionCount: detections.length };
}
