import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { score, type ClientProfile, type EvidenceInput } from "@complyloop/scoring";
import { IntakeDefinition, resolveAnswers, type AnswersFile } from "../src/index.js";
import { testDefinition } from "./fixture-definition.js";

const here = dirname(fileURLToPath(import.meta.url));
// The integration runs on PDPL: since artifact-first (PLAN §0.5) it is the
// only pack with intake questions left — the five activity-gated articles no
// document can answer ("do you process Health Data?").
const pack = FrameworkPack.parse(
  JSON.parse(readFileSync(join(here, "../../frameworks/pdpl-ksa/controls/pdpl-ksa.json"), "utf-8")),
);
const packDef = IntakeDefinition.parse(
  JSON.parse(readFileSync(join(here, "..", "definitions", "pdpl-ksa-intake.json"), "utf-8")),
);

const ANSWERED_AT = "2026-07-19T12:00:00.000Z";
const answersFor = (
  answers: AnswersFile["answers"],
  over: Partial<AnswersFile> = {},
): AnswersFile => ({
  intake: "test-intake",
  intake_version: "2025.1",
  client: "acme-fintech",
  answered_at: ANSWERED_AT,
  answers,
  ...over,
});

describe("resolveAnswers — state rules (fail closed, §0 handoff)", () => {
  const def = testDefinition;

  test("unanswered questions resolve to open", () => {
    const { states, problems } = resolveAnswers(def, answersFor({}));
    expect(states["Q-SEL-01"]).toBe("open");
    expect(states["Q-BOOL-01"]).toBe("open");
    expect(problems).toEqual([]);
  });

  test("boolean answers take the declared true/false states", () => {
    expect(resolveAnswers(def, answersFor({ "Q-BOOL-01": true })).states["Q-BOOL-01"]).toBe("partial");
    expect(resolveAnswers(def, answersFor({ "Q-BOOL-01": false })).states["Q-BOOL-01"]).toBe("open");
  });

  test("select answers take the chosen option's state", () => {
    const { states } = resolveAnswers(def, answersFor({ "Q-SEL-01": "maintained" }));
    expect(states["Q-SEL-01"]).toBe("satisfied");
    expect(resolveAnswers(def, answersFor({ "Q-SEL-01": "partial" })).states["Q-SEL-01"]).toBe("partial");
  });

  test("unknown select option fails closed to open with a problem", () => {
    const { states, problems } = resolveAnswers(def, answersFor({ "Q-SEL-01": "sort-of" }));
    expect(states["Q-SEL-01"]).toBe("open");
    expect(problems.some((p) => p.includes("Q-SEL-01"))).toBe(true);
  });

  test("text answers resolve partial when non-empty, open when blank", () => {
    expect(
      resolveAnswers(def, answersFor({ "Q-TXT-01": "Proxy attributes audited quarterly." })).states[
        "Q-TXT-01"
      ],
    ).toBe("partial");
    expect(resolveAnswers(def, answersFor({ "Q-TXT-01": "   " })).states["Q-TXT-01"]).toBe("open");
  });

  test("wrong-typed answer fails closed with a problem", () => {
    const { states, problems } = resolveAnswers(def, answersFor({ "Q-BOOL-01": "yes" }));
    expect(states["Q-BOOL-01"]).toBe("open");
    expect(problems.some((p) => p.includes("expected boolean"))).toBe(true);
  });

  test("version mismatch and unknown question ids are reported", () => {
    const { problems } = resolveAnswers(
      def,
      answersFor({ "Q-NOPE-01": true }, { intake_version: "1999.1" }),
    );
    expect(problems.some((p) => p.includes("1999.1"))).toBe(true);
    expect(problems.some((p) => p.includes("Q-NOPE-01"))).toBe(true);
  });
});

describe("resolveAnswers → score() integration (the 1.4 contract)", () => {
  /** Runs against the SHIPPED SDAIA definition + pack: this is the contract
   * that must hold end to end, not resolver mechanics. */
  const packAnswers = (answers: AnswersFile["answers"]): AnswersFile =>
    answersFor(answers, { intake: packDef.intake, intake_version: packDef.version });

  /** scans clean and gate documents satisfied, so the gate cap cannot mask
   * intake movement — intake is the only variable */
  const evidence = (intake: EvidenceInput["intake"]): EvidenceInput => ({
    detector_findings: Object.fromEntries(
      [...new Set(pack.controls.flatMap((c) => c.satisfied_by.detectors))].map((d) => [d, false]),
    ),
    intake,
    documents: Object.fromEntries(
      [...new Set(pack.controls.flatMap((c) => c.satisfied_by.artifact_types))].map((a) => [
        a,
        "satisfied" as const,
      ]),
    ),
  });
  const profile: ClientProfile = { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] };
  const scoreWith = (intake: EvidenceInput["intake"]) =>
    score({
      client: "acme-fintech",
      assessed_at: ANSWERED_AT,
      pack,
      profile,
      evidence: evidence(intake),
    });
  const controlState = (a: ReturnType<typeof scoreWith>, id: string) =>
    a.controls.find((c) => c.id === id)!.state;

  test("resolved answers feed the intake-sourced controls", () => {
    const { states, problems } = resolveAnswers(
      packDef,
      packAnswers({ "Q-ART-23": "na", "Q-ART-25": "yes" }),
    );
    expect(problems).toEqual([]);
    const a = scoreWith(states);
    // N/A is a scoping fact with nothing left to verify — clean.
    expect(controlState(a, "PDPL-ART-23")).toBe("satisfied");
    // Claiming the practice is in place is a self-declaration — partial.
    expect(controlState(a, "PDPL-ART-25")).toBe("partial");
  });

  test("an empty answers file leaves intake controls open and scores strictly worse", () => {
    const empty = scoreWith(resolveAnswers(packDef, packAnswers({})).states);
    const filled = scoreWith(
      resolveAnswers(
        packDef,
        packAnswers(
          Object.fromEntries(
            packDef.sections.flatMap((s) => s.questions.map((q) => [q.id, "na"])),
          ),
        ),
      ).states,
    );
    expect(controlState(empty, "PDPL-ART-23")).toBe("open");
    expect(filled.score).toBeGreaterThan(empty.score);
  });

  test("partial answer earns partial state on the control", () => {
    const a = scoreWith(resolveAnswers(packDef, packAnswers({ "Q-ART-23": "partial" })).states);
    expect(controlState(a, "PDPL-ART-23")).toBe("partial");
  });
});
