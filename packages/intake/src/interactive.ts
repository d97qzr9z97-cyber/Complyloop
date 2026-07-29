import type { AnswersFile, IntakeDefinition, Question } from "./schema.js";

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
}

export interface RunIntakeResult {
  answers: AnswersFile;
  /** how many questions the user actually answered in this run */
  answeredNow: number;
  /** questions with no answer at all — they score as unassessed, not as "no" */
  unanswered: string[];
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

  let answeredNow = 0;
  let stoppedEarly = false;

  for (const [i, { q, section }] of all.entries()) {
    const existing = answers[q.id];
    if (opts.skipAnswered && existing !== undefined) continue;

    const choices = choicesFor(q);
    const raw = await opts.ask({
      question: q,
      index: i + 1,
      total: all.length,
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
    stoppedEarly,
  };
}

/** How far through the questionnaire a stored answers file is. */
export function intakeProgress(
  definition: IntakeDefinition,
  answers: AnswersFile | undefined,
): { answered: number; total: number } {
  const total = definition.sections.reduce((n, s) => n + s.questions.length, 0);
  if (!answers) return { answered: 0, total };
  const ids = new Set(definition.sections.flatMap((s) => s.questions.map((q) => q.id)));
  const answered = Object.keys(answers.answers).filter((id) => ids.has(id)).length;
  return { answered, total };
}
