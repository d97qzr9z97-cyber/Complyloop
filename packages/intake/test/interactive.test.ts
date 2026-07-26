import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { score } from "@complyloop/scoring";
import {
  AnswersFile,
  IntakeDefinition,
  QUIT,
  intakeProgress,
  resolveAnswers,
  runIntake,
  type AskFn,
  type IntakePrompt,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const def = IntakeDefinition.parse(
  JSON.parse(readFileSync(join(here, "..", "definitions", "sdaia-intake.json"), "utf-8")),
);
const pack = FrameworkPack.parse(
  JSON.parse(readFileSync(join(here, "../../frameworks/sdaia/controls/sdaia-ethics.json"), "utf-8")),
);

const AT = "2026-07-26T00:00:00.000Z";

/** Answer every question with the given key, recording what was asked. */
const scripted = (reply: (p: IntakePrompt) => string | undefined): {
  ask: AskFn;
  seen: IntakePrompt[];
} => {
  const seen: IntakePrompt[] = [];
  return {
    seen,
    ask: async (p) => {
      seen.push(p);
      return reply(p);
    },
  };
};

describe("runIntake — walking the questionnaire", () => {
  test("asks every question once, in definition order, with position and section", async () => {
    const { ask, seen } = scripted(() => "1");
    const out = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });

    const total = def.sections.reduce((n, s) => n + s.questions.length, 0);
    expect(seen).toHaveLength(total);
    expect(seen[0]!.index).toBe(1);
    expect(seen.at(-1)!.index).toBe(total);
    expect(seen[0]!.total).toBe(total);
    expect(seen[0]!.section).toBeTruthy();
    // order matches the definition
    const askedIds = seen.map((p) => p.question.id);
    const defIds = def.sections.flatMap((s) => s.questions.map((q) => q.id));
    expect(askedIds).toEqual(defIds);
  });

  test("produces a valid AnswersFile that the resolver accepts", async () => {
    const { ask } = scripted(() => "1"); // first option = "yes" on these select questions
    const out = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });

    expect(() => AnswersFile.parse(out.answers)).not.toThrow();
    const { problems } = resolveAnswers(def, out.answers);
    expect(problems).toEqual([]);
    expect(out.unanswered).toEqual([]);
  });

  test("accepts the option's literal value as well as its number key", async () => {
    const { ask } = scripted((p) => (p.index === 1 ? "yes" : "1"));
    const out = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });
    const firstId = def.sections[0]!.questions[0]!.id;
    expect(out.answers.answers[firstId]).toBe("yes");
  });

  test("an empty answer skips: the question stays UNANSWERED, never a 'no'", async () => {
    // This is the safety property. A skipped question must score as unassessed
    // (nobody has said anything) rather than as a negative claim.
    const { ask } = scripted((p) => (p.index <= 3 ? "" : "1"));
    const out = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });

    const skipped = def.sections[0]!.questions.slice(0, 3).map((q) => q.id);
    for (const id of skipped) {
      expect(out.answers.answers[id]).toBeUndefined();
      expect(out.unanswered).toContain(id);
    }
    const states = resolveAnswers(def, out.answers).states;
    for (const id of skipped) expect(states[id]).toBe("open");
  });

  test("an unrecognized keystroke is discarded, not guessed at", async () => {
    const { ask } = scripted((p) => (p.index === 1 ? "banana" : "1"));
    const out = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });
    const firstId = def.sections[0]!.questions[0]!.id;
    expect(out.answers.answers[firstId]).toBeUndefined();
    expect(out.unanswered).toContain(firstId);
  });

  test("QUIT stops early and keeps what was already answered", async () => {
    const { ask, seen } = scripted((p) => (p.index <= 5 ? "1" : QUIT));
    const out = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });

    expect(out.stoppedEarly).toBe(true);
    expect(out.answeredNow).toBe(5);
    expect(seen).toHaveLength(6); // 5 answered + the one that quit
    expect(Object.keys(out.answers.answers)).toHaveLength(5);
    expect(() => AnswersFile.parse(out.answers)).not.toThrow();
  });

  test("determinism: answered_at is caller-supplied, never a clock", async () => {
    const { ask } = scripted(() => "1");
    const a = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });
    const b = await runIntake({ definition: def, ask, client: "acme", answeredAt: AT });
    expect(a.answers).toEqual(b.answers);
    expect(a.answers.answered_at).toBe(AT);
  });
});

