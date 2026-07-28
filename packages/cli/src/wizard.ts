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
import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { FindingsFile, FrameworkPack } from "@complyloop/shared";
import { IntakeDefinition, intakeProgress } from "@complyloop/intake";
import { proposeScope, renderScope } from "./scope.js";
import { detectorFindings } from "./evidence.js";
import { answersPathFor, loadAnswersIfPresent, runInteractiveIntake } from "./intake-runner.js";
import { runScan } from "./scan.js";
import type { Engine } from "./engine.js";
import { KNOWN_FRAMEWORKS, runScore, type FrameworkChoice } from "./score.js";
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
  /** Override the framework choices offered (test seam). Defaults to
   *  `KNOWN_FRAMEWORKS` — every pack the CLI ships out of the box. */
  frameworks?: readonly FrameworkChoice[];
}

export async function runWizard(opts: WizardOptions = {}): Promise<void> {
  const tty = !opts.plain && supportsColor && !!process.stdout.isTTY;
  const scanPath = resolve(opts.scanPath ?? process.cwd());
  const findingsPath = resolve(opts.findingsPath ?? defaultFindingsPath(scanPath));
  const rl = opts.rl ?? readline.createInterface({ input, output, terminal: tty });
  const open = opts.openFile ?? defaultOpen;

  try {
    if (tty) printBrandHeader({ tty });

    const frameworks = opts.frameworks ?? KNOWN_FRAMEWORKS;

    const scanName = tty ? bold(basename(scanPath)) : basename(scanPath);
    const existing = existsSync(findingsPath);
    const firstPrompt = existing
      ? `Found an existing scan at ${dim(relativeOrSelf(findingsPath))}.\nRe-scan ${scanName} now? ${hintYn()}`
      : `Scan ${scanName} now? ${hintYn()}`;
    if (!(await confirm(rl, firstPrompt, true))) {
      if (existing) {
        // Skip to score
        await scoreAndMaybeReport(findingsPath, frameworks, tty, rl, open);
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
    await scoreAndMaybeReport(findingsPath, frameworks, tty, rl, open, /*skipScorePrompt*/ true);
  } finally {
    if (!opts.rl) rl.close();
  }
}

/** Show what applies and what evidence exists, confirm any conditional
 *  framework with the client, then ask which one to score now.
 *
 *  Order matters: the scan runs FIRST so this advice is evidence-backed
 *  ("we found Stripe customer records, so PDPL applies") rather than a bare
 *  menu. A conditional framework is proposed as applying and only a human "n"
 *  removes it — a scan can evidence that personal data IS processed and can
 *  never prove it is not (see scope.ts). */
async function adviseScopeAndSelect(
  findingsPath: string,
  frameworks: readonly FrameworkChoice[],
  tty: boolean,
  rl: readline.Interface,
): Promise<FrameworkChoice> {
  const loaded = await Promise.all(
    frameworks.map(async (f) => ({
      choice: f,
      pack: FrameworkPack.parse(JSON.parse(await readFile(f.packPath, "utf-8"))),
    })),
  );
  const findings = FindingsFile.parse(JSON.parse(await readFile(findingsPath, "utf-8")));

  let proposal = proposeScope(
    findings,
    loaded.map(({ choice, pack }) => ({
      id: choice.id,
      label: choice.label,
      pack,
      applies_when: choice.appliesWhen,
    })),
  );

  // Confirm each conditional framework before treating its scope as settled.
  const confirmations = new Map<string, boolean>();
  for (const f of proposal.frameworks) {
    if (!f.needs_confirmation) continue;
    out(tty, "");
    out(tty, f.reason);
    confirmations.set(
      f.id,
      await confirm(rl, `Does ${f.label} apply to you? ${hintYn()}`, true),
    );
  }
  if (confirmations.size > 0) {
    proposal = proposeScope(
      findings,
      loaded.map(({ choice, pack }) => ({
        id: choice.id,
        label: choice.label,
        pack,
        applies_when: choice.appliesWhen,
        ...(confirmations.has(choice.id) && { confirmed: confirmations.get(choice.id)! }),
      })),
    );
  }

  out(tty, "");
  out(tty, renderScope(proposal));

  // Only offer frameworks that actually apply.
  const inScope = frameworks.filter((f) =>
    proposal.frameworks.some((p) => p.id === f.id && p.applies),
  );
  const offered = inScope.length > 0 ? inScope : frameworks;
  out(tty, "");
  return selectFramework(rl, tty, offered);
}

/** Offer the questionnaire, resuming any answers already on file.
 *
 *  Returns the answers path when there is anything to score with — including
 *  a partially-answered file, since partial answers still raise coverage.
 *  Returns undefined only when the client has answered nothing at all, so
 *  `runScore` is not handed an empty file to resolve. */
/** Detector id → did it fire, for adaptive intake. Returns undefined when the
 *  findings or pack cannot be read: with no scan result, nothing is hidden and
 *  the client is asked everything. Never guess a detector clean. */
async function detectorFindingsFor(
  findingsPath: string,
  framework: FrameworkChoice,
): Promise<Record<string, boolean> | undefined> {
  try {
    const findings = FindingsFile.parse(JSON.parse(await readFile(findingsPath, "utf-8")));
    const pack = FrameworkPack.parse(JSON.parse(await readFile(framework.packPath, "utf-8")));
    return detectorFindings(findings, pack);
  } catch {
    return undefined;
  }
}

async function offerIntake(
  findingsPath: string,
  framework: FrameworkChoice,
  tty: boolean,
  rl: readline.Interface,
): Promise<string | undefined> {
  const answersPath = answersPathFor(findingsPath, framework.id);
  const definition = IntakeDefinition.parse(
    JSON.parse(await readFile(framework.intakeDefPath, "utf-8")),
  );
  const existing = await loadAnswersIfPresent(answersPath);
  // Adaptive intake (§0.5): the scan has already settled some of these
  // questions against the client, and those are not put to them again. A
  // question that is not asked stays UNANSWERED — the control is already an
  // evidenced gap from the scan channel, so nothing is silently credited.
  const scanned = await detectorFindingsFor(findingsPath, framework);
  const { answered, total, full } = intakeProgress(definition, existing, scanned);

  out(tty, "");
  // Defaults, deliberately: starting a fresh questionnaire is opt-IN (Enter
  // should not drop someone 58 questions deep just because they were pressing
  // through to see what the tool does), continuing one you already started is
  // opt-OUT, and re-reading a completed one is opt-in again.
  const fresh = answered === 0;
  const complete = answered >= total;
  const trimmed = full - total;
  if (trimmed > 0)
    out(
      tty,
      dim(
        `  ${trimmed} of ${full} question${trimmed === 1 ? "" : "s"} skipped — the scan already found evidence against ${trimmed === 1 ? "it" : "them"}, so ${trimmed === 1 ? "it stays" : "they stay"} an open gap either way.`,
      ),
    );
  const prompt = fresh
    ? `Answer the ${total} questions now? ${dim("— this is where most of the score comes from")} ${dim("[y/N]")} `
    : complete
      ? `All ${total} questions answered. Review them? ${dim("[y/N]")} `
      : `${answered} of ${total} questions answered. Continue where you left off? ${hintYn()}`;

  const wantsIntake = await confirm(rl, prompt, !fresh && !complete);
  if (!wantsIntake) return existing ? answersPath : undefined;

  const result = await runInteractiveIntake({
    definitionPath: framework.intakeDefPath,
    answersPath,
    client: basename(dirname(dirname(findingsPath))) || "client",
    answeredAt: new Date().toISOString(),
    rl,
    tty,
    // Resuming a partial run jumps to what is unanswered; a completed run
    // that the client chose to review walks everything.
    skipAnswered: answered > 0 && answered < total,
    ...(scanned !== undefined && { findings: scanned }),
    out: (s) => out(tty, s),
  });

  out(tty, "");
  if (result.stoppedEarly) {
    out(tty, `${colorGreen(tty, "✓")} stopped — ${Object.keys(result.answers.answers).length} of ${result.total} answered and saved`);
  } else {
    out(tty, `${colorGreen(tty, "✓")} ${Object.keys(result.answers.answers).length} of ${result.total} answered`);
  }
  out(tty, `  saved to ${dim(relativeOrSelf(result.answersPath))}`);
  if (result.unanswered.length > 0) {
    out(tty, dim(`  ${result.unanswered.length} left unanswered — they score as "not yet assessed", not as "no"`));
  }
  return answersPath;
}

/** Ask which shipped framework to score against. Findings are framework-
 *  agnostic (the scan doesn't change), so this runs once, up front, and
 *  applies to both the score and report phases. Enter (empty answer) or any
 *  unrecognized input takes the first entry — SDAIA — so the existing
 *  Enter-through-everything flow is unchanged for anyone who never notices
 *  the prompt. */
async function selectFramework(
  rl: readline.Interface,
  tty: boolean,
  frameworks: readonly FrameworkChoice[],
): Promise<FrameworkChoice> {
  const first = frameworks[0]!;
  if (frameworks.length <= 1) return first;
  const menu = frameworks.map((f, i) => `  [${i + 1}] ${f.label}`).join("\n");
  const raw = (
    await rl.question(`Which framework?\n${menu}\n${dim(`Enter for [1] `)}`)
  ).trim();
  if (raw === "") return first;
  const idx = Number.parseInt(raw, 10);
  const chosen = Number.isInteger(idx) ? frameworks[idx - 1] : undefined;
  if (!chosen) {
    out(tty, dim(`  (unrecognized choice — using ${first.label})`));
    return first;
  }
  return chosen;
}

async function scoreAndMaybeReport(
  findingsPath: string,
  frameworks: readonly FrameworkChoice[],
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

  // Scope before scoring: what applies, what the client already has, what is
  // still missing. Runs off the findings file, so it works the same on a fresh
  // scan and a reused one, and it informs the framework choice that follows.
  const framework = await adviseScopeAndSelect(findingsPath, frameworks, tty, rl);
  // The questionnaire is where most of the score lives: a scan alone reaches
  // ~12% coverage, the intake takes it past 80% (PLAN §0.1). Offer it here,
  // right after the scope summary has told them how many questions are open.
  const intakePath = await offerIntake(findingsPath, framework, tty, rl);

  const { assessment, pack } = await runScore({
    findingsPath,
    packPath: framework.packPath,
    // Carried with the pack so the two can never diverge: answers for one
    // framework must never be resolved against another's intake definition.
    intakeDefPath: framework.intakeDefPath,
    ...(intakePath !== undefined && { intakePath }),
    assessedAt: new Date().toISOString(),
  });
  out(tty, "");
  out(tty, dim(`Scored against ${framework.label}.`));
  out(tty, renderScorecard(assessment, pack, { plain: !tty }));
  out(tty, "");

  // Phase 3: report
  if (!(await confirm(rl, `Generate the full HTML report now? ${hintYn()}`, true))) {
    out(tty, `\nSkipped report. Run ${colorCmd("complyloop report", tty)} when ready.`);
    return;
  }
  const { htmlPath, pdfPath } = await runReport({
    findingsPath,
    packPath: framework.packPath,
    // Carried with the pack so the two can never diverge: answers for one
    // framework must never be resolved against another's intake definition.
    intakeDefPath: framework.intakeDefPath,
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