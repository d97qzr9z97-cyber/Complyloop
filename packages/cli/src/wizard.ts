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
import { existsSync, mkdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { FindingsFile, FrameworkPack } from "@complyloop/shared";
import {
  IntakeDefinition,
  artifactProgress,
  artifactQuestions,
  intakeProgress,
} from "@complyloop/intake";
import { proposeScope, renderScope } from "./scope.js";
import { detectorFindings } from "./evidence.js";
import { answersPathFor, loadAnswersIfPresent, runInteractiveIntake } from "./intake-runner.js";
import {
  documentsPathFor,
  loadDocumentsIfPresent,
  runInteractiveArtifacts,
} from "./artifact-runner.js";
import { runScan } from "./scan.js";
import type { Engine } from "./engine.js";
import { KNOWN_FRAMEWORKS, runScore, type FrameworkChoice } from "./score.js";
import { runReport } from "./report.js";
import { createScanReporter, createReportReporter } from "./ui/progress.js";
import { renderScorecard } from "./ui/scorecard.js";
import { dim, bold, question, questionBlock, supportsColor } from "./ui/theme.js";
import { color as colorPicocolors } from "./ui/theme.js";
import { printBrandHeader } from "./ui/brand.js";
import { findingsSummary } from "./findings-summary.js";
import { runAssist, type AssistOptions } from "./assist.js";
import { DEFAULT_LOCAL_MODEL } from "./model/registry.js";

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
  /** Test seam and explicit mode for callers embedding the wizard. */
  mode?: "dry" | "ai";
  /** Test seam for the local-agent branch. */
  assist?: (options: AssistOptions) => Promise<void>;
}

