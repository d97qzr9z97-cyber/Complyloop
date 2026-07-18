import type { IntakeDefinition, Question } from "./schema.js";

/** PLAN.md §5 1.4 — MVP delivery format: a markdown questionnaire the
 * founder walks through with the client on a call. Answers are transcribed
 * into an AnswersFile JSON and validated at the boundary (schema.ts).
 * Pure rendering — interpreting answers is resolveAnswers' job, never this
 * module's. */

export function renderMarkdown(def: IntakeDefinition): string {
  const lines: string[] = [
    `# ${def.title_en}`,
    "",
    `Intake: \`${def.intake}@${def.version}\` · Framework: \`${def.framework}\``,
    "",
    "Answer every question — an unanswered question scores as **open** (no benefit of the doubt).",
  ];
  for (const section of def.sections) {
    lines.push("", `## ${section.title_en} (\`${section.id}\`)`);
    for (const q of section.questions) {
      lines.push("", `### ${q.id} — ${q.text_en}`);
      if (q.help_en) lines.push("", `_${q.help_en}_`);
      lines.push(...answerBlock(q));
    }
  }
  return `${lines.join("\n")}\n`;
}

function answerBlock(q: Question): string[] {
  switch (q.type) {
    case "boolean":
      return ["", "- [ ] Yes", "- [ ] No"];
    case "select":
      return ["", ...q.options.map((o) => `- [ ] ${o.label_en} (\`${o.value}\`)`)];
    case "text":
      return ["", "> Answer:", ">"];
  }
}
