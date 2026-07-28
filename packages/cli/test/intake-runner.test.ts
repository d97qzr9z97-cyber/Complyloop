import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as readline from "node:readline/promises";
import { describe, expect, test } from "vitest";
import { AnswersFile } from "@complyloop/intake";
import {
  KNOWN_FRAMEWORKS,
  answersPathFor,
  formatPrompt,
  loadAnswersIfPresent,
  runInteractiveIntake,
  runScan,
  runScore,
} from "../src/index.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine } from "./helpers.js";

const AT = "2026-07-26T00:00:00.000Z";
const sdaia = KNOWN_FRAMEWORKS.find((f) => f.id === "sdaia")!;

const scriptedRl = (answers: string[]): readline.Interface => {
  let i = 0;
  return {
    question: async () => answers[i++] ?? "",
    close: () => {},
  } as unknown as readline.Interface;
};

async function tmpAnswersPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-intake-"));
  return join(dir, ".complyloop", "intake-answers-sdaia.json");
}

describe("answersPathFor", () => {
  test("keeps one answers file PER FRAMEWORK, beside the findings file", () => {
    const findings = "/proj/.complyloop/findings.json";
    expect(answersPathFor(findings, "sdaia")).toBe("/proj/.complyloop/intake-answers-sdaia.json");
    expect(answersPathFor(findings, "pdpl-ksa")).toBe("/proj/.complyloop/intake-answers-pdpl-ksa.json");
    // Sharing one file would resolve one framework's answers against another's
    // definition — the exact class of bug already fixed once in loadIntake.
    expect(answersPathFor(findings, "sdaia")).not.toBe(answersPathFor(findings, "pdpl-ksa"));
  });
});

describe("runInteractiveIntake", () => {
  test("walks the questionnaire and writes a valid answers file", async () => {
    const answersPath = await tmpAnswersPath();
    const out: string[] = [];
    const result = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(Array(200).fill("1")),
      tty: false,
      out: (s) => out.push(s),
    });

    expect(existsSync(answersPath)).toBe(true);
    const onDisk = AnswersFile.parse(JSON.parse(await readFile(answersPath, "utf-8")));
    expect(onDisk.answers).toEqual(result.answers.answers);
    expect(result.unanswered).toEqual([]);
    expect(result.answeredNow).toBe(result.total);
    // every question was rendered
    expect(out.length).toBe(result.total);
  });

  test("'q' stops early and still saves what was answered", async () => {
    const answersPath = await tmpAnswersPath();
    const result = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["1", "1", "1", "q"]),
      tty: false,
      out: () => {},
    });

    expect(result.stoppedEarly).toBe(true);
    expect(Object.keys(result.answers.answers)).toHaveLength(3);
    // the point: quitting at question 4 of 58 must not lose the first three
    const onDisk = await loadAnswersIfPresent(answersPath);
    expect(Object.keys(onDisk!.answers)).toHaveLength(3);
  });

  test("resuming skips what is answered and appends the rest", async () => {
    const answersPath = await tmpAnswersPath();
    const first = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["1", "1", "1", "1", "1", "q"]),
      tty: false,
      out: () => {},
    });
    expect(Object.keys(first.answers.answers)).toHaveLength(5);

    const out: string[] = [];
    const resumed = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(Array(200).fill("1")),
      tty: false,
      skipAnswered: true,
      out: (s) => out.push(s),
    });

    expect(out.length).toBe(resumed.total - 5); // the first five were not re-asked
    expect(resumed.unanswered).toEqual([]);
  });

  test("a corrupt answers file is treated as absent, not fatal", async () => {
    const answersPath = await tmpAnswersPath();
    await mkdir(join(answersPath, ".."), { recursive: true });
    await writeFile(answersPath, "{ this is not json", "utf-8");

    expect(await loadAnswersIfPresent(answersPath)).toBeUndefined();
    // and a run over it still completes rather than throwing mid-flow
    const result = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["1", "q"]),
      tty: false,
      out: () => {},
    });
    expect(result.stoppedEarly).toBe(true);
  });
});

