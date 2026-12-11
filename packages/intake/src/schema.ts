import { z } from "zod";

/** PLAN.md §5 1.4 — questionnaire definition format.
 * Design rules:
 *  - every question maps its answer to a ControlState via explicit option
 *    states (no implicit interpretation, so resolution stays deterministic);
 *  - `control_refs` ties a question to the pack controls it evidences —
 *    ids must match `satisfied_by.intake_questions` entries in the pack;
 *  - v1 has no conditional visibility (YAGNI until the official SDAIA
 *    questionnaire is captured and demands it). */

export const AnswerState = z.enum(["satisfied", "partial", "open"]);
export type AnswerState = z.infer<typeof AnswerState>;

export const SelectOption = z.object({
  value: z.string().min(1),
  label_en: z.string().min(1),
  label_ar: z.string().min(1).optional(),
  state: AnswerState,
});
export type SelectOption = z.infer<typeof SelectOption>;

const questionBase = {
  id: z.string().regex(/^Q-[A-Z]+-\d{2}$/),
  text_en: z.string().min(1),
  text_ar: z.string().min(1).optional(),
  help_en: z.string().optional(),
  control_refs: z.array(z.string().min(1)).min(1),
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
    const seen = new Set<string>();
    def.sections.forEach((s, si) =>
      s.questions.forEach((q, qi) => {
        if (seen.has(q.id))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["sections", si, "questions", qi, "id"],
            message: `duplicate question id "${q.id}"`,
          });
        seen.add(q.id);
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
  answers: z.record(z.string(), z.union([z.boolean(), z.string()])),
});
export type AnswersFile = z.infer<typeof AnswersFile>;
