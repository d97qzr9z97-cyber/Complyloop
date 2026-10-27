/** §0 UX — color palette. picocolors auto-disables when stdout is not a TTY
 * (or NO_COLOR is set, or CI=1), so piped/CI output stays plain. The CLI's
 * argv tests rely on this: stripped text still contains `html:` etc.
 *
 * Brand palette mirrors the HTML report so terminal + report feel like one
 * product: teal brand, and the §1.4 zone red/yellow/green. */

import c from "picocolors";

export const color = c;

export const BRAND = "#2b6cb0";
export const brand = c.blue;

export const zone = {
  red: c.red,
  yellow: c.yellow,
  green: c.green,
};

export const dim = c.dim;
export const bold = c.bold;
export const inverse = c.inverse;

/** Semantic roles for the conversational UI (§0 UX). AI prose is purple, the
 *  user's own input is white, and behind-the-scenes tool steps are muted gray so
 *  the eye can separate "the agent is talking" from "the agent is doing work". */
export const ai = c.magenta;
export const user = c.white;
export const tool = c.gray;

/** Words we surface to the user as "the important numbers": the readiness score
 *  and any artifact/document name. Rendered bold + cyan so they pop inside the
 *  purple prose without recoloring the whole message. */
export const highlight = c.cyan;

/** Questions the agent puts to the user — a distinct color (yellow) so they are
 *  visually separate from the agent's purple statements and the gray tool steps. */
export const question = c.yellow;

/** Questions stay obvious when color is disabled by using a labelled block. */
export function questionBlock(text: string): string {
  const body = text.trim().split("\n").map((line) => `  │ ${line}`).join("\n");
  return [
    question("  ┌─ QUESTION ─────────────────────────────────────────────"),
    question(body),
    question("  └───────────────────────────────────────────────────────"),
  ].join("\n");
}

/** True when ANSI escapes will actually reach the terminal. picocolors
 *  respects NO_COLOR / CI / non-TTY; we expose the same predicate so the
 *  progress bar and brand header can gate themselves independently. */
export const supportsColor: boolean = c.isColorSupported;

/** Strip ANSI escapes from a string — used in snapshot tests so the golden
 *  file is readable on any terminal, color or not. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}
