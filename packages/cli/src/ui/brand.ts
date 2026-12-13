/** Brand header. The wordmark is a figlet "Standard" font render of
 * "ComplyLoop" (60 cols — fits 80-col terminals without wrap). Earlier attempt
 * used the ANSI-Shadow block font whose box-drawing corner chars (`╗╔╚╝`)
 * fused between letters; the cleaner ASCII figlet reads unambiguously.
 *
 * Two shapes:
 *  - compact (default, per-command): wordmark + tagline + version rule.
 *  - usage (no command): the compact header followed by the opening brief.
 *
 * Colors via picocolors (auto-strips under non-TTY / NO_COLOR / CI). */

import { bold, color, dim, supportsColor } from "./theme.js";
import { renderBrief, type BriefState } from "../brief/render.js";

export { supportsColor };

const VERSION = "v0.3";
const TAGLINE = "AI governance evidence engine";

const WORDMARK = [
  "   ____                      _       _                      ",
  "  / ___|___  _ __ ___  _ __ | |_   _| |    ___   ___  _ __  ",
  " | |   / _ \\| '_ ` _ \\| '_ \\| | | | | |   / _ \\ / _ \\| '_ \\ ",
  " | |__| (_) | | | | | | |_) | | |_| | |__| (_) | (_) | |_) |",
  "  \\____\\___/|_| |_| |_| .__/|_|\\__, |_____|\\___/ \\___/| .__/ ",
  "                      |_|      |___/                 |_|    ",
].join("\n");

/** Compact header. `opts.tty` defaults to `supportsColor`. Pass false to force
 *  plain. */
export function renderBrandHeader(opts: { tty?: boolean; version?: string } = {}): string {
  const tty = opts.tty ?? supportsColor;
  const ver = opts.version ?? VERSION;
  const rule = tty ? color.blue("─".repeat(60)) : "─".repeat(60);
  const tagline = `${dim("·")}  ${TAGLINE}  ${dim(ver)}`;
  return tty
    ? [color.blue(WORDMARK), tagline, rule].join("\n")
    : [WORDMARK, `ComplyLoop ${ver} — ${TAGLINE}`, rule].join("\n");
}

export function printBrandHeader(opts: { tty?: boolean; version?: string } = {}): void {
  // eslint-disable-next-line no-console
  console.log(renderBrandHeader(opts));
}

/** Full help — and the opening brief, printed when no command is given.
 *
 *  The CONTENT lives in `../brief/`: what the tool does without a model, what
 *  the optional model adds, the grouped command list, and one next step chosen
 *  from where the user actually is. Keeping it there means it can be asserted
 *  in tests without rendering ANSI, and means this reserved visual surface owns
 *  only the paint.
 *
 *  That split also deleted the tty/plain duplication this function used to
 *  carry — picocolors already strips when output is not a terminal, so writing
 *  every line twice was always redundant. And the old hand-maintained flag list
 *  is gone: it had drifted from the real `parseArgs` tables in main.ts, which
 *  is the failure mode any duplicated list eventually reaches.
 *
 *  DESIGN OWNER: the capability split and the grouped command table are new
 *  shapes. Content and structure are engine-side; the visual treatment is
 *  yours. */
export function renderUsage(
  opts: { tty?: boolean; state?: BriefState; version?: string } = {},
): string {
  const tty = opts.tty ?? (supportsColor && !!process.stdout.isTTY);
  const paint = (f: (s: string) => string, s: string): string => (tty ? f(s) : s);

  const state: BriefState = opts.state ?? { scanned: false, modelReady: false };

  const body = renderBrief(state).map((line) => {
    if (line.length === 0) return line;
    // Section headings are the only unindented lines.
    if (!line.startsWith(" ")) {
      return /:$|^(Commands|Next)$/.test(line) ? paint(bold, line) : line;
    }
    // An indented line that starts with an invocation reads as a command.
    if (/^\s+(complyloop|npx @complyloop\/cli|cd )/.test(line)) return paint(color.cyan, line);
    // Group labels inside the command block.
    if (/^ {2}\S/.test(line) && !line.includes("·")) return paint(dim, line);
    return line;
  });

  return [renderBrandHeader({ tty, ...(opts.version !== undefined && { version: opts.version }) }), "", ...body, ""].join("\n");
}
