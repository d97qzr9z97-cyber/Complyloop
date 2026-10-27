import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { testDefinition } from "./fixture-definition.js";
import {
  AnswersFile,
  IntakeDefinition,
  crossCheckWithPack,
  renderMarkdown,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
// SDAIA has no definition any more: it is entirely artifact-evidenced since
// artifact-first (PLAN §0.5). PDPL is the only pack that still asks questions —
// the five activity-gated articles no document can answer.
const defPath = join(here, "..", "definitions", "pdpl-ksa-intake.json");
const packPath = join(here, "../../frameworks/pdpl-ksa/controls/pdpl-ksa.json");

const def = IntakeDefinition.parse(JSON.parse(readFileSync(defPath, "utf-8")));
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

describe("shipped intake definition", () => {
  test("validates against the IntakeDefinition schema", () => {
    expect(def.intake).toBe("pdpl-ksa-intake");
    expect(def.framework).toBe("pdpl-ksa");
    expect(def.sections.length).toBeGreaterThanOrEqual(1);
  });

  test("cross-checks clean against its pack", () => {
    expect(crossCheckWithPack(def, pack)).toEqual([]);
  });

  test("every question the pack consumes is present (scoring never sees a missing id)", () => {
    const defIds = new Set(def.sections.flatMap((s) => s.questions.map((q) => q.id)));
    for (const c of pack.controls)
      for (const q of c.satisfied_by.intake_questions) expect(defIds.has(q)).toBe(true);
  });

  test("schema rejects duplicate question ids", () => {
    const dup = JSON.parse(readFileSync(defPath, "utf-8"));
    dup.sections[0].questions.push(dup.sections[0].questions[0]);
    expect(IntakeDefinition.safeParse(dup).success).toBe(false);
  });

  test("schema rejects malformed question ids", () => {
    const bad = JSON.parse(readFileSync(defPath, "utf-8"));
    bad.sections[0].questions[0].id = "ACC-03";
    expect(IntakeDefinition.safeParse(bad).success).toBe(false);
  });

  test("crossCheck flags a pack reference missing from the definition", () => {
    // drop one question; the control that referenced it now dangles
    const [first, ...rest] = def.sections[0]!.questions;
    const shrunk = { ...def, sections: [{ ...def.sections[0]!, questions: rest }] };
    const dropped = first!.id;
    const problems = crossCheckWithPack(shrunk, pack);
    expect(problems.some((p) => p.includes(`"${dropped}"`))).toBe(true);
  });

  test("crossCheck flags a question referencing an unknown control", () => {
    const broken = JSON.parse(readFileSync(defPath, "utf-8"));
    broken.sections[0].questions[0].control_refs = ["SDAIA-NOPE-99"];
    const problems = crossCheckWithPack(IntakeDefinition.parse(broken), pack);
    expect(problems.some((p) => p.includes("SDAIA-NOPE-99"))).toBe(true);
  });
});

describe("answers file schema", () => {
  test("accepts a well-formed answers file", () => {
    const parsed = AnswersFile.parse({
      intake: "sdaia-intake",
      intake_version: "2025.1",
      client: "acme-fintech",
      answered_at: "2026-07-19T12:00:00.000Z",
      answers: { "Q-ACC-03": "maintained", "Q-GOV-01": true },
    });
    expect(parsed.client).toBe("acme-fintech");
  });

  test("rejects a missing timestamp", () => {
    expect(
      AnswersFile.safeParse({
        intake: "sdaia-intake",
        intake_version: "2025.1",
        client: "acme",
        answers: {},
      }).success,
    ).toBe(false);
  });
});

describe("renderMarkdown (§5 1.4 MVP delivery format)", () => {
  // rendered from the synthetic definition: it is the one exercising all three
  // question types, while the shipped SDAIA definition is generated and select-only
  const md = renderMarkdown(testDefinition);
  const def = testDefinition;

  test("renders every section and question with its id", () => {
    for (const s of def.sections) {
      expect(md).toContain(s.title_en);
      for (const q of s.questions) expect(md).toContain(q.id);
    }
  });

  test("renders answer capture per question type", () => {
    expect(md).toContain("- [ ] Yes");
    expect(md).toContain("(`maintained`)"); // select option value for transcription
    expect(md).toContain("> Answer:"); // free text
  });

  test("warns that unanswered questions score open", () => {
    expect(md).toContain("**open**");
  });
});
