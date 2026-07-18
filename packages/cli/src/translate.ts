import { relative, sep } from "node:path";
import type { AiUsageDetection, FrameworkCategory, ScanResult } from "@systima/comply";
import type { DetectedSystem, SystemKind } from "@complyloop/shared";
import type { AiCallSite } from "@complyloop/detectors";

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

/** Call sites for ScanContext: only in-code (`import`) detections are
 * invocation sites — dependency/config detections carry no call line. */
export function detectionsToCallSites(
  scanPath: string,
  detections: AiUsageDetection[],
): AiCallSite[] {
  return detections
    .filter((d) => d.detectionType === "import")
    .map((d) => ({
      path: toRepoPath(scanPath, d.filePath),
      line: d.lineNumber,
      frameworkId: d.frameworkId,
      matchedText: d.matchedText,
    }));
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
  for (const s of result.systems) {
    systems.push({
      id: `sys-${++n}`,
      label: s.systemName,
      kind: systemKind(s.detections),
      frameworks_detected: [...new Set(s.detections.map((d) => d.frameworkId))].sort(),
      entry_points: entryPoints(scanPath, s.detections),
    });
  }
  for (const u of result.undeclaredSystems) {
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

/** Attach a finding to the system whose entry points contain its first
 * location; undefined when it belongs to no detected system. */
export function systemForPath(
  systems: DetectedSystem[],
  path: string | undefined,
): string | undefined {
  if (!path) return undefined;
  return systems.find((s) => s.entry_points.includes(path))?.id;
}
