/** §5 1.6 — extract the SDAIA assessor-facing question code (e.g. "PD.3")
 * from a control's `citation.section`. The pack stores the internal id as
 * SDAIA-PD-03 but an assessor recognizes "PD.3"; we parse the latter out of
 * the citation text rather than reformat the id, so a framework pack without
 * this convention (CBUAE, EU AI Act) degrades gracefully to the raw id.
 *
 * Determinism (§8.6): pure regex, no clock. */

import type { Control } from "@complyloop/shared";

/** Match "question PD.3" / "question BV.11" / "question PID.14" / "question DM.20". */
const QUESTION_CODE = /\bquestion\s+([A-Z]{1,4})\.(\d{1,3})\b/i;

export function questionCode(control: Control): string {
  const m = control.citation.section.match(QUESTION_CODE);
  if (m) return `${m[1]!.toUpperCase()}.${m[2]}`;
  return control.id;
}

/** Lifecycle stage display key, falling back to `lifecycle_other` if a control
 *  has no lifecycle_stage (e.g. a CBUAE pack without the SDAIA axis). */
export function lifecycleKey(stage: string | undefined): string {
  return stage === undefined ? "lifecycle_other" : `lifecycle.${stage}`;
}