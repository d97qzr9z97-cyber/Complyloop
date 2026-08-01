/** Brand header. The wordmark is a figlet "Standard" font render of
 * "ComplyLoop" (60 cols — fits 80-col terminals without wrap). Earlier attempt
 * used the ANSI-Shadow block font whose box-drawing corner chars (`╗╔╚╝`)
 * fused between letters; the cleaner ASCII figlet reads unambiguously.
 *
 * Two shapes:
 *  - compact (default, per-command): wordmark + tagline + version rule.
 *  - usage (no command): the compact header followed by a brief of what
 *    the tool does + the commands and common flags.
 *
 * Colors via picocolors (auto-strips under non-TTY / NO_COLOR / CI). */

import { bold, color, dim, supportsColor } from "./theme.js";

export { supportsColor };

const VERSION = "v0.1";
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

/** Full help — printed when no command is given. Brand header + a brief of
 *  what the tool does + commands + common flags. Plain by default so it reads
 *  cleanly in piped output, with lightweight color on a TTY. */
export function renderUsage(opts: { tty?: boolean } = {}): string {
  const tty = opts.tty ?? (supportsColor && !!process.stdout.isTTY);
  const head = renderBrandHeader({ tty });

  const brief = [
    "",
    `${TAGLINE}. Detect AI usage in your codebase, score against`,
    "regulatory frameworks (SDAIA now, CBUAE + EU AI Act soon), and",
    "ship evidence-backed readiness reports — never \"compliant\", always",
    "\"evidence-ready\".",
    "",
    tty ? `${bold("Quick start")}` : "Quick start",
    tty
      ? `  ${color.cyan("cd")} /your/project`
      : "  cd /your/project",
    tty
      ? `  ${color.cyan("complyloop scan")} .        →  scans & writes .complyloop/findings.json`
      : "  complyloop scan .        →  scans & writes .complyloop/findings.json",
    tty
      ? `  ${color.cyan("complyloop score")}         →  prints the readiness scorecard`
      : "  complyloop score         →  prints the readiness scorecard",
    tty
      ? `  ${color.cyan("complyloop report")}        →  generates the full HTML report`
      : "  complyloop report        →  generates the full HTML report",
    tty ? `  ${dim("gitignore .complyloop/ — it's local scanner output")}` : "  gitignore .complyloop/ — it's local scanner output",
  ].join("\n");

  const commands = [
    "",
    tty ? `${bold("Commands")}` : "Commands",
    tty
      ? `  ${color.cyan("scan")} <path>      Scan a repo for AI usage. Default target: the cwd.`
      : "  scan <path>      Scan a repo for AI usage. Default target: the cwd.",
    tty
      ? `  ${color.cyan("score")} [findings]  Score findings against the SDAIA pack. Reads .complyloop/findings.json by default.`
      : "  score [findings]  Score findings against the SDAIA pack. Reads .complyloop/findings.json by default.",
    tty
      ? `  ${color.cyan("report")} [findings] Generate the full HTML/PDF readiness report. Reads .complyloop/findings.json by default.`
      : "  report [findings] Generate the full HTML/PDF readiness report. Reads .complyloop/findings.json by default.",
    tty
      ? `  ${color.cyan("docs")} <file...>   Read documents against their rubric and fold verdicts into the evidence file.`
      : "  docs <file...>   Read documents against their rubric and fold verdicts into the evidence file.",
  ].join("\n");

  const flags = [
    "",
    tty ? `${bold("Common flags")}` : "Common flags",
    "  --plain            strip colors and animations (also auto-set when piped)",
    "  --no-context       scan: strip ≤120-char context lines from findings",
    "  --pack path        score/report: override the framework pack",
    "  --intake path      score/report: pull intake answers into the evidence mix",
    "  --out path         report: write HTML/PDF somewhere else",
    "  --format html|pdf|both   report: output format",
    "  --locale en|ar     report: i18n + RTL (Arabic is a stub this phase)",
    "  --local-model <alias|path>  docs: judge with a local GGUF model (e.g. qwen3-4b-instruct-q4_k_m)",
    "",
  ].join("\n");

  return [head, brief, commands, flags].join("\n");
}