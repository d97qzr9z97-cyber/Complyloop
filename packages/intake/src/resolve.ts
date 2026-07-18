import type { ControlState } from "@complyloop/shared";
import type { AnswersFile, IntakeDefinition, Question } from "./schema.js";

/** Resolve a filled answers file against its definition into the
 * `intake` evidence map consumed by @complyloop/scoring.
 * Rules (mirror scoring's "missing evidence is open", §0 handoff):
 *  - unanswered question → open
 *  - boolean → its declared true_state/false_state
 *  - select → the chosen option's state; unknown value → open (fail closed)
 *  - text → partial when non-empty (pending review), open when empty */

export interface ResolveResult {
  states: Record<string, ControlState>;
  problems: string[];
}

function resolveOne(q: Question, raw: boolean | string | undefined): {
  state: ControlState;
  problem?: string;
} {
  if (raw === undefined) return { state: "open" };
  switch (q.type) {
    case "boolean":
      if (typeof raw !== "boolean")
        return { state: "open", problem: `${q.id}: expected boolean, got ${typeof raw}` };
      return { state: raw ? q.true_state : q.false_state };
    case "select": {
      const opt = q.options.find((o) => o.value === raw);
      if (!opt) return { state: "open", problem: `${q.id}: unknown option "${String(raw)}"` };
      return { state: opt.state };
    }
    case "text":
      return { state: typeof raw === "string" && raw.trim().length > 0 ? "partial" : "open" };
  }
}

export function resolveAnswers(def: IntakeDefinition, answers: AnswersFile): ResolveResult {
  const problems: string[] = [];
  if (answers.intake !== def.intake || answers.intake_version !== def.version)
    problems.push(
      `answers are for ${answers.intake}@${answers.intake_version}, definition is ${def.intake}@${def.version}`,
    );

  const states: Record<string, ControlState> = {};
  const known = new Set<string>();
  for (const section of def.sections) {
    for (const q of section.questions) {
      known.add(q.id);
      const { state, problem } = resolveOne(q, answers.answers[q.id]);
      states[q.id] = state;
      if (problem) problems.push(problem);
    }
  }
  for (const id of Object.keys(answers.answers)) {
    if (!known.has(id)) problems.push(`answer for unknown question "${id}"`);
  }
  return { states, problems };
}

/** Cross-check: every intake question referenced by a pack exists in the
 * definition, and every definition question references at least one real
 * control. Run in tests and CI, not at runtime. */
export function crossCheckWithPack(
  def: IntakeDefinition,
  pack: { controls: { id: string; satisfied_by: { intake_questions: string[] } }[] },
): string[] {
  const problems: string[] = [];
  const defQuestions = new Set(def.sections.flatMap((s) => s.questions.map((q) => q.id)));
  const packRefs = new Map<string, string[]>();
  for (const c of pack.controls)
    for (const q of c.satisfied_by.intake_questions)
      packRefs.set(q, [...(packRefs.get(q) ?? []), c.id]);

  for (const [q, controls] of packRefs)
    if (!defQuestions.has(q))
      problems.push(`pack controls [${controls.join(", ")}] reference missing question "${q}"`);

  const controlIds = new Set(pack.controls.map((c) => c.id));
  for (const s of def.sections)
    for (const q of s.questions)
      for (const ref of q.control_refs)
        if (!controlIds.has(ref))
          problems.push(`question "${q.id}" references unknown control "${ref}"`);
  return problems;
}
