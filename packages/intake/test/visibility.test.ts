import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  IntakeDefinition,
  intakeProgress,
  isVisible,
  hiddenReason,
  resolveAnswers,
  runIntake,
  visibleQuestions,
  type AnswersFile,
} from "../src/index.js";

/** Adaptive intake (PLAN §0.5).
 *
 * The rule under test throughout: hiding a question must never answer it.
 * Every skip path here is asserted to leave the control `open`, which scoring
 * reports as `unassessed` — never as a client saying "no". */

const ADAPTIVE = IntakeDefinition.parse({
  intake: "adaptive-test",
  version: "2025.1",
  framework: "sdaia-ethics",
  title_en: "Adaptive visibility fixture",
  sections: [
    {
      id: "S-TEST",
      title_en: "Gating",
      questions: [
        {
          id: "Q-GATE-01",
          type: "select",
          text_en: "Do you process Health Data?",
          control_refs: ["SDAIA-PD-03"],
          options: [
            { value: "yes", label_en: "Yes", state: "open" },
            { value: "na", label_en: "No — we do not process Health Data", state: "satisfied" },
          ],
        },
        {
          id: "Q-DEP-01",
          type: "select",
          text_en: "Is Health Data access restricted to the minimum staff necessary?",
          control_refs: ["SDAIA-PD-03"],
          ask_when: [{ when: "answer", question: "Q-GATE-01", in: ["yes"] }],
          options: [
            { value: "yes", label_en: "Yes", state: "satisfied" },
            { value: "no", label_en: "No", state: "open" },
          ],
        },
        {
          id: "Q-SCAN-01",
          type: "select",
          text_en: "Is personal data minimized in training inputs?",
          control_refs: ["SDAIA-PID-03"],
          ask_when: [{ when: "scan_silent", detectors: ["pii-in-prompt"] }],
          options: [
            { value: "yes", label_en: "Yes", state: "satisfied" },
            { value: "no", label_en: "No", state: "open" },
          ],
        },
      ],
    },
  ],
});

const q = (id: string) =>
  ADAPTIVE.sections[0]!.questions.find((x) => x.id === id)!;

describe("scan_silent — questions the scan already answered", () => {
  test("a fired detector hides the question", () => {
    expect(isVisible(q("Q-SCAN-01"), { answers: {}, findings: { "pii-in-prompt": true } })).toBe(
      false,
    );
  });

  test("a silent detector keeps it — detector silence is not evidence", () => {
    expect(isVisible(q("Q-SCAN-01"), { answers: {}, findings: { "pii-in-prompt": false } })).toBe(
      true,
    );
  });

  test("no scan at all keeps it — an absent detector is never assumed clean", () => {
    expect(isVisible(q("Q-SCAN-01"), { answers: {} })).toBe(true);
    expect(isVisible(q("Q-SCAN-01"), { answers: {}, findings: {} })).toBe(true);
  });

  test("the reason names the detector that fired", () => {
    expect(hiddenReason(q("Q-SCAN-01"), { answers: {}, findings: { "pii-in-prompt": true } })).toEqual(
      { reason: "scan_answered", detectors: ["pii-in-prompt"] },
    );
  });
});

describe("answer gating — branching on not applicable", () => {
  test("the gate's own answer decides the dependant", () => {
    expect(isVisible(q("Q-DEP-01"), { answers: { "Q-GATE-01": "yes" } })).toBe(true);
    expect(isVisible(q("Q-DEP-01"), { answers: { "Q-GATE-01": "na" } })).toBe(false);
  });

  test("an unanswered gate hides its dependant rather than asking a follow-up nobody set up", () => {
    expect(isVisible(q("Q-DEP-01"), { answers: {} })).toBe(false);
  });

  test("visibleQuestions threads answers forward", () => {
    expect(visibleQuestions(ADAPTIVE, { answers: { "Q-GATE-01": "na" } }).map((x) => x.id)).toEqual(
      ["Q-GATE-01", "Q-SCAN-01"],
    );
  });
});

describe("a hidden question is never answered", () => {
  const answeredAt = "2026-07-29T00:00:00.000Z";

  test("runIntake never asks a hidden question and records no answer for it", async () => {
    const asked: string[] = [];
    const result = await runIntake({
      definition: ADAPTIVE,
      client: "acme",
      answeredAt,
      findings: { "pii-in-prompt": true },
      ask: async (p) => {
        asked.push(p.question.id);
        return p.question.id === "Q-GATE-01" ? "na" : "yes";
      },
    });

    // Q-DEP-01 gated off by the "na", Q-SCAN-01 gated off by the fired detector.
    expect(asked).toEqual(["Q-GATE-01"]);
    expect(Object.keys(result.answers.answers)).toEqual(["Q-GATE-01"]);
    expect(result.unanswered).toEqual(["Q-DEP-01", "Q-SCAN-01"]);
    expect(result.hidden).toEqual([
      { id: "Q-DEP-01", why: { reason: "not_applicable", question: "Q-GATE-01" } },
      { id: "Q-SCAN-01", why: { reason: "scan_answered", detectors: ["pii-in-prompt"] } },
    ]);
  });

  test("hidden questions resolve to open, not to a 'no'", async () => {
    const result = await runIntake({
      definition: ADAPTIVE,
      client: "acme",
      answeredAt,
      findings: { "pii-in-prompt": true },
      ask: async (p) => (p.question.id === "Q-GATE-01" ? "na" : "yes"),
    });
    const { states } = resolveAnswers(ADAPTIVE, result.answers);
    expect(states["Q-DEP-01"]).toBe("open");
    expect(states["Q-SCAN-01"]).toBe("open");
    // and the answered one still resolves normally
    expect(states["Q-GATE-01"]).toBe("satisfied");
  });

  test("the counter reflects what is actually asked, not the full definition", async () => {
    const totals: number[] = [];
    await runIntake({
      definition: ADAPTIVE,
      client: "acme",
      answeredAt,
      findings: { "pii-in-prompt": true },
      ask: async (p) => {
        totals.push(p.total);
        return "yes";
      },
    });
    // 3 questions: one hidden by the fired detector, one gated on an as-yet
    // unanswered gate — so the run opens claiming 1. Answering the gate "yes"
    // reveals the dependant and the total grows with it. The counter tracks
    // what is really being asked rather than under-promising and overrunning.
    expect(totals).toEqual([1, 2]);
  });

  test("a gate answered 'yes' mid-run reveals its dependant", async () => {
    const asked: string[] = [];
    await runIntake({
      definition: ADAPTIVE,
      client: "acme",
      answeredAt,
      ask: async (p) => {
        asked.push(p.question.id);
        return p.question.id === "Q-GATE-01" ? "yes" : "no";
      },
    });
    expect(asked).toEqual(["Q-GATE-01", "Q-DEP-01", "Q-SCAN-01"]);
  });
});

