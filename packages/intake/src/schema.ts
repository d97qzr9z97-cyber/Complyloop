import { z } from "zod";

/** PLAN.md §5 1.4 — questionnaire definition format.
 * Design rules:
 *  - every question maps its answer to a ControlState via explicit option
 *    states (no implicit interpretation, so resolution stays deterministic);
 *  - `control_refs` ties a question to the pack controls it evidences —
 *    ids must match `satisfied_by.intake_questions` entries in the pack;
 *  - `ask_when` is conditional visibility (§0.5 "adaptive intake"). Hiding a
 *    question NEVER answers it: a question that is not shown stays absent from
 *    the answers file and therefore resolves to `open` / `unassessed`, exactly
 *    as an explicitly skipped one does. Visibility controls what a human is
 *    asked, never what is recorded about them. */

export const AnswerState = z.enum(["satisfied", "partial", "open"]);
export type AnswerState = z.infer<typeof AnswerState>;

export const SelectOption = z.object({
  value: z.string().min(1),
  label_en: z.string().min(1),
  label_ar: z.string().min(1).optional(),
  state: AnswerState,
});
export type SelectOption = z.infer<typeof SelectOption>;

/** A question is asked only when EVERY rule it declares holds.
 *
 * Both rule kinds are written so that the *default is to ask*: a rule hides a
 * question only on positive evidence that asking is pointless. Missing data
 * (no scan, no prior answer on a `scan_silent` chain) leaves the question
 * visible, because an unasked question is an unassessed control and the client
 * deserves the chance to close it. */
export const VisibilityRule = z.discriminatedUnion("when", [
  /** Ask only if `question` was answered with one of `in`.
   *
   * Used for activity gating: PDPL Article 23 binds only a controller who
   * processes Health Data, so its follow-ups are pointless once the client has
   * stated they do not. The gating question must itself be answered — an
   * unanswered gate hides its dependants rather than asking a follow-up whose
   * premise nobody has established. Those dependants stay unassessed. */
  z.object({
    when: z.literal("answer"),
    question: z.string().regex(/^Q-[A-Z]+-\d{2}$/),
    in: z.array(z.string().min(1)).min(1),
  }),
  /** Ask only if none of `detectors` reported a finding.
   *
   * A fired detector on a hybrid scan+intake control is already a confirmed
   * gap: scoring takes the worst state across channels, so no answer can lift
   * the control, and asking the client to self-report something the scan has
   * already evidenced against them wastes a question. Silence, or no scan at
   * all, keeps the question — detector silence is never sufficient evidence
   * (that is exactly why these controls carry a question). */
  z.object({
    when: z.literal("scan_silent"),
    detectors: z.array(z.string().min(1)).min(1),
  }),
]);
export type VisibilityRule = z.infer<typeof VisibilityRule>;

const questionBase = {
  id: z.string().regex(/^Q-[A-Z]+-\d{2}$/),
  text_en: z.string().min(1),
  text_ar: z.string().min(1).optional(),
  help_en: z.string().optional(),
  control_refs: z.array(z.string().min(1)).min(1),
  /** all rules must hold for the question to be asked; absent = always asked */
  ask_when: z.array(VisibilityRule).min(1).optional(),
};

export const BooleanQuestion = z.object({
  ...questionBase,
  type: z.literal("boolean"),
  /** state when answered true / false */
  true_state: AnswerState,
  false_state: AnswerState,
});

export const SelectQuestion = z.object({
  ...questionBase,
  type: z.literal("select"),
  options: z.array(SelectOption).min(2),
});

/** Free-text evidence capture — never scores on its own; resolves to `partial`
 * when non-empty (a human/LLM reviewer upgrades or downgrades it later). */
export const TextQuestion = z.object({
  ...questionBase,
  type: z.literal("text"),
});

export const Question = z.discriminatedUnion("type", [
  BooleanQuestion,
  SelectQuestion,
  TextQuestion,
]);
export type Question = z.infer<typeof Question>;

export const IntakeSection = z.object({
  id: z.string().regex(/^S-[A-Z]+$/),
  title_en: z.string().min(1),
  title_ar: z.string().min(1).optional(),
  questions: z.array(Question).min(1),
});
export type IntakeSection = z.infer<typeof IntakeSection>;

export const IntakeDefinition = z
  .object({
    intake: z.string().regex(/^[a-z0-9-]+$/),
    version: z.string().regex(/^\d{4}\.\d+$/),
    framework: z.string().regex(/^[a-z0-9-]+$/),
    title_en: z.string().min(1),
    sections: z.array(IntakeSection).min(1),
  })
  .superRefine((def, ctx) => {
    // `seen` doubles as the set of questions that come EARLIER in the walk, so
    // an `answer` rule can only depend on a question already asked. That rules
    // out forward references and cycles by construction — a gate whose own
    // visibility is still undecided could otherwise hide a question forever.
    const seen = new Set<string>();
    const allowedValues = new Map<string, Set<string> | null>();
    def.sections.forEach((s, si) =>
      s.questions.forEach((q, qi) => {
        const at = (field: string) => ["sections", si, "questions", qi, field];
        if (seen.has(q.id))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: at("id"),
            message: `duplicate question id "${q.id}"`,
          });

        for (const rule of q.ask_when ?? []) {
          if (rule.when !== "answer") continue;
          if (rule.question === q.id || !seen.has(rule.question)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at("ask_when"),
              message: `"${q.id}" is gated on "${rule.question}", which is not asked before it`,
            });
            continue;
          }
          // A rule listing a value the gating question cannot produce would
          // hide the dependant permanently and silently — the exact failure
          // mode conditional visibility must not have.
          const values = allowedValues.get(rule.question);
          const bad = values === null ? [] : rule.in.filter((v) => !values?.has(v));
          if (bad.length > 0)
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at("ask_when"),
              message: `"${q.id}" is gated on "${rule.question}" values [${bad.join(", ")}], which that question does not offer`,
            });
        }

        seen.add(q.id);
        // `null` = free text, any value is possible.
        allowedValues.set(
          q.id,
          q.type === "select"
            ? new Set(q.options.map((o) => o.value))
            : q.type === "boolean"
              ? new Set(["true", "false"])
              : null,
        );
      }),
    );
  });
export type IntakeDefinition = z.infer<typeof IntakeDefinition>;

/** Filled answers file (external input — validate at the boundary). */
export const AnswersFile = z.object({
  intake: z.string().min(1),
  intake_version: z.string().min(1),
  client: z.string().min(1),
  answered_at: z.string().datetime(),
  answers: z.record(z.union([z.boolean(), z.string()])),
});
export type AnswersFile = z.infer<typeof AnswersFile>;
