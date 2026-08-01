import { readFile } from "node:fs/promises";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { EvalCase, formatEvalReport, runEval, type EvalReport } from "../src/eval.js";
import { extractText } from "../src/extract.js";
import { loadRubric } from "../src/rubric.js";
import { lexicalJudge, modelJudge, type ModelClient } from "../src/judge.js";
import type { ArtifactType } from "@complyloop/shared";

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = resolvePath(HERE, "../eval/cases.json");

async function loadCases(): Promise<EvalCase[]> {
  const raw = JSON.parse(await readFile(CORPUS, "utf-8")) as { cases: unknown[] };
  return raw.cases.map((c) => EvalCase.parse(c));
}

/** The judge prompts one criterion at a time, so a stub client identifies which
 *  criterion it is being asked about from the prompt. `(REQUIRED)` is optional
 *  and a bare id is followed by a colon — both forms must parse, or a stub
 *  silently answers about the wrong criterion. */
const criterionOf = (prompt: string): string =>
  (/CRITERION (\S+?):?\s/.exec(prompt)?.[1] ?? "").replace(/:$/, "");

const load = async (c: EvalCase) => ({
  rubric: await loadRubric(c.artifact_type as ArtifactType),
  document: await extractText(resolvePath(dirname(CORPUS), c.document)),
});

const evaluate = async (judge: Parameters<typeof runEval>[0]["judge"]): Promise<EvalReport> =>
  runEval({ judge, cases: await loadCases(), load });

describe("the graded corpus is well-formed", () => {
  test("every case parses, points at a readable document, and cites its grader", async () => {
    const cases = await loadCases();
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const { rubric, document } = await load(c);
      expect(document.text.length).toBeGreaterThan(0);
      // A grade against a criterion the rubric does not have is a stale grade.
      const ids = new Set(rubric.criteria.map((x) => x.id));
      for (const id of Object.keys(c.criteria)) expect(ids.has(id)).toBe(true);
      expect(c.grader).not.toBe("");
    }
  });

  test("the corpus states its own limits — an unqualified corpus invites false confidence", async () => {
    const raw = JSON.parse(await readFile(CORPUS, "utf-8")) as { limits?: string[] };
    expect(raw.limits?.length).toBeGreaterThan(2);
    expect(raw.limits!.join(" ")).toMatch(/synthetic/i);
  });
});

describe("runEval — measuring a judge against human grades", () => {
  test("a judge that agrees with every grade scores 100% with no false positives", async () => {
    const cases = await loadCases();
    // Which case is being judged has to come from the prompt too — the same
    // criterion id is graded differently on the draft and the final document,
    // so a stub keyed on the id alone would answer the wrong case's grade.
    const texts = await Promise.all(
      cases.map(async (c) => ({ c, text: (await load(c)).document.text })),
    );
    const perfect: ModelClient = async (prompt) => {
      const id = criterionOf(prompt);
      const hit = texts.find(({ text }) => prompt.includes(text));
      return JSON.stringify({ criteria: [{ id, met: hit?.c.criteria[id] === true, quote: "" }] });
    };
    const r = await runEval({
      judge: modelJudge({ client: perfect, analyzer: "oracle" }),
      cases,
      load,
    });
    expect(r.false_positives).toBe(0);
    expect(r.accuracy).toBe(1);
  });

  test("a judge that credits everything is caught by false positives, not by accuracy", async () => {
    // The point of tracking false positives separately: a yes-man scores a
    // respectable accuracy on a corpus with many true criteria while being
    // exactly the judge that inflates a client's score.
    const yesMan: ModelClient = async (prompt) =>
      JSON.stringify({
        criteria: [{ id: criterionOf(prompt), met: true, quote: "" }],
      });
    const r = await evaluate(modelJudge({ client: yesMan, analyzer: "yes-man" }));
    expect(r.false_positives).toBeGreaterThan(5);
    expect(r.false_negatives).toBe(0);
  });

  test("quote yield falls when a judge cannot point at the document", async () => {
    const unquotable: ModelClient = async (prompt) =>
      JSON.stringify({
        criteria: [
          { id: criterionOf(prompt), met: true, quote: "not in the document" },
        ],
      });
    const r = await evaluate(modelJudge({ client: unquotable, analyzer: "paraphraser" }));
    expect(r.met_verdicts).toBeGreaterThan(0);
    expect(r.quote_yield).toBe(0);
  });

  test("per-criterion failure rates rank the rubric's weak spots first", async () => {
    const r = await evaluate(lexicalJudge);
    expect(r.by_criterion.length).toBeGreaterThan(0);
    for (let i = 1; i < r.by_criterion.length; i += 1) {
      expect(r.by_criterion[i - 1]!.failure_rate).toBeGreaterThanOrEqual(
        r.by_criterion[i]!.failure_rate,
      );
    }
  });

  test("the report reads as prose a reviewer can put in a review note", async () => {
    const text = formatEvalReport(await evaluate(lexicalJudge));
    expect(text).toContain("accuracy");
    expect(text).toContain("false pos");
    expect(text).toContain("quote yield");
    expect(text).toMatch(/RUBRIC bug/);
  });
});

describe("regression gate — the built-in judge must not silently get worse", () => {
  test("the lexical judge holds its measured accuracy and false-positive count", async () => {
    // Pinned from a real run, not aspirational. A cue-list or rubric edit that
    // drops these is a regression and must fail here rather than in a client
    // report. Raise the floor when a change genuinely improves it.
    const r = await evaluate(lexicalJudge);
    expect(r.accuracy).toBeGreaterThanOrEqual(0.76);
    expect(r.false_positives).toBeLessThanOrEqual(3);
    expect(r.states_agreeing).toBe(r.cases.length);
  });

  test("IA-02 is the corpus's weakest criterion — a rubric problem, not a judge one", async () => {
    // IA-02 asks for sensitive personal-data attributes. Both graded impact
    // assessments name them outright ("applicant name, national ID, income, and
    // credit history"), and judges still miss it: the lexical judge fails it on
    // the draft, and BOTH model configurations failed it on both documents.
    //
    // Precision matters here, because the earlier note in this repo overstated
    // it: the lexical judge does get IA-02 right on the final document, so the
    // failure rate is 0.5, not 1. Weakest criterion in the corpus, not a
    // universal miss. It is a REQUIRED criterion, so whenever it is missed the
    // artifact is capped — which is why it is worth a standing test.
    //
    // Handed to the rubric reviewer (§0.6). When the wording is fixed this
    // should start failing: that is the signal to retire it.
    const r = await evaluate(lexicalJudge);
    const ia02 = r.by_criterion.find((c) => c.criterion === "IA-02");
    expect(ia02?.failure_rate).toBe(0.5);
    expect(r.by_criterion[0]!.failure_rate).toBeGreaterThanOrEqual(ia02!.failure_rate);
  });
});
