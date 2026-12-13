/** The opening brief: what the tool does, what a model would add, and the
 *  commands — rendered as plain lines with no ANSI.
 *
 * Returns strings rather than painting them, so `ui/brand.ts` (the reserved
 * visual surface) stays the only place that knows about colour, and so the
 * copy can be asserted directly in tests — including the §8.1 rule that the
 * word "compliant" never appears.
 *
 * State-aware on purpose. "You have not scanned anything yet" and "you have a
 * scan but no answers" are different situations needing different next steps,
 * and a brief that ignores which one you are in is decoration. */

import { CAPABILITIES, MODEL_CEILING_NOTE, TRUST_NOTE } from "./capabilities.js";

export interface BriefState {
  /** a findings file already exists for the current directory */
  scanned: boolean;
  /** the local model is installed and usable right now */
  modelReady: boolean;
  /** how the tool is invoked, for the examples — `complyloop` or `npx @complyloop/cli` */
  invocation?: string;
}

export interface CommandLine {
  name: string;
  args: string;
  summary: string;
}

/** Grouped so the list reads as a workflow rather than an alphabet. */
export const COMMAND_LINES: readonly { group: string; commands: readonly CommandLine[] }[] = [
  {
    group: "Assess",
    commands: [
      { name: "scan", args: "[path]", summary: "find AI usage and evidence in a codebase" },
      { name: "scope", args: "[findings]", summary: "which frameworks apply, and why" },
      { name: "score", args: "[findings]", summary: "the readiness scorecard (repeat --pack for two frameworks)" },
      { name: "plan", args: "[findings]", summary: "prioritized code, endpoint, document and process to-do list" },
      { name: "certify", args: "[findings]", summary: "the full path to operate/certify in Saudi Arabia, and what is external" },
      { name: "evidence", args: "[findings]", summary: "draft the documents a framework needs, from its artifact rubrics" },
      { name: "report", args: "[findings]", summary: "full HTML/PDF report (EN + AR)" },
      {
        name: "assist",
        args: "[path]",
        summary:
          "conversational agent: clarify findings, confirm docs (--local-model; --resume to continue; --watch to loop on changes)",
      },
      {
        name: "wizard",
        args: "[path]",
        summary: "guided, question-by-question setup (the same flow you get with no arguments)",
      },
    ],
  },
  {
    group: "Evidence",
    commands: [
      { name: "docs", args: "<file...>", summary: "read documents against their rubric" },
    ],
  },
  {
    group: "Local model (optional)",
    commands: [
      { name: "model status", args: "", summary: "what is installed and what it costs" },
      { name: "model install", args: "", summary: "download the runtime and weights" },
      { name: "model remove", args: "", summary: "delete them and reclaim the disk" },
    ],
  },
];

const PAD = Math.max(
  ...COMMAND_LINES.flatMap((g) => g.commands.map((c) => `${c.name} ${c.args}`.trim().length)),
);

/** Format a command for display in the brief, wrapping in backticks for readability. */
function cmdCmd(s: string): string {
  return `\`${s}\``;
}

export function renderBrief(state: BriefState): string[] {
  const cmd = state.invocation ?? "complyloop";
  const lines: string[] = [];

  lines.push("AI governance readiness for Saudi Arabia — SDAIA AI Ethics and PDPL.");
  lines.push(TRUST_NOTE);
  lines.push("");

  lines.push("Without a model, right now:");
  for (const c of CAPABILITIES.filter((c) => c.dryScan)) lines.push(`  ·  ${c.label}`);
  lines.push("");

  const modelOnly = CAPABILITIES.filter((c) => !c.dryScan && c.withModel);
  lines.push(
    state.modelReady
      ? "With the local model (installed):"
      : "With the optional local model (2.50 GB, downloaded once, runs offline):",
  );
  for (const c of modelOnly) lines.push(`  ·  ${c.label}`);
  lines.push(`     ${MODEL_CEILING_NOTE}`);
  if (!state.modelReady) lines.push(`     ${cmd} model install`);
  lines.push("");

  lines.push("Commands");
  for (const group of COMMAND_LINES) {
    lines.push(`  ${group.group}`);
    for (const c of group.commands) {
      lines.push(`    ${`${c.name} ${c.args}`.trim().padEnd(PAD)}  ${c.summary}`);
    }
  }
  lines.push("");
  lines.push(`  Run ${cmd} with no arguments for a guided setup.`);
  lines.push(`  Add ${cmdCmd("-h")} or ${cmdCmd("--help")} to any command for details.`);
  lines.push("");

  // One next step, chosen from where they actually are.
  lines.push("Next");
  lines.push(
    state.scanned
      ? `  ${cmd} score        — you already have a scan in .complyloop/`
      : `  cd /your/project && ${cmd} scan .`,
  );

  return lines;
}
