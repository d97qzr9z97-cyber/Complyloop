import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as readline from "node:readline/promises";
import { describe, expect, test } from "vitest";
import { AnswersFile, artifactQuestions } from "@complyloop/intake";
import { DocumentsFile, FrameworkPack } from "@complyloop/shared";
import {
  KNOWN_FRAMEWORKS,
  answersPathFor,
  formatPrompt,
  loadAnswersIfPresent,
  runInteractiveIntake,
  runScan,
  runScore,
  documentsPathFor,
  formatArtifactPrompt,
  runInteractiveArtifacts,
} from "../src/index.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine } from "./helpers.js";

const AT = "2026-07-26T00:00:00.000Z";
// PDPL is the only pack that still asks questions: SDAIA is entirely
// artifact-evidenced now (PLAN §0.5), and its PDPL_QUESTIONS-question definition is gone.
// What survives here are the five PDPL activity-gated articles — business
// facts ("do you process Health Data?") that no document can answer.
const pdpl = KNOWN_FRAMEWORKS.find((f) => f.id === "pdpl-ksa")!;
const PDPL_DEF = pdpl.intakeDefPath!;
const PDPL_QUESTIONS = 5;

const scriptedRl = (answers: string[]): readline.Interface => {
  let i = 0;
  return {
    question: async () => answers[i++] ?? "",
    close: () => {},
  } as unknown as readline.Interface;
};

async function tmpAnswersPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-intake-"));
  return join(dir, ".complyloop", "intake-answers-pdpl-ksa.json");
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
      definitionPath: PDPL_DEF,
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
      definitionPath: PDPL_DEF,
      answersPath,
      client: "acme",
      answeredAt: AT,
      rl: scriptedRl(["1", "1", "1", "q"]),
      tty: false,
      out: () => {},
    });

    expect(result.stoppedEarly).toBe(true);
    expect(Object.keys(result.answers.answers)).toHaveLength(3);
    // the point: quitting at question 4 of PDPL_QUESTIONS must not lose the first three
    const onDisk = await loadAnswersIfPresent(answersPath);
    expect(Object.keys(onDisk!.answers)).toHaveLength(3);
  });

  test("resuming skips what is answered and appends the rest", async () => {
    const answersPath = await tmpAnswersPath();
    const first = await runInteractiveIntake({
      definitionPath: PDPL_DEF,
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
      definitionPath: PDPL_DEF,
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
      definitionPath: PDPL_DEF,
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
        index: 3, total: PDPL_QUESTIONS, section: "Phase 1 — Plan & Design",
        choices: [
          { key: "1", label: "Yes — in place and evidenced", value: "yes" },
          { key: "2", label: "No", value: "no" },
        ],
      },
      false,
    );
    expect(text).toContain("[3/5]");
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
        index: 1, total: PDPL_QUESTIONS, section: "S", existing: "yes",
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

describe("the payoff: the artifact questionnaire makes a real scan scoreable", () => {
  test("scan alone is unscoreable; scan + declared documents produces a score", async () => {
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

    // Artifact-first: ~10 questions about the documents the client holds, not
    // 58 about individual controls. Answering "yes" to all of them declares
    // the evidence exists — unverified, so every cluster lands on `partial`.
    const pack = FrameworkPack.parse(
      JSON.parse(await readFile(KNOWN_FRAMEWORKS.find((f) => f.id === "sdaia")!.packPath, "utf-8")),
    );
    const questions = artifactQuestions([pack]);
    expect(questions.length).toBeLessThan(12);

    const documentsPath = documentsPathFor(findingsPath);
    await runInteractiveArtifacts({
      questions,
      documentsPath,
      client: "acme-fintech",
      assessedAt: AT,
      rl: scriptedRl(Array(questions.length).fill("1")),
      tty: false,
      out: () => {},
    });

    const after = await runScore({ findingsPath, documentsPath, assessedAt: AT });

    expect(after.assessment.coverage!.scoreable).toBe(true);
    expect(after.assessment.coverage!.assessed_weight_share).toBeGreaterThan(0.8);
    expect(after.assessment.score).toBeGreaterThan(before.assessment.score);
    // Declared, not verified: nothing self-declared reaches `satisfied`.
    for (const c of after.assessment.controls)
      if (c.state === "satisfied")
        expect(
          pack.controls.find((p) => p.id === c.id)!.satisfied_by.detectors.length,
          `${c.id} reached satisfied without a detector backing it`,
        ).toBeGreaterThan(0);
    // and it happened with no network call of any kind
  });
});

describe("artifact questionnaire — the terminal side", () => {
  const sdaiaPack = () =>
    readFile(KNOWN_FRAMEWORKS.find((f) => f.id === "sdaia")!.packPath, "utf-8").then((s) =>
      FrameworkPack.parse(JSON.parse(s)),
    );

  test("documentsPathFor is ONE file per project, not per framework", () => {
    // The opposite of the answers file: an impact assessment is the same
    // document whether SDAIA or PDPL asks for it, so answering once counts
    // for both.
    expect(documentsPathFor("/proj/.complyloop/findings.json")).toBe(
      "/proj/.complyloop/documents.json",
    );
  });

  test("walks the artifacts, writes a valid DocumentsFile, and nothing reaches satisfied", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-artifacts-"));
    const documentsPath = join(dir, ".complyloop", "documents.json");
    const questions = artifactQuestions([await sdaiaPack()]);
    const out: string[] = [];

    const result = await runInteractiveArtifacts({
      questions,
      documentsPath,
      client: "acme",
      assessedAt: AT,
      rl: scriptedRl(Array(questions.length).fill("1")),
      tty: false,
      out: (s) => out.push(s),
    });

    expect(existsSync(documentsPath)).toBe(true);
    const onDisk = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(onDisk.documents).toEqual(result.documents.documents);
    expect(Object.values(onDisk.documents)).not.toContain("satisfied");
    expect(out).toHaveLength(questions.length);
  });

  test("'q' stops early and still saves what was answered", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-artifacts-"));
    const documentsPath = join(dir, ".complyloop", "documents.json");
    const questions = artifactQuestions([await sdaiaPack()]);

    const result = await runInteractiveArtifacts({
      questions,
      documentsPath,
      client: "acme",
      assessedAt: AT,
      rl: scriptedRl(["1", "1", "q"]),
      tty: false,
      out: () => {},
    });

    expect(result.stoppedEarly).toBe(true);
    const onDisk = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(Object.keys(onDisk.documents)).toHaveLength(2);
  });

  test("a discovered file is shown for confirmation, not treated as the answer", async () => {
    const questions = artifactQuestions([await sdaiaPack()], [
      { artifact_type: "impact-assessment", path: "docs/impact-assessment.md" },
    ]);
    const impact = questions.find((q) => q.artifact === "impact-assessment")!;
    const rendered = formatArtifactPrompt(
      { question: impact, index: 1, total: questions.length, choices: [] },
      false,
    );
    expect(rendered).toContain("found in your repo: docs/impact-assessment.md");
    expect(rendered).toContain(`covers ${impact.controls.length} controls`);
  });
});
