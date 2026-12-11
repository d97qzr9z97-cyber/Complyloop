/** Measuring a judge against human-graded documents.
 *
 * WHY THIS EXISTS. Every claim about judge quality in this repo used to be a
 * one-off script and a number in a commit message. That is not good enough for
 * the decision it feeds: whether a judge may award `satisfied`, which is the
 * difference between "someone read this and it meets the requirement" and
 * "nobody has looked". `LOCAL_MODEL_MAX_STATE` is capped at `partial` today
 * precisely because no durable measurement existed to lift it.
 *
 * WHAT IT MEASURES, AND WHY EACH NUMBER IS HERE.
 *
 *   accuracy       — agreement with a human grader, per criterion. The headline,
 *                    and the least trustworthy number here: on a small corpus a
 *                    reworded prompt moves it by 2 points, which is noise.
 *   false positives— the judge credited a criterion the grader rejected. THE
 *                    number to minimise: crediting a bad document inflates a
 *                    client's score, and §0.3.8 ranks a false finding above a
 *                    miss. A judge may be promoted only on this dropping.
 *   quote yield    — share of `met` verdicts carrying text that actually appears
 *                    in the document. An unquotable verdict is unauditable
 *                    (§8.3): a reviewer cannot check it, only trust it. This
 *                    moved 27% → 82% when prompting changed and is the most
 *                    stable signal on a small corpus.
 *   per-criterion  — failure rate for each criterion ACROSS every case. A
 *     failure rates   criterion that every judge fails on every document is a
 *                    RUBRIC bug, not a judge bug. That is how IA-02 was found:
 *                    three independent judges missed it on a document that
 *                    explicitly names the data it asks about.
 *
 * The runner is pure: the judge is injected, the clock is not read, and the
 * report is a value. A corpus and a judge in, a report out. */

import { z } from "zod";
import type { ArtifactRubric } from "./rubric.js";
import type { ExtractedDocument } from "./extract.js";
import type { Judge } from "./judge.js";

/** One human-graded document. `criteria` is the grader's per-criterion verdict;
 *  a criterion the grader left out is not scored, so a partially-graded case is
 *  usable rather than wrong. */
export const EvalCase = z.object({
  id: z.string().min(1),
  artifact_type: z.string().min(1),
  /** path relative to the corpus directory */
  document: z.string().min(1),
  /** who graded it and when — a corpus with anonymous grades is not evidence */
  grader: z.string().min(1),
  graded_at: z.string().min(1),
  /** what a competent assessor concluded about the document as a whole */
  expected_state: z.enum(["open", "partial", "satisfied"]),
  /** criterion id → did the document meet it */
  criteria: z.record(z.string(), z.boolean()),
  /** why the borderline calls went the way they did — the grader's reasoning is
   *  part of the evidence, not a comment */
  notes: z.record(z.string(), z.string()).default({}),
});
export type EvalCase = z.infer<typeof EvalCase>;

export interface CaseOutcome {
  case_id: string;
  expected_state: string;
  actual_state: string;
  state_agrees: boolean;
  graded: number;
  correct: number;
  false_positives: string[];
  false_negatives: string[];
  met_verdicts: number;
  quoted_verdicts: number;
}

export interface CriterionStat {
  criterion: string;
  graded: number;
  wrong: number;
  /** 0–1; a criterion near 1 across judges is a rubric problem, not a judge one */
  failure_rate: number;
}

export interface EvalReport {
  judge: string;
  prompt_version: string;
  cases: CaseOutcome[];
  graded: number;
  correct: number;
  accuracy: number;
  false_positives: number;
  false_negatives: number;
  states_agreeing: number;
  met_verdicts: number;
  quoted_verdicts: number;
  /** share of `met` verdicts whose quote is verifiable; 1 when nothing was met */
  quote_yield: number;
  /** worst criteria first — the rubric-bug detector */
  by_criterion: CriterionStat[];
}

export interface EvalInput {
  judge: Judge;
  cases: EvalCase[];
  /** case id → the rubric and extracted document to judge it against */
  load: (c: EvalCase) => Promise<{ rubric: ArtifactRubric; document: ExtractedDocument }>;
}