describe("intakeProgress", () => {
  const answers = (a: Record<string, string>): AnswersFile => ({
    intake: "adaptive-test",
    intake_version: "2025.1",
    client: "acme",
    answered_at: "2026-07-29T00:00:00.000Z",
    answers: a,
  });

  test("reports the adaptive total alongside the full one", () => {
    expect(intakeProgress(ADAPTIVE, undefined, { "pii-in-prompt": true })).toEqual({
      answered: 0,
      total: 1,
      full: 3,
    });
  });

  test("with no findings, nothing is trimmed on scan grounds", () => {
    expect(intakeProgress(ADAPTIVE, answers({ "Q-GATE-01": "yes" }))).toEqual({
      answered: 1,
      total: 3,
      full: 3,
    });
  });
});

describe("definition validation rejects unsound rules", () => {
  const base = {
    intake: "bad",
    version: "2025.1",
    framework: "sdaia-ethics",
    title_en: "bad",
  };
  const question = (extra: object) => ({
    id: "Q-DEP-01",
    type: "select",
    text_en: "dependant",
    control_refs: ["C-1"],
    options: [
      { value: "yes", label_en: "Yes", state: "satisfied" },
      { value: "no", label_en: "No", state: "open" },
    ],
    ...extra,
  });

  test("a forward reference is rejected", () => {
    const parsed = IntakeDefinition.safeParse({
      ...base,
      sections: [
        {
          id: "S-X",
          title_en: "x",
          questions: [question({ ask_when: [{ when: "answer", question: "Q-GATE-01", in: ["yes"] }] })],
        },
      ],
    });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error)).toContain("not asked before it");
  });

  test("a self-reference is rejected", () => {
    const parsed = IntakeDefinition.safeParse({
      ...base,
      sections: [
        {
          id: "S-X",
          title_en: "x",
          questions: [question({ ask_when: [{ when: "answer", question: "Q-DEP-01", in: ["yes"] }] })],
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  test("gating on a value the gate cannot produce is rejected — it would hide the question forever", () => {
    const parsed = IntakeDefinition.safeParse({
      ...base,
      sections: [
        {
          id: "S-X",
          title_en: "x",
          questions: [
            {
              id: "Q-GATE-01",
              type: "select",
              text_en: "gate",
              control_refs: ["C-1"],
              options: [
                { value: "yes", label_en: "Yes", state: "satisfied" },
                { value: "no", label_en: "No", state: "open" },
              ],
            },
            question({ ask_when: [{ when: "answer", question: "Q-GATE-01", in: ["maybe"] }] }),
          ],
        },
      ],
    });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error)).toContain("does not offer");
  });
});

describe("the shipped definitions", () => {
  const load = (name: string) =>
    IntakeDefinition.parse(
      JSON.parse(readFileSync(join(__dirname, "..", "definitions", name), "utf-8")),
    );

  for (const name of ["sdaia-intake.json", "pdpl-ksa-intake.json"]) {
    test(`${name}: every scan_silent rule names a detector, and nothing else is gated`, () => {
      const def = load(name);
      const gated = def.sections
        .flatMap((s) => s.questions)
        .filter((x) => x.ask_when !== undefined);
      expect(gated.length).toBeGreaterThan(0);
      for (const x of gated)
        for (const rule of x.ask_when!) expect(rule.when).toBe("scan_silent");
    });

    test(`${name}: with every detector firing, the hidden questions still resolve open`, () => {
      const def = load(name);
      const detectors = new Set(
        def.sections
          .flatMap((s) => s.questions)
          .flatMap((x) => x.ask_when ?? [])
          .flatMap((r) => (r.when === "scan_silent" ? r.detectors : [])),
      );
      const findings = Object.fromEntries([...detectors].map((d) => [d, true]));
      const hidden = def.sections
        .flatMap((s) => s.questions)
        .filter((x) => !isVisible(x, { answers: {}, findings }));
      expect(hidden.length).toBeGreaterThan(0);

      const { states } = resolveAnswers(def, {
        intake: def.intake,
        intake_version: def.version,
        client: "acme",
        answered_at: "2026-07-29T00:00:00.000Z",
        answers: {},
      });
      for (const x of hidden) expect(states[x.id]).toBe("open");
    });
  }
});
