import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { score, type ClientProfile, type EvidenceInput } from "@complyloop/scoring";
import { IntakeDefinition, resolveAnswers, type AnswersFile } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const def = IntakeDefinition.parse(
  JSON.parse(readFileSync(join(here, "..", "definitions", "sdaia-intake.json"), "utf-8")),
);
const pack = FrameworkPack.parse(
  JSON.parse(readFileSync(join(here, "../../frameworks/sdaia/controls/sdaia-ethics.stub.json"), "utf-8")),
);

const ANSWERED_AT = "2026-07-19T12:00:00.000Z";
const answersFor = (answers: AnswersFile["answers"]): AnswersFile => ({
  intake: "sdaia-intake",
  intake_version: "2025.1",
  client: "acme-fintech",
  answered_at: ANSWERED_AT,
  answers,
});

describe("resolveAnswers — state rules (fail closed, §0 handoff)", () => {
  test("unanswered questions resolve to open", () => {
    const { states, problems } = resolveAnswers(def, answersFor({}));
    expect(states["Q-ACC-03"]).toBe("open");
    expect(states["Q-GOV-01"]).toBe("open");
    expect(problems).toEqual([]);
  });

  test("boolean answers take the declared true/false states", () => {
    const { states } = resolveAnswers(def, answersFor({ "Q-GOV-01": true, "Q-GOV-02": false }));
    expect(states["Q-GOV-01"]).toBe("partial"); // declared true_state
    expect(states["Q-GOV-02"]).toBe("open"); // declared false_state
  });

  test("select answers take the chosen option's state", () => {
    const { states } = resolveAnswers(def, answersFor({ "Q-ACC-03": "maintained" }));
    expect(states["Q-ACC-03"]).toBe("satisfied");
  });

  test("unknown select option fails closed to open with a problem", () => {
    const { states, problems } = resolveAnswers(def, answersFor({ "Q-ACC-03": "sort-of" }));
    expect(states["Q-ACC-03"]).toBe("open");
    expect(problems.some((p) => p.includes("Q-ACC-03"))).toBe(true);
  });

  test("text answers resolve partial when non-empty, open when blank", () => {
    const filled = resolveAnswers(def, answersFor({ "Q-FAI-02": "Proxy attributes audited quarterly." }));
    expect(filled.states["Q-FAI-02"]).toBe("partial");
    const blank = resolveAnswers(def, answersFor({ "Q-FAI-02": "   " }));
    expect(blank.states["Q-FAI-02"]).toBe("open");
  });

  test("wrong-typed answer fails closed with a problem", () => {
    const { states, problems } = resolveAnswers(def, answersFor({ "Q-GOV-01": "yes" }));
    expect(states["Q-GOV-01"]).toBe("open");
    expect(problems.some((p) => p.includes("expected boolean"))).toBe(true);
  });

  test("version mismatch and unknown question ids are reported", () => {
    const bad = { ...answersFor({ "Q-NOPE-01": true }), intake_version: "1999.1" };
    const { problems } = resolveAnswers(def, bad);
    expect(problems.some((p) => p.includes("1999.1"))).toBe(true);
    expect(problems.some((p) => p.includes("Q-NOPE-01"))).toBe(true);
  });
});

describe("resolveAnswers → score() integration (the 1.4 contract)", () => {
  /** scans clean, gate documents satisfied (so the gate cap doesn't mask
   * intake movement) — intake is the only variable */
  const evidence = (intake: EvidenceInput["intake"]): EvidenceInput => ({
    detector_findings: {
      "unlogged-model-call": false,
      "pii-in-prompt": false,
      "unpinned-model": false,
      "no-eval-tests": false,
      "no-human-checkpoint": false,
      "missing-disclosure": false,
    },
    intake,
    documents: { "ai-governance-policy": "satisfied", "impact-assessment": "satisfied" },
  });
  const profile: ClientProfile = { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] };
  const scoreWith = (intake: EvidenceInput["intake"]) =>
    score({ client: "acme-fintech", assessed_at: ANSWERED_AT, pack, profile, evidence: evidence(intake) });

  const controlState = (a: ReturnType<typeof scoreWith>, id: string) =>
    a.controls.find((c) => c.id === id)!.state;

  test("resolved answers feed the intake-sourced controls", () => {
    const { states, problems } = resolveAnswers(
      def,
      answersFor({ "Q-ACC-03": "maintained", "Q-FAI-01": "recurring" }),
    );
    expect(problems).toEqual([]);
    const a = scoreWith(states);
    expect(controlState(a, "SDAIA-ACC-03")).toBe("satisfied");
    expect(controlState(a, "SDAIA-FAI-01")).toBe("satisfied");
  });

  test("an empty answers file leaves intake controls open and scores strictly worse", () => {
    const empty = scoreWith(resolveAnswers(def, answersFor({})).states);
    const filled = scoreWith(
      resolveAnswers(def, answersFor({ "Q-ACC-03": "maintained", "Q-FAI-01": "recurring" })).states,
    );
    expect(controlState(empty, "SDAIA-ACC-03")).toBe("open");
    expect(filled.score).toBeGreaterThan(empty.score);
  });

  test("partial select answer earns partial state on the control", () => {
    const a = scoreWith(resolveAnswers(def, answersFor({ "Q-ACC-03": "partial" })).states);
    expect(controlState(a, "SDAIA-ACC-03")).toBe("partial");
  });
});
