import type { AiUsageDetection, ScanResult } from "@systima/comply";
import type { Engine } from "../src/index.js";

/** Shared fakes: a minimal engine result pointing at the acme-fintech fixture. */

export const FIXTURE_DIR = new URL("../../../e2e/fixtures/acme-fintech", import.meta.url)
  .pathname;

export function fakeDetection(over: Partial<AiUsageDetection> = {}): AiUsageDetection {
  return {
    filePath: "src/score.ts",
    lineNumber: 13,
    frameworkId: "openai",
    frameworkName: "OpenAI",
    frameworkCategory: "llm_provider",
    detectionType: "import",
    confidence: "high",
    riskSignals: ["high"],
    matchedText: "client.chat.completions.create",
    isDevelopmentDependency: false,
    ...over,
  };
}

export function fakeScanResult(detections: AiUsageDetection[]): ScanResult {
  return {
    timestamp: "2026-07-19T12:00:00.000Z",
    scanPath: FIXTURE_DIR,
    scanMode: "full",
    discoveryMode: true,
    systems: [],
    undeclaredSystems:
      detections.length > 0
        ? [{ detections, suggestedRiskLevel: "high", reason: "fake engine for tests" }]
        : [],
    globalFindings: [],
    summary: {
      totalSystems: 0,
      totalDetections: detections.length,
      totalFindings: 0,
      findingsBySeverity: { critical: 0, fail: 0, warning: 0, info: 0 },
      overallComplianceScore: 0,
      highestRiskLevel: "high",
      classificationChanged: false,
    },
  };
}

export function fakeEngine(detections: AiUsageDetection[]): Engine {
  return {
    scan: async () => fakeScanResult(detections),
    // Keep in sync with e2e/fixtures/acme-fintech — a stale list here silently
    // hides detectors whose seeded violation lives in a missing file.
    walk: async () => ["src/score.ts", "src/ui.ts", "src/config.ts", "README.md"],
  };
}
