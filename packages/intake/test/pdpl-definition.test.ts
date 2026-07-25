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

  test("only activity-gated articles may be answered 'not applicable'", () => {
    // A clean-scoring N/A option is an anti-gaming hazard: on a universal
    // obligation it lets a client dismiss consent or security in one click and
    // still score full marks. It is offered only where the obligation really is
    // conditional on an activity the client may not perform.
    const withNa = def.sections
      .flatMap((s) => s.questions)
      .filter((q) => q.type === "select" && q.options.some((o) => o.value === "na"))
      .map((q) => q.id);
    expect(withNa.sort()).toEqual([
      "Q-ART-23", // Health Data
      "Q-ART-24", // Credit Data
      "Q-ART-25", // advertising / awareness materials
      "Q-ART-26", // marketing processing
      "Q-ART-28", // copying official documents
    ]);
  });

  test("the N/A option names the activity being disclaimed and scores clean", () => {
    for (const s of def.sections)
      for (const q of s.questions) {
        if (q.type !== "select") continue;
        const na = q.options.find((o) => o.value === "na");
        if (!na) continue;
        expect(na.state, q.id).toBe("satisfied");
        // a positive statement of fact a reviewer can challenge, not a bare "N/A"
        expect(na.label_en, q.id).toMatch(/^Not applicable — we do not /);
      }
  });

  test("universal obligations (consent, security, rights) offer no escape hatch", () => {
    const byId = new Map(def.sections.flatMap((s) => s.questions).map((q) => [q.id, q]));
    for (const id of ["Q-ART-05", "Q-ART-04", "Q-ART-20", "Q-ART-21"]) {
      const q = byId.get(id)!;
      expect(q, id).toBeDefined();
      if (q.type !== "select") continue;
      expect(q.options.some((o) => o.value === "na"), id).toBe(false);
    }
  });
});
