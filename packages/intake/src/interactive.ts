import type { AnswersFile, IntakeDefinition, Question } from "./schema.js";
import { hiddenReason, type HiddenReason, type VisibilityContext } from "./visibility.js";

/** Walk an intake definition as a conversation.
 *
 * This is the unlock for the free local-first tier (PLAN §0.1): a code scan
 * reaches ~12% coverage, and the questions below take it past 80% — with no
 * server, no API call, and no model. The questions already exist as structured
 * data (`definitions/*.json`, generated from the packs so the two cannot
 * drift); nothing here invents content. It only asks.
 *
 * Pure by construction: all I/O arrives through `ask`, so the whole flow is
 * testable with a scripted function and the CLI owns readline. Determinism
 * (§8.6) is preserved — `answered_at` is caller-supplied, never `new Date()`. */

/** What the caller must answer with. Returning `undefined` means "skip this
 * one" — the question stays unanswered, which scores as `open`/unassessed
 * rather than being silently treated as a "no". */
export type AskFn = (prompt: IntakePrompt) => Promise<string | undefined>;

export interface IntakePrompt {
  question: Question;
  /** 1-based position across the whole definition, for "12 of 58" */
  index: number;
  total: number;
  section: string;
  /** the answer already on file, when resuming */
  existing?: string | boolean;
  /** choices for select/boolean; free text has none */
  choices: PromptChoice[];
}

export interface PromptChoice {
  /** what the caller returns to pick this — "1", "2", … */
  key: string;
  label: string;
  /** the raw value stored in the answers file */
  value: string | boolean;
}

export interface RunIntakeOptions {
  definition: IntakeDefinition;
  ask: AskFn;
  client: string;
  /** ISO datetime, caller-supplied for determinism (§8.6) */
  answeredAt: string;
  /** answers already on file — these are offered back and kept unless changed */
  existing?: AnswersFile | undefined;
  /** when true, questions that already have an answer are not re-asked */
  skipAnswered?: boolean;
  /** detector id → did it report a finding, for `scan_silent` gating. Omit it
   *  and no question is ever hidden on scan grounds (no scan = ask everything). */
  findings?: Record<string, boolean> | undefined;
}

export interface RunIntakeResult {
  answers: AnswersFile;
  /** how many questions the user actually answered in this run */
  answeredNow: number;
  /** questions with no answer at all — they score as unassessed, not as "no".
   *  Hidden questions are in here too: not asking is not answering. */
  unanswered: string[];
  /** questions the adaptive rules did not put to the client, and why */
  hidden: { id: string; why: HiddenReason }[];
  /** true when the user asked to stop early; what they did answer is kept */
  stoppedEarly: boolean;
}

/** Sentinel the caller returns to stop and keep what has been answered. */
export const QUIT = "__quit__";

const YES_NO: PromptChoice[] = [
  { key: "1", label: "Yes", value: true },
  { key: "2", label: "No", value: false },
];

function choicesFor(q: Question): PromptChoice[] {
  switch (q.type) {
    case "boolean":
      return YES_NO;
    case "select":
      return q.options.map((o, i) => ({
        key: String(i + 1),
        label: o.label_en,
        value: o.value,
      }));
    case "text":
      return [];
  }
}

/** Map what the caller returned onto the value stored in the answers file.
 *
 * Fail-safe: anything unrecognized is treated as "no answer" rather than
 * guessed at. `resolveAnswers` already fails closed on unknown values, but a
 * mistyped keystroke should not become a recorded claim about a client's
 * compliance posture. */
function toStoredValue(q: Question, raw: string, choices: PromptChoice[]): string | boolean | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  if (q.type === "text") return trimmed;
  const byKey = choices.find((c) => c.key === trimmed);
  if (byKey) return byKey.value;
  // also accept the literal option value ("yes", "partial", "na") so a scripted
  // or copy-pasted answer works
  const byValue = choices.find(
    (c) => String(c.value).toLowerCase() === trimmed.toLowerCase(),
  );
  return byValue?.value;
}

export async function runIntake(opts: RunIntakeOptions): Promise<RunIntakeResult> {
  const all: { q: Question; section: string }[] = opts.definition.sections.flatMap((s) =>
    s.questions.map((q) => ({ q, section: s.title_en })),
  );
  const answers: Record<string, string | boolean> = { ...(opts.existing?.answers ?? {}) };
  const ctx = (): VisibilityContext => ({ answers, findings: opts.findings });

  // Estimated up front so the counter reads "3 of 31" rather than "3 of 58".
  // An estimate, not a promise: answer-gated questions can appear or vanish as
  // the client answers, and the counter follows them.
  let total = visibleCount(all, ctx());

  let answeredNow = 0;
  let asked = 0;
  let stoppedEarly = false;

  for (const { q, section } of all) {
    // Re-evaluated at ask time, not from a precomputed plan: an answer given
    // three questions ago may have just gated this one.
    if (hiddenReason(q, ctx())) continue;

    const existing = answers[q.id];
    if (opts.skipAnswered && existing !== undefined) continue;

    asked += 1;
    if (asked > total) total = asked;
    const choices = choicesFor(q);
    const raw = await opts.ask({
      question: q,
      index: asked,
      total,
      section,
      ...(existing !== undefined && { existing }),
      choices,
    });

    if (raw === QUIT) {
      stoppedEarly = true;
      break;
    }
    // Enter on a question that already has an answer keeps it; on a fresh one
    // it means "skip", which stays unanswered rather than becoming a "no".
    if (raw === undefined || raw.trim() === "") continue;

    const value = toStoredValue(q, raw, choices);
    if (value === undefined) continue;
    answers[q.id] = value;
    answeredNow += 1;
  }

  const unanswered = all.filter(({ q }) => answers[q.id] === undefined).map(({ q }) => q.id);

  // Computed in a final pass over the WHOLE definition rather than accumulated
  // during the walk: an early quit stops the walk, but the questions past that
  // point are still hidden or not, and a caller reporting "we skipped N" must
  // not have that number depend on where the client stopped.
  const hidden = all.flatMap(({ q }) => {
    const why = hiddenReason(q, ctx());
    return why ? [{ id: q.id, why }] : [];
  });

  return {
    answers: {
      intake: opts.definition.intake,
      intake_version: opts.definition.version,
      client: opts.client,
      answered_at: opts.answeredAt,
      answers,
    },
    answeredNow,
    unanswered,
    hidden,
    stoppedEarly,
  };
}

/** How many of `all` are currently visible, threading answers forward so a
 *  chain of gates resolves in one pass. */
function visibleCount(
  all: { q: Question }[],
  ctx: VisibilityContext,
): number {
  return all.filter(({ q }) => hiddenReason(q, ctx) === undefined).length;
}

/** How far through the questionnaire a stored answers file is.
 *
 * `findings` makes the total adaptive: with a scan on hand, questions the scan
 * has already settled are not counted, so the wizard offers "answer the 31
 * questions" rather than 58. Omit it and the total is the full definition. */
export function intakeProgress(
  definition: IntakeDefinition,
  answers: AnswersFile | undefined,
  findings?: Record<string, boolean> | undefined,
): { answered: number; total: number; full: number } {
  const all = definition.sections.flatMap((s) => s.questions);
  const full = all.length;
  const given = answers?.answers ?? {};
  const visible = all.filter(
    (q) => hiddenReason(q, { answers: given, findings }) === undefined,
  );
  const ids = new Set(visible.map((q) => q.id));
  return {
    answered: Object.keys(given).filter((id) => ids.has(id)).length,
    total: visible.length,
    full,
  };
}