describe("formatPrompt", () => {
  test("shows position, section, the question, and numbered choices", () => {
    const text = formatPrompt(
      {
        question: {
          id: "Q-PD-01", type: "select", text_en: "Did you design human oversight?",
          help_en: "SDAIA Annexure C · PD.1", control_refs: ["SDAIA-PD-01"],
          options: [
            { value: "yes", label_en: "Yes — in place and evidenced", state: "satisfied" },
            { value: "no", label_en: "No", state: "open" },
          ],
        },
        index: 3, total: 58, section: "Phase 1 — Plan & Design",
        choices: [
          { key: "1", label: "Yes — in place and evidenced", value: "yes" },
          { key: "2", label: "No", value: "no" },
        ],
      },
      false,
    );
    expect(text).toContain("[3/58]");
    expect(text).toContain("Phase 1 — Plan & Design");
    expect(text).toContain("Did you design human oversight?");
    expect(text).toContain("1. Yes — in place and evidenced");
    expect(text).toContain("number to answer");
  });

  test("marks the current answer and offers to keep it when resuming", () => {
    const text = formatPrompt(
      {
        question: {
          id: "Q-PD-01", type: "select", text_en: "Q?", control_refs: ["SDAIA-PD-01"],
          options: [
            { value: "yes", label_en: "Yes", state: "satisfied" },
            { value: "no", label_en: "No", state: "open" },
          ],
        },
        index: 1, total: 58, section: "S", existing: "yes",
        choices: [
          { key: "1", label: "Yes", value: "yes" },
          { key: "2", label: "No", value: "no" },
        ],
      },
      false,
    );
    expect(text).toContain("Enter to keep");
    expect(text).toContain("●"); // marks the stored answer
  });
});

describe("the payoff: intake makes a real scan scoreable", () => {
  test("scan alone is unscoreable; scan + answered intake produces a score", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-payoff-"));
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: FIXTURE_DIR,
      startedAt: AT,
      repoLabel: "acme-fintech",
      includeContext: false,
      engine: fakeEngine([fakeDetection()]),
      outFile: findingsPath,
    });

    const before = await runScore({ findingsPath, assessedAt: AT });
    expect(before.assessment.coverage!.scoreable).toBe(false);

    const answersPath = answersPathFor(findingsPath, "sdaia");
    await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme-fintech",
      answeredAt: AT,
      rl: scriptedRl(Array(200).fill("1")),
      tty: false,
      out: () => {},
    });

    const after = await runScore({
      findingsPath,
      intakePath: answersPath,
      intakeDefPath: sdaia.intakeDefPath,
      assessedAt: AT,
    });

    expect(after.assessment.coverage!.scoreable).toBe(true);
    expect(after.assessment.coverage!.assessed_weight_share).toBeGreaterThan(0.8);
    expect(after.assessment.score).toBeGreaterThan(before.assessment.score);
    // and it happened with no network call of any kind
  });
});

describe("adaptive intake — the scan trims the questionnaire", () => {
  /** The five SDAIA hybrid controls carry both a detector and a question. A
   *  detector that fired has already evidenced the gap, and scoring takes the
   *  worst state across channels, so the answer cannot lift the control. The
   *  question is dropped — and the control stays open, never satisfied. */
  const HYBRID_DETECTORS = [
    "data-residency-signal",
    "no-eval-tests",
    "unpinned-model",
    "pii-in-prompt",
  ];

  test("with no scan on hand, every question is still asked", async () => {
    const answersPath = await tmpAnswersPath();
    const result = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["q"]),
      tty: false,
      out: () => {},
    });
    expect(result.total).toBe(58);
    expect(result.hidden).toEqual([]);
  });

  test("fired detectors drop their questions, and those controls stay unanswered", async () => {
    const answersPath = await tmpAnswersPath();
    const findings = Object.fromEntries(HYBRID_DETECTORS.map((d) => [d, true]));
    const result = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["q"]),
      tty: false,
      findings,
      out: () => {},
    });

    expect(result.total).toBeLessThan(58);
    expect(result.hidden.length).toBe(58 - result.total);
    for (const h of result.hidden) expect(h.why.reason).toBe("scan_answered");
    // The load-bearing assertion: not asked is not answered.
    const saved = await loadAnswersIfPresent(answersPath);
    for (const h of result.hidden) {
      expect(saved?.answers[h.id]).toBeUndefined();
      expect(result.unanswered).toContain(h.id);
    }
  });

  test("silent detectors hide nothing — detector silence is not evidence", async () => {
    const answersPath = await tmpAnswersPath();
    const findings = Object.fromEntries(HYBRID_DETECTORS.map((d) => [d, false]));
    const result = await runInteractiveIntake({
      definitionPath: sdaia.intakeDefPath,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["q"]),
      tty: false,
      findings,
      out: () => {},
    });
    expect(result.total).toBe(58);
    expect(result.hidden).toEqual([]);
  });
});