export async function runEval(input: EvalInput): Promise<EvalReport> {
  const outcomes: CaseOutcome[] = [];
  const perCriterion = new Map<string, { graded: number; wrong: number }>();

  for (const c of input.cases) {
    const { rubric, document } = await input.load(c);
    const result = await input.judge.judge({ rubric, document });
    const verdicts = new Map(result.criteria.map((v) => [v.criterion, v]));

    const falsePositives: string[] = [];
    const falseNegatives: string[] = [];
    let correct = 0;
    for (const [id, expected] of Object.entries(c.criteria)) {
      const actual = verdicts.get(id)?.met === true;
      if (actual === expected) correct += 1;
      else if (actual) falsePositives.push(id);
      else falseNegatives.push(id);

      const stat = perCriterion.get(id) ?? { graded: 0, wrong: 0 };
      perCriterion.set(id, {
        graded: stat.graded + 1,
        wrong: stat.wrong + (actual === expected ? 0 : 1),
      });
    }

    const met = result.criteria.filter((v) => v.met);
    outcomes.push({
      case_id: c.id,
      expected_state: c.expected_state,
      actual_state: result.state,
      state_agrees: result.state === c.expected_state,
      graded: Object.keys(c.criteria).length,
      correct,
      false_positives: falsePositives,
      false_negatives: falseNegatives,
      met_verdicts: met.length,
      quoted_verdicts: met.filter((v) => v.quote.length > 0).length,
    });
  }

  const sum = (f: (o: CaseOutcome) => number) => outcomes.reduce((s, o) => s + f(o), 0);
  const graded = sum((o) => o.graded);
  const correct = sum((o) => o.correct);
  const metVerdicts = sum((o) => o.met_verdicts);
  const quoted = sum((o) => o.quoted_verdicts);

  return {
    judge: input.judge.analyzer,
    prompt_version: input.judge.promptVersion,
    cases: outcomes,
    graded,
    correct,
    accuracy: graded === 0 ? 1 : correct / graded,
    false_positives: sum((o) => o.false_positives.length),
    false_negatives: sum((o) => o.false_negatives.length),
    states_agreeing: outcomes.filter((o) => o.state_agrees).length,
    met_verdicts: metVerdicts,
    quoted_verdicts: quoted,
    quote_yield: metVerdicts === 0 ? 1 : quoted / metVerdicts,
    by_criterion: [...perCriterion.entries()]
      .map(([criterion, s]) => ({
        criterion,
        graded: s.graded,
        wrong: s.wrong,
        failure_rate: s.graded === 0 ? 0 : s.wrong / s.graded,
      }))
      .sort((a, b) => b.failure_rate - a.failure_rate || a.criterion.localeCompare(b.criterion)),
  };
}

/** Human-readable report. Deliberately plain text: it goes in a commit message
 *  or a review note, where a table a reviewer can read beats a JSON blob. */
export function formatEvalReport(r: EvalReport): string {
  const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
  const lines = [
    `judge: ${r.judge}  (prompt ${r.prompt_version})`,
    `accuracy    ${r.correct}/${r.graded} (${pct(r.accuracy)})`,
    `false pos   ${r.false_positives}   <- the number that gates promotion`,
    `false neg   ${r.false_negatives}`,
    `quote yield ${r.quoted_verdicts}/${r.met_verdicts} (${pct(r.quote_yield)})`,
    `states      ${r.states_agreeing}/${r.cases.length} documents landed on the graded state`,
    "",
    "per case:",
    ...r.cases.map(
      (c) =>
        `  ${c.case_id.padEnd(34)} ${c.correct}/${c.graded}  ` +
        `state ${c.actual_state}${c.state_agrees ? "" : ` (graded ${c.expected_state})`}` +
        (c.false_positives.length ? `  FP: ${c.false_positives.join(",")}` : ""),
    ),
    "",
    "criteria most often wrong (a criterion every judge fails is a RUBRIC bug):",
    ...r.by_criterion
      .filter((c) => c.wrong > 0)
      .slice(0, 8)
      .map((c) => `  ${c.criterion.padEnd(10)} wrong ${c.wrong}/${c.graded} (${pct(c.failure_rate)})`),
  ];
  return lines.join("\n");
}
