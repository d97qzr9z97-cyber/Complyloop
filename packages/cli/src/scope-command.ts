/** `complyloop scope [findings]` — which frameworks apply to you, and why.
 *
 * `proposeScope` and `renderScope` already existed and are pure over the
 * findings file, but were reachable only from inside the wizard. Exposing them
 * costs almost nothing and gives the no-model path its single most useful
 * standalone answer: an SME who has run one scan can find out that SDAIA binds
 * them unconditionally, that PDPL almost certainly binds them because the scan
 * saw user records and a payment processor, and which documents that implies —
 * before answering a single question.
 *
 * It PROPOSES. Applicability defaults to true in every branch and only an
 * explicit human "no" removes a framework (§0.3.4): a scan can prove personal
 * data IS processed and can never prove it is not. This command therefore
 * prints reasons, not rulings, and says so. */

import { readFile } from "node:fs/promises";
import { FindingsFile, FrameworkPack } from "@complyloop/shared";
import { proposeScope, renderScope, type ScopeFrameworkInput } from "./scope.js";
import { KNOWN_FRAMEWORKS, type FrameworkChoice } from "./score.js";

export interface ScopeCommandOptions {
  findingsPath: string;
  /** defaults to every pack the CLI ships */
  frameworks?: readonly FrameworkChoice[];
}

export interface ScopeCommandResult {
  text: string;
  /** ids of frameworks the scan cannot settle on its own */
  needsConfirmation: string[];
}

export async function runScope(opts: ScopeCommandOptions): Promise<ScopeCommandResult> {
  const findings = FindingsFile.parse(JSON.parse(await readFile(opts.findingsPath, "utf-8")));

  const inputs: ScopeFrameworkInput[] = [];
  for (const f of opts.frameworks ?? KNOWN_FRAMEWORKS) {
    inputs.push({
      id: f.id,
      label: f.label,
      pack: FrameworkPack.parse(JSON.parse(await readFile(f.packPath, "utf-8"))),
      applies_when: f.appliesWhen,
    });
  }

  const proposal = proposeScope(findings, inputs);
  const needsConfirmation = proposal.frameworks.filter((f) => f.needs_confirmation).map((f) => f.id);

  const lines = [renderScope(proposal)];
  if (needsConfirmation.length > 0) {
    lines.push(
      "",
      "These are proposals, not rulings. A scan can prove personal data IS",
      "processed; it can never prove it is not — so anything above marked for",
      "confirmation stays in scope until you say otherwise.",
    );
  }
  lines.push("", "next: complyloop score");

  return { text: lines.join("\n"), needsConfirmation };
}
