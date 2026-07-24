import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { IntakeDefinition, crossCheckWithPack } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const defPath = join(here, "..", "definitions", "pdpl-ksa-intake.json");
const packPath = join(here, "../../frameworks/pdpl-ksa/controls/pdpl-ksa.json");

const def = IntakeDefinition.parse(JSON.parse(readFileSync(defPath, "utf-8")));
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

describe("pdpl-ksa-intake definition", () => {
  test("validates against the IntakeDefinition schema", () => {
    expect(def.intake).toBe("pdpl-ksa-intake");
    expect(def.framework).toBe("pdpl-ksa");
    expect(def.sections.length).toBeGreaterThanOrEqual(1);
  });

  test("cross-checks clean against the pdpl-ksa pack", () => {
    expect(crossCheckWithPack(def, pack)).toEqual([]);
  });

  test("every question the pack consumes is present (scoring never sees a missing id)", () => {
    const defIds = new Set(def.sections.flatMap((s) => s.questions.map((q) => q.id)));
    for (const c of pack.controls)
      for (const q of c.satisfied_by.intake_questions) expect(defIds.has(q)).toBe(true);
  });

  test("every select question offers an explicit not-applicable path that still scores clean", () => {
    // Article 23 (health data) and Article 24 (credit data) only bind when the
    // client actually processes that data category — the intake schema has no
    // per-option not_applicable state, so "N/A" is modeled as its own option
    // that resolves to satisfied (no gap), same as "yes, done".
    for (const s of def.sections)
      for (const q of s.questions) {
        if (q.type !== "select") continue;
        const na = q.options.find((o) => o.value === "na");
        expect(na, q.id).toBeDefined();
        expect(na!.state, q.id).toBe("satisfied");
      }
  });
});
