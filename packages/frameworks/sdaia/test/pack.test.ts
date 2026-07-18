import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "sdaia-ethics.stub.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

describe("sdaia-ethics stub pack", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("sdaia-ethics");
    expect(pack.controls.length).toBeGreaterThanOrEqual(10);
  });

  test("stub pack is draft until human-reviewed (PLAN.md §2.4)", () => {
    expect(pack.status).toBe("draft");
  });

  test("covers all three evidence sources", () => {
    const sources = new Set(pack.controls.map((c) => c.evidence_source));
    expect(sources).toEqual(new Set(["scan", "intake", "document"]));
  });

  test("has at least one gate control", () => {
    expect(pack.controls.some((c) => c.gate)).toBe(true);
  });

  test("scan-sourced controls only reference detectors planned in PLAN.md §5 1.2", () => {
    const plannedDetectors = new Set([
      "unlogged-model-call",
      "pii-in-prompt",
      "no-human-checkpoint",
      "unpinned-model",
      "no-eval-tests",
      "data-residency-signal",
      "missing-disclosure",
      "no-kill-switch",
    ]);
    for (const c of pack.controls) {
      for (const d of c.satisfied_by.detectors) {
        expect(plannedDetectors.has(d), `unknown detector "${d}" in ${c.id}`).toBe(true);
      }
    }
  });
});