export async function runWizard(opts: WizardOptions = {}): Promise<void> {
  const tty = !opts.plain && supportsColor && !!process.stdout.isTTY;
  const rl = opts.rl ?? readline.createInterface({ input, output, terminal: tty });
  // The wizard is the "just type `complyloop`" entry point, so it must not assume
  // the user is already standing in the repo they want scored. Ask for the folder
  // (defaulting to cwd) and validate it, rather than silently scanning the wrong
  // directory. A caller that already knows the path passes `scanPath` (tests do).
  const scanPath = resolve(
    opts.scanPath !== undefined ? opts.scanPath : await promptScanPath(rl, tty),
  );
  const findingsPath = resolve(opts.findingsPath ?? defaultFindingsPath(scanPath));
  const open = opts.openFile ?? defaultOpen;

  try {
    if (tty) printBrandHeader({ tty });

    const frameworks = opts.frameworks ?? KNOWN_FRAMEWORKS;

    const mode = opts.mode ?? (tty ? await selectMode(rl, tty) : "dry");
    if (mode === "ai") {
      out(tty, "");
      out(tty, bold("Starting the AI-assisted scan. The local model will inspect the source and you can chat with it."));
      const runAgent = opts.assist ?? runAssist;
      await runAgent({
        scanPath,
        assessedAt: new Date().toISOString(),
        client: basename(scanPath),
        localModel: DEFAULT_LOCAL_MODEL,
        autonomous: true,
        tty,
        rl,
        out: (s) => out(tty, s),
      });
      return;
    }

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
    out(tty, "");
    for (const line of findingsSummary(file).split("\n")) out(tty, line);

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

async function selectMode(rl: readline.Interface, tty: boolean): Promise<"dry" | "ai"> {
  out(tty, "");
  out(tty, bold("Choose how ComplyLoop should scan this codebase:"));
  out(tty, "  [1] Dry scan — deterministic findings and readiness report");
  out(tty, "  [2] AI-assisted scan — local agent, source understanding, questions, and chat");
  const raw = (await rl.question(question(`Choose [1/2] ${dim("(default: 1)")}  MODE > `))).trim();
  return raw === "2" ? "ai" : "dry";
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

/** Ask what evidence the client holds — artifact-first (PLAN §0.5).
 *
 *  Asking one question per control meant 58 questions for SDAIA and 20 for
 *  PDPL, which is where people quit. Clients do not hold 78 separate answers;
 *  they hold a handful of documents, each evidencing a cluster of controls. So
 *  this asks about the documents, and the scan pre-fills what it already found.
 *
 *  A declaration is a claim, not evidence: "yes" resolves the cluster to
 *  `partial` (half weight, flagged unverified) and nothing here can reach
 *  `satisfied` — the free tier cannot read a document and must not pretend to.
 *  Skipping records nothing, leaving the cluster unassessed rather than "no". */
async function offerEvidence(
  findingsPath: string,
  framework: FrameworkChoice,
  tty: boolean,
  rl: readline.Interface,
): Promise<{ documentsPath?: string; intakePath?: string }> {
  const client = basename(dirname(dirname(findingsPath))) || "client";
  const documentsPath = documentsPathFor(findingsPath);
  const pack = FrameworkPack.parse(JSON.parse(await readFile(framework.packPath, "utf-8")));

  // A candidate the scan found is offered back for confirmation, never taken
  // as the answer — the tool has not read it, and a promising filename is not
  // evidence (§9: a discovered candidate is a question, never a satisfied
  // control).
  let discovered: { artifact_type: string; path: string }[] = [];
  try {
    const findings = FindingsFile.parse(JSON.parse(await readFile(findingsPath, "utf-8")));
    discovered = findings.discovered?.documents ?? [];
  } catch {
    discovered = [];
  }

  const questions = artifactQuestions([pack], discovered);
  const existingDocs = await loadDocumentsIfPresent(documentsPath);
  const { answered, total } = artifactProgress(questions, existingDocs);

  out(tty, "");
  const found = questions.filter((q) => q.discovered.length > 0).length;
  if (found > 0)
    out(tty, dim(`  the scan found ${found} likely document${found === 1 ? "" : "s"} in your repo — confirm below`));

  const fresh = answered === 0;
  const complete = answered >= total;

  // THIS STEP DEFAULTS TO YES, and that is a deliberate reversal.
  //
  // It used to be the only opt-IN step in the wizard, on the reasoning that
  // Enter should not drop someone into a questionnaire they were pressing
  // through to see. But it is also the step that takes coverage from ~13% to
  // 100% — a scan alone cannot evidence most of any framework here — so
  // someone pressing Enter through the wizard reached the end and was shown a
  // withheld score and no way to understand why. Defaulting to No optimised
  // for not bothering people, at the cost of the tool never working.
  //
  // The original worry is real, so it is paid for with a preface rather than
  // ignored: the cost is stated, and the escape is stated. Both claims are
  // true — `runInteractiveArtifacts` saves after the loop unconditionally, so
  // quitting at question 4 keeps those 4.
  if (fresh) {
    out(tty, "");
    out(tty, `  ${total} questions, about two minutes. This is where most of your score`);
    out(tty, "  comes from — a code scan alone cannot evidence most of this framework.");
    out(tty, dim("  Press q at any point to stop. Everything answered so far is kept."));
  }

  const prompt = fresh
    ? `Answer them now? ${hintYn()}`
    : complete
      ? `All ${total} answered. Review them? ${dim("[y/N]")} `
      : `${answered} of ${total} answered. Continue where you left off? ${hintYn()}`;

  let usedDocuments = existingDocs !== undefined;
  if (await confirm(rl, prompt, !complete)) {
    const result = await runInteractiveArtifacts({
      questions,
      documentsPath,
      client,
      assessedAt: new Date().toISOString(),
      rl,
      tty,
      skipAnswered: answered > 0 && answered < total,
      out: (s) => out(tty, s),
    });
    usedDocuments = true;

    out(tty, "");
    const done = result.total - result.unanswered.length;
    const stopped = result.stoppedEarly ? "stopped — " : "";
    out(tty, `${colorGreen(tty, "✓")} ${stopped}${done} of ${result.total} answered`);
    out(tty, `  saved to ${dim(relativeOrSelf(result.documentsPath))}`);
    if (result.unanswered.length > 0)
      out(tty, dim(`  ${result.unanswered.length} left unanswered — they score as "not yet assessed", not as "no"`));
  }

  // Business-fact questions no artifact can answer — PDPL's activity-gated
  // articles ("do you process Health Data?"). Only packs that have them ship
  // an intake definition.
  const intakePath = framework.intakeDefPath
    ? await offerActivityQuestions(findingsPath, framework, framework.intakeDefPath, client, tty, rl)
    : undefined;

  return {
    ...(usedDocuments && { documentsPath }),
    ...(intakePath !== undefined && { intakePath }),
  };
}

async function offerActivityQuestions(
  findingsPath: string,
  framework: FrameworkChoice,
  intakeDefPath: string,
  client: string,
  tty: boolean,
  rl: readline.Interface,
): Promise<string | undefined> {
  const answersPath = answersPathFor(findingsPath, framework.id);
  const definition = IntakeDefinition.parse(JSON.parse(await readFile(intakeDefPath, "utf-8")));
  const existing = await loadAnswersIfPresent(answersPath);
  const { answered, total } = intakeProgress(definition, existing);

  out(tty, "");
  const prompt =
    answered === 0
      ? `${total} more questions about what your organization actually does? ${dim("[y/N]")} `
      : `${answered} of ${total} answered. Continue? ${hintYn()}`;
  if (!(await confirm(rl, prompt, answered > 0 && answered < total)))
    return existing ? answersPath : undefined;

  const result = await runInteractiveIntake({
    definitionPath: intakeDefPath,
    answersPath,
    client,
    answeredAt: new Date().toISOString(),
    rl,
    tty,
    skipAnswered: answered > 0 && answered < total,
    out: (s) => out(tty, s),
  });

  out(tty, "");
  const done = Object.keys(result.answers.answers).length;
  out(tty, `${colorGreen(tty, "✓")} ${result.stoppedEarly ? "stopped — " : ""}${done} of ${result.total} answered`);
  out(tty, `  saved to ${dim(relativeOrSelf(result.answersPath))}`);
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
  const evidence = await offerEvidence(findingsPath, framework, tty, rl);

  const { assessment, pack } = await runScore({
    findingsPath,
    packPath: framework.packPath,
    // Carried with the pack so the two can never diverge: answers for one
    // framework must never be resolved against another's intake definition.
    ...(framework.intakeDefPath !== undefined && { intakeDefPath: framework.intakeDefPath }),
    ...(evidence.intakePath !== undefined && { intakePath: evidence.intakePath }),
    ...(evidence.documentsPath !== undefined && { documentsPath: evidence.documentsPath }),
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
    ...(framework.intakeDefPath !== undefined && { intakeDefPath: framework.intakeDefPath }),
    ...(evidence.intakePath !== undefined && { intakePath: evidence.intakePath }),
    ...(evidence.documentsPath !== undefined && { documentsPath: evidence.documentsPath }),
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
  // Closing steps, derived from where this run actually ended up. The previous
  // line here read "Full report: founder-run pipeline (the paid deliverable)"
  // — an internal note about the business model, printed to the client.
  out(tty, "");
  out(tty, "What to do next");
  const declared = evidence.documentsPath !== undefined;
  if (declared) {
    out(tty, `  ·  Your declared documents count half until someone reads them.`);
    out(tty, `     ${dim("complyloop docs <file...>")}  reads one against its rubric.`);
  } else {
    out(tty, `  ·  Answer the evidence questions — that is where the score comes from.`);
    out(tty, `     ${dim("complyloop")}  restarts this walkthrough.`);
  }
  out(tty, `  ·  The report is a draft methodology until a compliance reviewer signs`);
  out(tty, `     the pack — the watermark says so, and it is not removable from here.`);
}

function defaultFindingsPath(scanPath: string): string {
  return resolve(scanPath, ".complyloop", "findings.json");
}

async function confirm(rl: readline.Interface, prompt: string, def: boolean): Promise<boolean> {
  out(true, questionBlock(prompt));
  const answer = (await rl.question(question(`${prompt}  ANSWER > `))).trim().toLowerCase();
  if (answer === "") return def;
  return answer === "y" || answer === "yes";
}

/** Ask which folder to scan, defaulting to cwd. Re-prompts on a missing or
 *  non-directory path so the wizard never silently scans the wrong place. After
 *  three bad tries it falls back to the default rather than looping forever. */
async function promptScanPath(rl: readline.Interface, tty: boolean): Promise<string> {
  const def = resolve(process.cwd());
  out(tty, "");
  out(tty, "I'll scan a codebase for AI usage and score it against SDAIA / PDPL.");
  for (let attempt = 0; attempt < 3; attempt++) {
    out(tty, questionBlock(`Which folder should I scan? ${dim(`[default: ${def}]`)}`));
    const raw = (await rl.question(question(`Which folder should I scan? ${dim(`[default: ${def}]`)}  PATH > `))).trim();
    const candidate = raw === "" ? def : resolve(raw);
    if (!existsSync(candidate)) {
      out(tty, dim(`  no such path: ${candidate}`));
    } else if (!statSync(candidate).isDirectory()) {
      out(tty, dim(`  that is a file, not a folder: ${candidate}`));
    } else {
      return candidate;
    }
  }
  out(tty, dim(`  using ${def}`));
  return def;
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
