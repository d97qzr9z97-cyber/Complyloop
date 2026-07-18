import { readFileSync, readdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { runDetectors, type ScanContext } from "../src/index.js";

/** End-to-end-ish: run all detectors against the seeded acme-fintech fixture.
 * Every seeded violation this milestone's detectors cover must be found. */

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../../../e2e/fixtures/acme-fintech");

function loadFixture(): ScanContext {
  const files: ScanContext["files"] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|js|py)$/.test(entry.name))
        files.push({ path: relative(FIXTURE, full), content: readFileSync(full, "utf-8") });
    }
  };
  walk(FIXTURE);
  // Call-site stand-in for the engine (wired for real in the CLI milestone):
  const scoreFile = files.find((f) => f.path.endsWith("score.ts"))!;
  const line = scoreFile.content.split("\n").findIndex((l) => l.includes(".create(")) + 1;
  return {
    files,
    callSites: [{ path: scoreFile.path, line, frameworkId: "openai", matchedText: ".create(" }],
  };
}

describe("acme-fintech fixture", () => {
  const findings = runDetectors(loadFixture());
  const byDetector = new Map(findings.map((f) => [f.detector, f]));

  test("finds every violation seeded in the fixture README (all 8 detectors)", () => {
    expect([...byDetector.keys()].sort()).toEqual([
      "data-residency-signal",
      "missing-disclosure",
      "no-eval-tests",
      "no-human-checkpoint",
      "no-kill-switch",
      "pii-in-prompt",
      "unlogged-model-call",
      "unpinned-model",
    ]);
  });

  test("data-residency-signal catches the seeded us-east-1 config", () => {
    expect(byDetector.get("data-residency-signal")!.data!["regions"]).toContain("us-east-1");
  });

  test("missing-disclosure points at the user-facing surface", () => {
    expect(byDetector.get("missing-disclosure")!.data!["surfaces"]).toContain("src/ui.ts");
  });

  test("pii-in-prompt identifies the seeded nationalId flow", () => {
    expect(byDetector.get("pii-in-prompt")!.data!["identifiers"]).toContain("nationalId");
  });

  test("unpinned-model catches the seeded gpt-4o", () => {
    expect(byDetector.get("unpinned-model")!.data!["models"]).toContain("gpt-4o");
  });
});
