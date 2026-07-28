import type { IntakeDefinition, Question } from "./schema.js";

/** Adaptive intake — decide which questions a client is actually asked.
 *
 * THE RULE THIS MODULE EXISTS TO PROTECT (PLAN §0.3.5): hiding a question is
 * not answering it. Nothing here writes to the answers file, and nothing here
 * produces a ControlState. A hidden question is simply never put to the client,
 * so it stays absent from the answers file and `resolveAnswers` gives it
 * `open` — which scoring reports as `unassessed`, never as a "no".
 *
 * Every rule is written to fail towards asking: a question is hidden only on
 * positive evidence that the answer cannot change anything. Absent evidence
 * (no scan was run, the gating question is unanswered on a `scan_silent`
 * chain) leaves it visible. */

export interface VisibilityContext {
  /** answers recorded so far — a gate is evaluated against the live set, so a
   *  client who changes an answer mid-run sees the dependants change with it */
  answers: Record<string, string | boolean>;
  /** detector id → did it report a finding. An ABSENT key means the detector
   *  never ran; that must not be read as silence (§0.3.3 — a scan that did not
   *  happen is not a clean scan). */
  findings?: Record<string, boolean> | undefined;
}

/** Why a question was hidden, for the "we skipped N because …" summary. */
export type HiddenReason =
  | { reason: "scan_answered"; detectors: string[] }
  | { reason: "not_applicable"; question: string };

export function hiddenReason(
  q: Question,
  ctx: VisibilityContext,
): HiddenReason | undefined {
  for (const rule of q.ask_when ?? []) {
    if (rule.when === "scan_silent") {
      const fired = rule.detectors.filter((d) => ctx.findings?.[d] === true);
      if (fired.length > 0) return { reason: "scan_answered", detectors: fired };
      continue;
    }
    const given = ctx.answers[rule.question];
    if (given === undefined || !rule.in.includes(String(given)))
      return { reason: "not_applicable", question: rule.question };
  }
  return undefined;
}

export function isVisible(q: Question, ctx: VisibilityContext): boolean {
  return hiddenReason(q, ctx) === undefined;
}

/** How many questions this client will actually see, given what is already
 *  known. Used for the "N of M" counter and the wizard's up-front estimate.
 *  Answer-gated questions are evaluated against `ctx.answers` as it stands, so
 *  before a run starts this is a lower bound, not a promise. */
export function visibleQuestions(
  def: IntakeDefinition,
  ctx: VisibilityContext,
): Question[] {
  const answers = { ...ctx.answers };
  const out: Question[] = [];
  for (const section of def.sections)
    for (const q of section.questions)
      if (isVisible(q, { ...ctx, answers })) out.push(q);
  return out;
}