describe("runIntake — resuming", () => {
  test("existing answers are offered back and kept when the user presses Enter", async () => {
    const first = await runIntake({
      definition: def,
      ask: scripted(() => "1").ask,
      client: "acme",
      answeredAt: AT,
    });

    // second pass: user just hits Enter everywhere
    const { ask, seen } = scripted(() => "");
    const second = await runIntake({
      definition: def,
      ask,
      client: "acme",
      answeredAt: AT,
      existing: first.answers,
    });

    expect(second.answers.answers).toEqual(first.answers.answers);
    expect(second.answeredNow).toBe(0);
    // and the prompt carried the existing answer so the UI can show it
    expect(seen[0]!.existing).toBeDefined();
  });

  test("skipAnswered jumps straight to the unanswered questions", async () => {
    const partial = await runIntake({
      definition: def,
      ask: scripted((p) => (p.index <= 10 ? "1" : QUIT)).ask,
      client: "acme",
      answeredAt: AT,
    });

    const { ask, seen } = scripted(() => "1");
    const resumed = await runIntake({
      definition: def,
      ask,
      client: "acme",
      answeredAt: AT,
      existing: partial.answers,
      skipAnswered: true,
    });

    const total = def.sections.reduce((n, s) => n + s.questions.length, 0);
    expect(seen).toHaveLength(total - 10);
    expect(seen[0]!.question.id).not.toBe(def.sections[0]!.questions[0]!.id);
    expect(resumed.unanswered).toEqual([]);
  });

  test("a changed answer overwrites the stored one", async () => {
    const first = await runIntake({
      definition: def,
      ask: scripted(() => "1").ask,
      client: "acme",
      answeredAt: AT,
    });
    const firstId = def.sections[0]!.questions[0]!.id;

    const second = await runIntake({
      definition: def,
      ask: scripted((p) => (p.index === 1 ? "3" : "")).ask,
      client: "acme",
      answeredAt: AT,
      existing: first.answers,
    });
    expect(second.answers.answers[firstId]).not.toBe(first.answers.answers[firstId]);
    expect(second.answeredNow).toBe(1);
  });
});

describe("intakeProgress", () => {
  test("counts answered against the definition's own questions", async () => {
    expect(intakeProgress(def, undefined).answered).toBe(0);
    const partial = await runIntake({
      definition: def,
      ask: scripted((p) => (p.index <= 7 ? "1" : QUIT)).ask,
      client: "acme",
      answeredAt: AT,
    });
    const p = intakeProgress(def, partial.answers);
    expect(p.answered).toBe(7);
    expect(p.total).toBe(def.sections.reduce((n, s) => n + s.questions.length, 0));
  });
});

describe("the point of all this: intake lifts coverage past the scoreable line", () => {
  test("a full 'yes' run takes SDAIA from unscoreable to a real score, with no API call", async () => {
    const out = await runIntake({
      definition: def,
      ask: scripted(() => "1").ask,
      client: "acme",
      answeredAt: AT,
    });
    const intake = resolveAnswers(def, out.answers).states;

    // A real scan reports every detector — fired or not — so all 8 are present.
    // (Supplying only one leaves the other scan controls unassessed and lands
    // coverage at ~71%, which is why this fixture matters.)
    const detector_findings = Object.fromEntries(
      ["unlogged-model-call","pii-in-prompt","unpinned-model","no-eval-tests",
       "no-human-checkpoint","missing-disclosure","data-residency-signal","no-kill-switch"]
        .map((d) => [d, d === "unlogged-model-call"]),
    );
    const scanOnly = score({
      client: "acme", assessed_at: AT, pack,
      profile: { risk_tier: "high", system_kinds: ["llm_api"] },
      evidence: { detector_findings, intake: {}, documents: {} },
    });
    const withIntake = score({
      client: "acme", assessed_at: AT, pack,
      profile: { risk_tier: "high", system_kinds: ["llm_api"] },
      evidence: { detector_findings, intake, documents: {} },
    });

    expect(scanOnly.coverage!.scoreable).toBe(false);
    expect(withIntake.coverage!.scoreable).toBe(true);
    expect(withIntake.coverage!.assessed_weight_share).toBeGreaterThan(0.8);
    expect(withIntake.score).toBeGreaterThan(scanOnly.score);
  });
});
