/** §0 UX — interactive wizard. When the user types just `complyloop` (no
 * subcommand) on a TTY, the wizard walks them through the full flow with
 * [Y/n] prompts: scan → score → report → open. The cwd is the default scan
 * target, so they never type a path. Power users can still run
 * `complyloop scan/score/report` directly — see main.ts.
 *
 * Determinism (§8.6): the wizard is interactive, so it lives entirely in
 * main.ts's no-command path; the pure `runScan`/`runScore`/`runReport`
 * functions still hold, and their deterministic tests stay green.
 *
 * Prompts use `node:readline/promises`. Default is YES — pressing Enter
 * continues, which keeps the flow frictionless. Ctrl-C or "n" exits cleanly.
 * Non-TTY (piped stdout, CI, --plain) skips the wizard and prints help. */

import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { runScan } from "./scan.js";
import type { Engine } from "./engine.js";
import { runScore } from "./score.js";
import { runReport } from "./report.js";
import { createScanReporter, createReportReporter } from "./ui/progress.js";
import { renderScorecard } from "./ui/scorecard.js";
import { dim, bold, supportsColor } from "./ui/theme.js";
import { color as colorPicocolors } from "./ui/theme.js";
import { printBrandHeader } from "./ui/brand.js";

export interface WizardOptions {
  /** Scan target dir. Defaults to cwd. Pass for testing. */
  scanPath?: string;
  /** Findings file path. Defaults to <scanPath>/.complyloop/findings.json. */
  findingsPath?: string;
  /** Force plain (no color). */
  plain?: boolean;
  /** Override the readline interface for tests. */
  rl?: readline.Interface;
  /** Override platform opener for tests. */
  openFile?: (path: string) => void;
  /** Override the scan engine (same DI as `runScan`) so tests never shell
   *  out to `@systima/comply`. */
  engine?: Engine;
}

export async function runWizard(opts: WizardOptions = {}): Promise<void> {
  const tty = !opts.plain && supportsColor && !!process.stdout.isTTY;
  const scanPath = resolve(opts.scanPath ?? process.cwd());
  const findingsPath = resolve(opts.findingsPath ?? defaultFindingsPath(scanPath));
  const rl = opts.rl ?? readline.createInterface({ input, output, terminal: tty });
  const open = opts.openFile ?? defaultOpen;

  try {
    if (tty) printBrandHeader({ tty });

    const scanName = tty ? bold(basename(scanPath)) : basename(scanPath);
    const existing = existsSync(findingsPath);
    const firstPrompt = existing
      ? `Found an existing scan at ${dim(relativeOrSelf(findingsPath))}.\nRe-scan ${scanName} now? ${hintYn()}`
      : `Scan ${scanName} now? ${hintYn()}`;
    if (!(await confirm(rl, firstPrompt, true))) {
      if (existing) {
        // Skip to score
        await scoreAndMaybeReport(findingsPath, tty, rl, open);
      } else {
        out(tty, `\nNothing to score yet — run ${colorCmd("complyloop scan .", tty)} to start.`);
      }
      return;
    }

    // Phase 1: scan the cwd with progress bar
    mkdirSync(dirname(findingsPath), { recursive: true });
    out(tty, "");
    const { file, detectionCount } = await runScan({
      scanPath,
      startedAt: new Date().toISOString(),
      repoLabel: basename(scanPath),
      includeContext: true,
      outFile: findingsPath,
      // `exactOptionalPropertyTypes` — omit the key rather than pass undefined.
      ...(opts.engine ? { engine: opts.engine } : {}),
      onProgress: createScanReporter({ tty }),
    });
    out(tty, "");
    out(tty, `${colorGreen(tty, "✓")} scanned ${file.scan.file_count} files — ${detectionCount} AI detections, ${file.systems.length} system(s)`);
    out(tty, `${colorGreen(tty, "✓")} ${file.findings.length} findings written to ${dim(relativeOrSelf(findingsPath))}`);

    // Phase 2: score
    if (!(await confirm(rl, `\nScore the findings now? ${hintYn()}`, true))) {
      out(tty, `\nSkipped score. Run ${colorCmd("complyloop score", tty)} when ready.`);
      return;
    }
    await scoreAndMaybeReport(findingsPath, tty, rl, open, /*skipScorePrompt*/ true);
  } finally {
    if (!opts.rl) rl.close();
  }
}

async function scoreAndMaybeReport(
  findingsPath: string,
  tty: boolean,
  rl: readline.Interface,
  open: (path: string) => void,
  skipScorePrompt = false,
): Promise<void> {
  if (!skipScorePrompt) {
    if (!(await confirm(rl, `Score the findings now? ${hintYn()}`, true))) {
      out(tty, `\nSkipped score. Run ${colorCmd("complyloop score", tty)} when ready.`);
      return;
    }
  }
  const { assessment, pack } = await runScore({
    findingsPath,
    assessedAt: new Date().toISOString(),
  });
  out(tty, "");
  out(tty, renderScorecard(assessment, pack, { plain: !tty }));
  out(tty, "");

  // Phase 3: report
  if (!(await confirm(rl, `Generate the full HTML report now? ${hintYn()}`, true))) {
    out(tty, `\nSkipped report. Run ${colorCmd("complyloop report", tty)} when ready.`);
    return;
  }
  const { htmlPath, pdfPath } = await runReport({
    findingsPath,
    assessedAt: new Date().toISOString(),
    onProgress: createReportReporter({ tty }),
  });
  out(tty, "");
  out(tty, `${colorGreen(tty, "✓")} report written:`);
  if (htmlPath) out(tty, `  html: ${dim(relativeOrSelf(htmlPath))}`);
  if (pdfPath) out(tty, `  pdf: ${dim(relativeOrSelf(pdfPath))}`);

  // Phase 4: open
  if (htmlPath && (await confirm(rl, `\nOpen the report in your browser? ${hintYn()}`, true))) {
    open(htmlPath);
    out(tty, `${colorGreen(tty, "✓")} opened ${relativeOrSelf(htmlPath)}`);
  }
  out(tty, `\nDone. Full report: founder-run pipeline (the paid deliverable).`);
}

function defaultFindingsPath(scanPath: string): string {
  return resolve(scanPath, ".complyloop", "findings.json");
}

async function confirm(rl: readline.Interface, prompt: string, def: boolean): Promise<boolean> {
  const answer = (await rl.question(prompt + " ")).trim().toLowerCase();
  if (answer === "") return def;
  return answer === "y" || answer === "yes";
}

function hintYn(): string {
  return dim(`[Y/n] `);
}

function out(tty: boolean, s: string): void {
  // Always print; picocolors strips when not a TTY.
  void tty;
  process.stdout.write(`${s}\n`);
}

function colorCmd(cmd: string, tty: boolean): string {
  return tty ? colorPicocolors.cyan(cmd) : cmd;
}

function colorGreen(tty: boolean, s: string): string {
  return tty ? colorPicocolors.green(s) : s;
}

function relativeOrSelf(p: string): string {
  const cwd = process.cwd();
  if (p.startsWith(cwd + "/") || p === cwd) return "." + p.slice(cwd.length);
  return p;
}

function defaultOpen(path: string): void {
  // macOS: open; Linux: xdg-open; Windows (rare here): start
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", path] : [path];
  spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
}