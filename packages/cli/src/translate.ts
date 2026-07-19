import { relative, sep } from "node:path";
import type { AiUsageDetection, FrameworkCategory, ScanResult } from "@systima/comply";
import type { DetectedSystem, SystemKind } from "@complyloop/shared";
import type { AiCallSite, ScannedFile } from "@complyloop/detectors";

/** Pure translation @systima/comply → ComplyLoop contracts (PLAN.md §0 wiring).
 * Detectors never see engine types; everything crosses as ScanContext. */

/** Normalize an engine-reported path to repo-relative POSIX form. */
export function toRepoPath(scanPath: string, filePath: string): string {
  const abs = filePath.startsWith("/") ? filePath : `${scanPath}/${filePath}`;
  const rel = relative(scanPath, abs).split(sep).join("/");
  return rel.startsWith("..") ? filePath : rel;
}

/** Every detection the engine produced, declared systems first. */
export function collectDetections(result: ScanResult): AiUsageDetection[] {
  return [
    ...result.systems.flatMap((s) => s.detections),
    ...result.undeclaredSystems.flatMap((u) => u.detections),
  ];
}

/** Model-invocation call patterns.
 *
 * The engine reports the IMPORT line, not the call line. Anchoring detector
 * windows on imports produced false positives on real repos (a 442-line file
 * with the import on line 49 and the call — plus its logging — on line 296),
 * so we locate the real invocation lines in the file ourselves.
 *
 * Deliberately excludes very generic members (`run`, `call`, `stream`): they
 * appear in non-AI code inside the same file and a wrong call site becomes a
 * wrong finding. Missing an exotic pattern only costs recall (§5 1.2). */
const INVOCATION =
  /\.\s*(?:chat\s*\.\s*completions\s*\.\s*create|completions\s*\.\s*create|messages\s*\.\s*create|responses\s*\.\s*create|embeddings\s*\.\s*create|images\s*\.\s*generate|audio\s*\.\s*transcriptions\s*\.\s*create|createChatCompletion|createCompletion|generateContentStream|generateContent|generate_content|countTokens|sendMessage|send_message|ainvoke|invoke|apredict|predict|acomplete|complete|embed_documents|embed_query|embed|transcribe)\s*\(/;

/** Files whose AI usage we could see at all (import-level evidence). */
export function detectionsToAiFiles(scanPath: string, detections: AiUsageDetection[]): string[] {
  return [
    ...new Set(
      detections
        .filter((d) => d.detectionType === "import")
        .map((d) => toRepoPath(scanPath, d.filePath)),
    ),
  ].sort();
}

/** Resolve real invocation sites inside the files the engine flagged.
 * Returns [] for a file that imports an SDK but never calls it — correct:
 * a re-export or type-only import is not a model call. */
export function detectionsToCallSites(
  scanPath: string,
  detections: AiUsageDetection[],
  files: ScannedFile[],
): AiCallSite[] {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const sites: AiCallSite[] = [];

  for (const path of detectionsToAiFiles(scanPath, detections)) {
    const file = byPath.get(path);
    if (!file) continue;
    const frameworkId =
      detections.find((d) => toRepoPath(scanPath, d.filePath) === path)?.frameworkId ?? "unknown";

    file.content.split("\n").forEach((text, i) => {
      const match = text.match(INVOCATION);
      if (!match) return;
      sites.push({ path, line: i + 1, frameworkId, matchedText: match[0].trim() });
    });
  }
  return sites;
}

const KIND_BY_CATEGORY: Record<FrameworkCategory, SystemKind> = {
  llm_provider: "llm_api",
  agent_framework: "agent",
  ml_framework: "ml_model",
  computer_vision: "ml_model",
  nlp_embeddings: "ml_model",
  ai_infrastructure: "other",
};

function systemKind(detections: AiUsageDetection[]): SystemKind {
  const ranked: SystemKind[] = ["agent", "llm_api", "ml_model", "other"];
  const kinds = new Set(detections.map((d) => KIND_BY_CATEGORY[d.frameworkCategory] ?? "other"));
  return ranked.find((k) => kinds.has(k)) ?? "other";
}

function entryPoints(scanPath: string, detections: AiUsageDetection[]): string[] {
  return [...new Set(detections.map((d) => toRepoPath(scanPath, d.filePath)))].sort();
}

/** Group engine detections into §4.1 systems: declared systems keep their
 * names; undeclared groups become auto-detected systems. */
export function detectionsToSystems(scanPath: string, result: ScanResult): DetectedSystem[] {
  const systems: DetectedSystem[] = [];
  let n = 0;
  // Skip groups the engine reports with no detections — they would otherwise
  // appear in the inventory as a system with no frameworks and no entry points.
  for (const s of result.systems.filter((s) => s.detections.length > 0)) {
    systems.push({
      id: `sys-${++n}`,
      label: s.systemName,
      kind: systemKind(s.detections),
      frameworks_detected: [...new Set(s.detections.map((d) => d.frameworkId))].sort(),
      entry_points: entryPoints(scanPath, s.detections),
    });
  }
  for (const u of result.undeclaredSystems.filter((u) => u.detections.length > 0)) {
    const frameworks = [...new Set(u.detections.map((d) => d.frameworkId))].sort();
    systems.push({
      id: `sys-${++n}`,
      label: `auto-detected: ${frameworks.join(", ")}`,
      kind: systemKind(u.detections),
      frameworks_detected: frameworks,
      entry_points: entryPoints(scanPath, u.detections),
    });
  }
  return systems;
}

/** A system for AI reached over HTTP with no SDK import — otherwise a gateway-
 * based product would show an empty inventory even when findings exist.
 * `kind: "other"` is honest: the endpoint alone does not tell us whether it is
 * an LLM, a video model, or an embedding service. The founder sets the real
 * kind and risk tier during intake (§8.2, human-in-the-loop). */
export function httpUsageToSystem(aiFiles: string[], idIndex: number): DetectedSystem | undefined {
  if (aiFiles.length === 0) return undefined;
  return {
    id: `sys-${idIndex}`,
    label: "auto-detected: AI endpoints called over HTTP (no SDK import)",
    kind: "other",
    frameworks_detected: ["http-ai-endpoint"],
    entry_points: [...aiFiles].sort(),
  };
}

/** Attach a finding to the system whose entry points contain its first
 * location; undefined when it belongs to no detected system. */
export function systemForPath(
  systems: DetectedSystem[],
  path: string | undefined,
): string | undefined {
  if (!path) return undefined;
  return systems.find((s) => s.entry_points.includes(path))?.id;
}
