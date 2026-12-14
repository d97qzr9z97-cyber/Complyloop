import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { existsSync as fsExistsSync, readFileSync, statSync, watch as fsWatch } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { FindingsFile, FrameworkPack, type RiskTier, type Severity } from "@complyloop/shared";
import { runScan } from "./scan.js";
import { runScore, renderMultiTeaser, runScoreMulti } from "./score.js";
import { runPlan } from "./plan.js";
import { runCertify } from "./certify.js";
import { runEvidenceCommand, renderEvidence, modelSendNotice } from "./evidence-command.js";
import { resolveModelProvider, MODEL_ENV } from "@complyloop/inference";
import { runReport } from "./report.js";
import { isArtifactType, runDocs } from "./docs.js";
import { documentsPathFor } from "./artifact-runner.js";
import { printBrandHeader, renderUsage, supportsColor } from "./ui/brand.js";
import { color as colorPicocolors, bold, dim, ai, question, questionBlock, tool } from "./ui/theme.js";
import { createScanReporter, createReportReporter } from "./ui/progress.js";
import { renderScorecard } from "./ui/scorecard.js";
import { findingsSummary } from "./findings-summary.js";
import { createInterface } from "node:readline/promises";
import { runWizard } from "./wizard.js";
import { runAssist, type AssistOptions } from "./assist.js";
import { runModelCommand } from "./model/command.js";
import { detectProjectState, suggestNextStep } from "./project-state.js";
import { COMMAND_LINES } from "./brief/render.js";
import { printCommandHelp } from "./help.js";
import { runScope } from "./scope-command.js";
import { probeModel, humanBytes } from "./model/probe.js";
import { DEFAULT_LOCAL_MODEL, PINNED_MODELS } from "./model/registry.js";
import type { BriefState } from "./brief/render.js";
import { startWatchLoop } from "./watch.js";

/** Version from package.json rather than a hand-maintained constant — the one
 *  in ui/brand.ts had already drifted from the real 0.1.0. `../package.json`
 *  resolves from BOTH `dist/main.js` and `src/main.ts`, since both sit exactly
 *  one level under the package root. */
function cliVersion(): string {
  const url = new URL("../package.json", import.meta.url);
  return (JSON.parse(readFileSync(url, "utf-8")) as { version: string }).version;
}

/** Where the user actually is, so the brief's closing step is the right one.
 *  Cheap by construction — one `existsSync` and one fs probe, no network. */
async function briefState(): Promise<BriefState> {
  const scanned = fsExistsSync(resolve(process.cwd(), ".complyloop", "findings.json"));
  let modelReady = false;
  try {
    modelReady = (await probeModel()).ready;
  } catch {
    modelReady = false; // an unreadable cache must not stop the help text
  }
  return { scanned, modelReady };
}

/** argv entry point. Logic lives in scan.ts/score.ts/report.ts (testable);
 * this file only parses and prints. Run via `pnpm --filter @complyloop/cli complyloop`.
 *
 * Defaults are natural-language friendly: scan writes to `.complyloop/findings.json`
 * inside the scan target, and score/report read from there by default — so the
 * typical flow is `complyloop scan .` → `complyloop score` → `complyloop report`
 * without ever mentioning a JSON file. Pass `--out` (scan) or a positional
 * (score/report) to override.
 *
 * UX (§0 brand + progress + scorecard): picocolors auto-strips under non-TTY
 * / NO_COLOR / CI; `--plain` forces plain even on a TTY. The argv tests assert
 * on stable substrings ("html:", "context stripped", etc.) so they pass either
 * way. Brand + progress gate on TTY explicitly; the colored scorecard keeps the
 * text semantics stable because picocolors strips when piped. */

/** Default findings path inside a scanned repo — convention over configuration.
 *  Lives in `.complyloop/` (gitignore it; it's local scanner output, not source). */
function defaultFindingsPath(scanPath: string): string {
  return resolve(scanPath, ".complyloop", "findings.json");
}

/** Resolve where score/report should read findings from when no path is given.
 *  Prefers the one produced by a prior `scan .` in the cwd, falls back to
 *  `./.complyloop/findings.json` (which may not exist — the caller will error). */
function resolveFindingsArgument(positional: string | undefined): string {
  if (positional) return positional;
  // Look in cwd first (typical: scan . → score), then in scan-target defaults
  // we can't infer — just return the cwd-relative default so the error points
  // the user there.
  return resolve(process.cwd(), ".complyloop", "findings.json");
}

/** Render a command suggestion in cyan when colors are on, plain otherwise. */
function colorCmd(cmd: string): string {
  return supportsColor && !!process.stdout.isTTY ? colorPicocolors.cyan(cmd) : cmd;
}

/** Path relative to cwd if inside cwd, else absolute. Cleaner for user output. */
function relativeOrSelf(p: string): string {
  const cwd = process.cwd();
  if (p.startsWith(cwd + "/") || p === cwd) return "." + p.slice(cwd.length);
  return p;
}

interface UxOptions {
  plain: boolean;
  tty: boolean;
}

function parseUx(values: { plain?: boolean }): UxOptions {
  const plain = values.plain === true;
  return { plain, tty: !plain && supportsColor && !!process.stdout.isTTY };
}

/** `--pack` accepts a shipped framework id or a path. Resolved through the
 * same registry the wizard uses, so `--pack cbuae-ai` is a real instruction
 * and not a docs-only shorthand. */
async function resolvePackArg(ref: string): Promise<string> {
  const { resolvePackReference } = await import("./score.js");
  return resolvePackReference(ref);
}

async function loadPack(packPath?: string): Promise<FrameworkPack> {
  const { DEFAULT_PACK_PATH } = await import("./score.js");
  return FrameworkPack.parse(JSON.parse(await readFile(packPath ?? DEFAULT_PACK_PATH, "utf-8")));
}

async function cmdScan(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      // node:util parseArgs has no `--no-x` negation, so declare it explicitly.
      "no-context": { type: "boolean", default: false },
      label: { type: "string" },
      commit: { type: "string" },
      plain: { type: "boolean", default: false },
    },
  });
  const scanPathRaw = positionals[0];
  if (!scanPathRaw) throw new Error("scan requires a path — use `complyloop scan .`");
  const scanPath = resolve(scanPathRaw);
  // Convention: write findings inside the scanned repo at .complyloop/findings.json
  const outFile = values.out ?? defaultFindingsPath(scanPath);
  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });

  await mkdir(dirname(outFile), { recursive: true });
  const { file, detectionCount, warnings } = await runScan({
    scanPath,
    startedAt: new Date().toISOString(),
    repoLabel: values.label ?? basename(scanPath),
    ...(values.commit !== undefined && { commit: values.commit }),
    includeContext: !values["no-context"],
    outFile,
    onProgress: createScanReporter({ tty: ux.tty }),
  });

  const bySeverity = file.findings.reduce<Record<Severity, number>>(
    (acc, f) => ({ ...acc, [f.severity]: (acc[f.severity] ?? 0) + 1 }),
    {} as Record<Severity, number>,
  );
  console.log(`scanned ${file.scan.file_count} files — ${detectionCount} AI detections, ${file.systems.length} system(s)`);
  console.log(
    `findings: ${file.findings.length} (${(["high", "medium", "low", "info"] as const)
      .map((s) => `${s}:${bySeverity[s] ?? 0}`)
      .join(" ")})`,
  );
  const relOut = relativeOrSelf(outFile);
  console.log(`findings file: ${relOut}${file.scan.context_included ? "" : " (context stripped)"}`);
  for (const warning of warnings) console.log(`warning: ${warning}`);
  console.log("");
  console.log(findingsSummary(file));
  console.log("");
  console.log(`next: ${colorCmd("complyloop score")}`);
}

async function cmdScore(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pack: { type: "string", multiple: true },
      intake: { type: "string" },
      "intake-def": { type: "string" },
      documents: { type: "string" },
      "risk-tier": { type: "string" },
      client: { type: "string" },
      plain: { type: "boolean", default: false },
    },
  });
  const findingsPath = resolveFindingsArgument(positionals[0]);
  if (!fsExistsSync(findingsPath)) {
    throw new Error(
      `no findings file found at ${relativeOrSelf(findingsPath)}.\n` +
        `Run ${colorCmd("complyloop scan .")} first, or pass a path: ${colorCmd("complyloop score <findings.json>")}`,
    );
  }
  // Same file the wizard's questionnaire and `complyloop docs` write, so a
  // declaration and a verdict meet in one place without a flag (§0.3.7).
  const conventionalDocs = documentsPathFor(findingsPath);
  const documentsPath =
    values.documents ?? (fsExistsSync(conventionalDocs) ? conventionalDocs : undefined);
  const riskTier = values["risk-tier"];
  if (riskTier !== undefined && !["high", "limited", "minimal"].includes(riskTier))
    throw new Error(`invalid --risk-tier "${riskTier}"`);
  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });

  const findingsRaw = await readFile(findingsPath, "utf-8");
  const findingsFile = FindingsFile.parse(JSON.parse(findingsRaw));
  console.log(findingsSummary(findingsFile));
  console.log("");

  // Two or more packs is the cross-sell run (§7.3): one scan, one work plan.
  // Output is DATA plus the path to the JSON — the two-gauge terminal panel and
  // the report layout are the reserved visual surface (CLAUDE.md), so they are
  // not rendered here.
  const packPaths =
    values.pack === undefined ? undefined : await Promise.all(values.pack.map(resolvePackArg));
  if (packPaths !== undefined && packPaths.length > 1) {
    const { multi, packs, outPath, warnings } = await runScoreMulti({
      findingsPath,
      packPaths,
      ...(values.intake !== undefined && { intakePath: values.intake }),
      ...(values["intake-def"] !== undefined && { intakeDefPath: values["intake-def"] }),
      ...(documentsPath !== undefined && { documentsPath }),
      ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
      ...(values.client !== undefined && { client: values.client }),
      assessedAt: new Date().toISOString(),
    });
    console.log(renderMultiTeaser(multi, packs));
    for (const warning of warnings) console.log(`warning: ${warning}`);
    console.log(`multi-assessment: ${relativeOrSelf(outPath)}`);
    return;
  }

  const singlePack = packPaths?.[0];
  const { assessment, pack, teaser } = await runScore({
    findingsPath,
    ...(singlePack !== undefined && { packPath: singlePack }),
    ...(values.intake !== undefined && { intakePath: values.intake }),
    ...(values["intake-def"] !== undefined && { intakeDefPath: values["intake-def"] }),
    ...(documentsPath !== undefined && { documentsPath }),
    ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
    ...(values.client !== undefined && { client: values.client }),
    assessedAt: new Date().toISOString(),
  });
  if (ux.tty && !ux.plain) {
    console.log(renderScorecard(assessment, pack));
  } else {
    console.log(teaser);
  }
  console.log(`next: ${colorCmd("complyloop report")}  →  full HTML/PDF report`);
}

async function cmdPlan(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pack: { type: "string" },
      intake: { type: "string" },
      "intake-def": { type: "string" },
      documents: { type: "string" },
      "risk-tier": { type: "string" },
      client: { type: "string" },
      out: { type: "string" },
      limit: { type: "string" },
      top: { type: "string" },
      all: { type: "boolean", default: false },
      plain: { type: "boolean", default: false },
    },
  });
  const findingsPath = resolveFindingsArgument(positionals[0]);
  if (!fsExistsSync(findingsPath)) {
    throw new Error(
      `no findings file found at ${relativeOrSelf(findingsPath)}.\n` +
        `Run ${colorCmd("complyloop scan .")} first, or pass a path: ${colorCmd("complyloop plan <findings.json>")}`,
    );
  }
  const riskTier = values["risk-tier"];
  if (riskTier !== undefined && !["high", "limited", "minimal"].includes(riskTier))
    throw new Error(`invalid --risk-tier "${riskTier}"`);
  const positive = (raw: string | undefined, name: string): number | undefined => {
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) throw new Error(`invalid --${name} "${raw}"`);
    return n;
  };
  const limit = values.all ? "all" : positive(values.limit, "limit");
  const top = positive(values.top, "top");
  const documentsPath =
    values.documents ??
    (fsExistsSync(documentsPathFor(findingsPath)) ? documentsPathFor(findingsPath) : undefined);

  const packPath = values.pack === undefined ? undefined : await resolvePackArg(values.pack);
  const { outPath, jsonPath, assessment, findings } = await runPlan({
    findingsPath,
    ...(packPath !== undefined && { packPath }),
    ...(values.intake !== undefined && { intakePath: values.intake }),
    ...(values["intake-def"] !== undefined && { intakeDefPath: values["intake-def"] }),
    ...(documentsPath !== undefined && { documentsPath }),
    ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
    ...(values.client !== undefined && { client: values.client }),
    ...(values.out !== undefined && { outPath: values.out }),
    ...(limit !== undefined && { limit }),
    ...(top !== undefined && { top }),
    assessedAt: new Date().toISOString(),
  });

  const endpoints = findings.discovered?.endpoints?.length ?? 0;
  console.log(
    `action plan: ${relativeOrSelf(outPath)} — ${assessment.gap_plan.length} open gap(s), ${findings.findings.length} code issue(s), ${endpoints} endpoint(s)`,
  );
  console.log(`machine-readable: ${relativeOrSelf(jsonPath)}`);
  console.log(`next: ${colorCmd("complyloop report")}  →  full HTML/PDF report`);
}

/** `complyloop certify` — the external path, not a score. It reads a findings
 * file when one exists to size the system, then prints the authority-by-
 * authority roadmap. Never errors on a missing scan: the roadmap is useful
 * before the first command. */
async function cmdCertify(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      client: { type: "string" },
      plain: { type: "boolean", default: false },
    },
  });
  const findingsPath = positionals[0] ?? resolve(process.cwd(), ".complyloop", "findings.json");
  if (!values.json) {
    const ux = parseUx(values);
    if (ux.tty) printBrandHeader({ tty: ux.tty });
  }
  const { report, text } = await runCertify({
    findingsPath,
    ...(values.client !== undefined && { client: values.client }),
  });
  console.log(values.json ? JSON.stringify(report, null, 2) : text);
}

async function cmdEvidence(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pack: { type: "string" },
      client: { type: "string" },
      out: { type: "string" },
      control: { type: "string", multiple: true },
      revise: { type: "boolean", default: false },
      "allow-model": { type: "boolean", default: false },
      plain: { type: "boolean", default: false },
    },
  });
  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });

  // Optional positional findings path; the conventional file is used when it
  // exists so `complyloop evidence` after a scan carries the real facts.
  const conventional = resolve(process.cwd(), ".complyloop", "findings.json");
  const findingsPath =
    positionals[0] !== undefined ? resolve(positionals[0]) : fsExistsSync(conventional) ? conventional : undefined;
  if (findingsPath !== undefined && !fsExistsSync(findingsPath))
    throw new Error(`findings file does not exist: ${relativeOrSelf(findingsPath)}`);

  const packPath = values.pack === undefined ? undefined : await resolvePackArg(values.pack);
  const outDir = resolve(values.out ?? resolve(process.cwd(), ".complyloop", "evidence"));

  // The model path is opt-in twice: the flag that asks for it, and the flag
  // that acknowledges what leaves the machine. Neither has a default.
  let revise: { client: (p: string) => Promise<string>; info: { transport: string; target: string; model?: string } } | undefined;
  if (values.revise) {
    if (!values["allow-model"])
      throw new Error(
        "--revise sends the drafts to a model. Re-run with --allow-model once you accept that, " +
          `and configure a transport with ${MODEL_ENV.command} or ${MODEL_ENV.key}/${MODEL_ENV.name}.`,
      );
    const provider = resolveModelProvider();
    if (provider.client === undefined) throw new Error(provider.reason);
    revise = { client: provider.client, info: provider.info };
    console.log(modelSendNotice());
  }

  const result = await runEvidenceCommand({
    ...(packPath !== undefined && { packPath }),
    ...(values.client !== undefined && { client: values.client }),
    ...(findingsPath !== undefined && { findingsPath }),
    ...(values.control !== undefined && { controlIds: values.control }),
    ...(revise !== undefined && { revise }),
    outDir,
    generatedAt: new Date().toISOString(),
    toolVersion: cliVersion(),
  });
  console.log(renderEvidence(result));
  console.log(`next: ${colorCmd("complyloop docs " + relativeOrSelf(outDir))}  →  read the drafts back against their rubric`);
}

async function cmdReport(argv: string[]): Promise<void> {  // node:util parseArgs has no `--no-x` negation, so flags are explicit.
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pack: { type: "string" },
      intake: { type: "string" },
      "intake-def": { type: "string" },
      documents: { type: "string" },
      "risk-tier": { type: "string" },
      client: { type: "string" },
      out: { type: "string" },
      format: { type: "string" },
      locale: { type: "string" },
      plain: { type: "boolean", default: false },
    },
  });
  const findingsPath = resolveFindingsArgument(positionals[0]);
  if (!fsExistsSync(findingsPath)) {
    throw new Error(
      `no findings file found at ${relativeOrSelf(findingsPath)}.\n` +
        `Run ${colorCmd("complyloop scan .")} first, or pass a path: ${colorCmd("complyloop report <findings.json>")}`,
    );
  }
  // Same file the wizard's questionnaire and `complyloop docs` write, so a
  // declaration and a verdict meet in one place without a flag (§0.3.7).
  const conventionalDocs = documentsPathFor(findingsPath);
  const documentsPath =
    values.documents ?? (fsExistsSync(conventionalDocs) ? conventionalDocs : undefined);
  const riskTier = values["risk-tier"];
  if (riskTier !== undefined && !["high", "limited", "minimal"].includes(riskTier))
    throw new Error(`invalid --risk-tier "${riskTier}"`);
  const format = values.format;
  if (format !== undefined && !["html", "pdf", "both"].includes(format))
    throw new Error(`invalid --format "${format}"`);
  const locale = values.locale;
  if (locale !== undefined && !["en", "ar"].includes(locale))
    throw new Error(`invalid --locale "${locale}"`);
  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });

  const findingsRaw = await readFile(findingsPath, "utf-8");
  const findingsFile = FindingsFile.parse(JSON.parse(findingsRaw));
  console.log(findingsSummary(findingsFile));
  console.log("");

  const packPath = values.pack === undefined ? undefined : await resolvePackArg(values.pack);
  const { assessment, packStatus, htmlPath, pdfPath } = await runReport({
    findingsPath,
    ...(packPath !== undefined && { packPath }),
    ...(values.intake !== undefined && { intakePath: values.intake }),
    ...(values["intake-def"] !== undefined && { intakeDefPath: values["intake-def"] }),
    ...(documentsPath !== undefined && { documentsPath }),
    ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
    ...(values.client !== undefined && { client: values.client }),
    ...(values.out !== undefined && { outPath: values.out }),
    ...(format !== undefined && { format: format as "html" | "pdf" | "both" }),
    ...(locale !== undefined && { locale: locale as "en" | "ar" }),
    assessedAt: new Date().toISOString(),
    onProgress: createReportReporter({ tty: ux.tty }),
  });
  const draftTag = packStatus !== "reviewed" ? " — methodology DRAFT (report watermark applies)" : "";
  console.log(`report ${assessment.pack}${draftTag}`);
  console.log(`score ${assessment.score}/100 ${assessment.zone.toUpperCase()} · ${assessment.gap_plan.length} gaps`);
  if (htmlPath) console.log(`html: ${relativeOrSelf(htmlPath)}`);
  if (pdfPath) console.log(`pdf: ${relativeOrSelf(pdfPath)}`);
}

async function cmdAssist(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "local-model": { type: "string" },
      autonomous: { type: "boolean", default: false },
      resume: { type: "boolean", default: false },
      watch: { type: "boolean", default: false },
      pack: { type: "string" },
      "risk-tier": { type: "string" },
      client: { type: "string" },
      plain: { type: "boolean", default: false },
      large: { type: "boolean", default: false },
    },
  });
  const scanPath = resolve(positionals[0] ?? ".");
  if (!fsExistsSync(scanPath) || !statSync(scanPath).isDirectory())
    throw new Error(`scan path does not exist or is not a directory: ${scanPath}`);
  const riskTier = values["risk-tier"];
  if (riskTier !== undefined && !["high", "limited", "minimal"].includes(riskTier))
    throw new Error(`invalid --risk-tier "${riskTier}"`);
  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });
  const packPath = values.pack === undefined ? undefined : await resolvePackArg(values.pack);

  // `--watch` is a continuous loop: re-scan and re-enter the agent on repo
  // changes. It must be autonomous (no interactive prompts), so it requires a
  // local model and forces autonomous mode.
  if (values.watch) {
    if (!values["local-model"])
      throw new Error("--watch requires --local-model (it re-runs the agent on changes)");
    const runOnce = async (resume: boolean) =>
      runAssist(
        buildAssistOptions({
          scanPath,
          localModel: values["local-model"]!,
          autonomous: true,
          resume,
          tty: false,
          large: values.large === true,
          ...(packPath !== undefined && { packPath }),
          ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
          ...(values.client !== undefined && { client: values.client }),
        }),
      );
    const loop = await startWatchLoop(scanPath, {
      watch: fsWatch,
      setTimeout,
      clearTimeout,
      runOnce,
    });
    console.log("(Watching for changes — press Ctrl-C to stop.)");
    const stop = () => {
      loop.stop();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }

  const rl =
    process.stdout.isTTY && !ux.plain
      ? createInterface({ input: process.stdin, output: process.stdout })
      : undefined;
  try {
    await runAssist(
      buildAssistOptions({
        scanPath,
        ...(values["local-model"] !== undefined && { localModel: values["local-model"] }),
        // The agent always runs autonomously between explicit user questions.
        // Keep the flag for backwards-compatible command lines, but do not make
        // users opt into the core behavior.
        autonomous: true,
        resume: values.resume === true,
        tty: ux.tty,
        large: values.large === true,
        ...(packPath !== undefined && { packPath }),
        ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
        ...(values.client !== undefined && { client: values.client }),
        ...(rl !== undefined && { rl }),
      }),
    );
  } finally {
    if (rl) rl.close();
  }
}

async function cmdScope(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { plain: { type: "boolean", default: false } },
  });
  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });

  const findingsPath = resolveFindingsArgument(positionals[0]);
  if (!fsExistsSync(findingsPath)) {
    throw new Error(
      `no findings file found at ${relativeOrSelf(findingsPath)}. ` +
        `Run ${colorCmd("complyloop scan .")} first, or pass a path: ` +
        `${colorCmd("complyloop scope <findings.json>")}`,
    );
  }
  const { text } = await runScope({ findingsPath });
  console.log(text);
}

async function cmdDocs(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      client: { type: "string" },
      type: { type: "string" },
      "local-model": { type: "string" },
      plain: { type: "boolean", default: false },
    },
  });
  if (positionals.length === 0)
    throw new Error(
      `${colorCmd("complyloop docs")} needs at least one document.\n` +
        `Example: ${colorCmd("complyloop docs docs/ai-governance-policy.md")}`,
    );
  if (values.type !== undefined && !isArtifactType(values.type))
    throw new Error(`invalid --type "${values.type}"`);

  const ux = parseUx(values);
  if (ux.tty) printBrandHeader({ tty: ux.tty });

  const documentsPath =
    values.out ?? documentsPathFor(resolve(process.cwd(), ".complyloop", "findings.json"));
  const { summary, analyses, skipped, wrote } = await runDocs({
    paths: positionals.map((p) => resolve(p)),
    documentsPath,
    client: values.client ?? basename(process.cwd()),
    analyzedAt: new Date().toISOString(),
    ...(values.type !== undefined && isArtifactType(values.type) && { artifactType: values.type }),
    ...(values["local-model"] !== undefined && { localModel: values["local-model"] }),
  });
  console.log(summary);
  console.log("");
  if (!wrote) {
    console.log("nothing was read, so no documents file was written.");
    return;
  }
  console.log(`documents: ${relativeOrSelf(documentsPath)} (${analyses.length} read, ${skipped.length} skipped)`);
  console.log(`next: ${colorCmd(`complyloop score --documents ${relativeOrSelf(documentsPath)}`)}`);
}

/** The no-command entry point: a friendly, state-aware home screen that greets
 *  the user, shows where they are, suggests the next step, and lists commands.
 *  It is the "guide" the agent should always provide — not a fixed flow. */
async function runHome(scanPath: string): Promise<void> {
  if (process.stdout.isTTY) printBrandHeader({ tty: true, version: cliVersion() });
  const state = detectProjectState(scanPath);
  const rel = relativeOrSelf(scanPath);

  console.log("");
  console.log(
    `${bold("Welcome to ComplyLoop.")} Your AI-governance readiness assistant for Saudi ` +
      `Arabia — everything runs locally on your machine, no account or network needed.`,
  );
  console.log("");
  console.log(bold("Where you are right now:"));
  if (state.scanned) {
    console.log(`  • Scan: ${state.findingCount} finding(s) analyzed in ${rel}`);
    console.log(`  • Documents confirmed held: ${state.documentCount}`);
    console.log(`  • Draft documents: ${state.draftCount}`);
    console.log(`  • Readiness report: ${state.hasReport ? "generated" : "not yet"}`);
  } else {
    console.log(`  • No scan yet — nothing has been analyzed in ${rel}.`);
  }
  console.log("");
  console.log(`${bold("Suggested next step:")} ${colorCmd(suggestNextStep(state))}`);
  console.log("");
  console.log(bold("Commands:"));
  for (const group of COMMAND_LINES) {
    console.log(`  ${bold(group.group)}`);
    for (const c of group.commands) {
      console.log(`    ${colorCmd(`${c.name}${c.args ? " " + c.args : ""}`)}  ${dim(c.summary)}`);
    }
  }
  console.log("");
  console.log(
    `Or just run the agent and let it guide you:  ${colorCmd("complyloop assist . --local-model <alias>")}`,
  );
  console.log(`Don't have a model yet?  ${colorCmd("complyloop model install")}  (one-time download, fully offline)`);
}

/** Shared option builder so `complyloop assist` and the guided onboarding flow
 *  construct the identical AssistOptions shape (no duplicated field lists). */
type RL = ReturnType<typeof createInterface>;

function buildAssistOptions(o: {
  scanPath: string;
  localModel?: string;
  autonomous?: boolean;
  resume?: boolean;
  tty: boolean;
  large?: boolean;
  rl?: RL;
  packPath?: string;
  riskTier?: RiskTier;
  client?: string;
}): AssistOptions {
  return {
    scanPath: o.scanPath,
    assessedAt: new Date().toISOString(),
    client: o.client ?? basename(o.scanPath),
    ...(o.packPath !== undefined && { packPath: o.packPath }),
    ...(o.riskTier !== undefined && { riskTier: o.riskTier }),
    ...(o.localModel !== undefined && { localModel: o.localModel }),
    autonomous: o.autonomous ?? false,
    resume: o.resume ?? false,
    large: o.large ?? false,
    tty: o.tty,
    ...(o.rl !== undefined && { rl: o.rl }),
    out: (s) => console.log(s),
  };
}

/** Make sure the baked-in model is present, downloading it silently in the
 *  background if not. The user never names or chooses a model — it is an
 *  implementation detail. */
async function ensureModel(): Promise<void> {
  let ready = false;
  try {
    ready = (await probeModel()).ready;
  } catch {
    ready = false;
  }
  if (ready) return;
  const size = humanBytes(PINNED_MODELS[DEFAULT_LOCAL_MODEL]!.size);
  console.log(
    tool(`Downloading the AI model now (one-time, ${size}; afterwards it runs fully offline)…`),
  );
  await runModelCommand({ argv: ["install", "--yes"] });
  console.log(tool("⬇️  Download complete — the model is ready."));
}

/** `complyloop` with no arguments: the primary, zero-knowledge entry point.
 *  Explains the two modes (dry vs AI agent), asks only yes/no, downloads the
 *  model automatically if needed, and then drives the chosen mode end to end.
 *  Non-interactive (piped) invocations fall back to the static guide screen. */
async function runOnboarding(scanPath: string): Promise<void> {
  if (!process.stdout.isTTY) {
    await runHome(scanPath);
    return;
  }
  const large = rest.includes("--large");
  if (!fsExistsSync(scanPath) || !statSync(scanPath).isDirectory())
    throw new Error(`source-code folder does not exist or is not a directory: ${scanPath}`);
  printBrandHeader({ tty: true, version: cliVersion() });
  console.log("");
  console.log(`Project folder selected: ${dim(scanPath)}`);
  console.log("");
  console.log(
    `${bold("Welcome to ComplyLoop.")} Your AI-governance readiness assistant for Saudi ` +
      `Arabia — everything runs on your machine, no account or network needed.`,
  );
  console.log("");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const selectedPath = await confirmOnboardingProject(rl, scanPath);
    if (!selectedPath) return;
    const mode = await chooseOnboardingMode(rl);
    if (mode === "dry") {
      console.log("");
      console.log(tool("Starting the dry run — scanning your repository…\n"));
      await runAssist(buildAssistOptions({ scanPath: selectedPath, tty: true, large }));
      return;
    }
    console.log("");
    await ensureModel();
    console.log(bold("Starting the AI-assisted scan now. The agent will lead from here.\n"));
    await runAssist(buildAssistOptions({ scanPath: selectedPath, localModel: DEFAULT_LOCAL_MODEL, autonomous: true, tty: true, large, rl }));
  } finally {
    rl.close();
  }
}

async function confirmOnboardingProject(rl: RL, scanPath: string): Promise<string | undefined> {
  console.log(questionBlock(`I am ready to review this project folder:\n${scanPath}`));
  const answer = (await rl.question(question("  [1] Yes, this is the right project\n  [2] No, choose a different folder\n  CHOOSE > "))).trim();
  if (answer === "2") {
    console.log("\nPlease enter the project folder path, or press Enter to cancel.");
    const replacement = (await rl.question(question("  PROJECT FOLDER > "))).trim();
    if (!replacement) return undefined;
    const next = resolve(replacement);
    if (!fsExistsSync(next) || !statSync(next).isDirectory()) {
      throw new Error(`That project folder could not be opened: ${next}`);
    }
    return next;
  }
  return scanPath;
}

async function chooseOnboardingMode(rl: RL): Promise<"dry" | "ai"> {
  console.log(bold("Choose a scan mode:"));
  console.log(`  ${bold("[1] Guided assessment (recommended)")}  — the assistant explains what it finds and asks simple questions`);
  console.log(`  ${bold("[2] Quick assessment")}  — scan and report without the guided conversation`);
  const answer = (await rl.question(question("Choose [1/2]  MODE (default: 1) > "))).trim();
  return answer === "2" ? "dry" : "ai";
}

/** True when a lone positional resolves to an existing directory — the
 *  bare-path invocation a new user is likely to try first. */
function isDirectoryPath(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

const [command, ...rest] = process.argv.slice(2);
try {
  // Per-command `--help`/`-h` is handled before dispatch. `printCommandHelp`
  // returns false for commands without a page, so an unknown command still
  // falls through to the top-level error path.
  const helpRequested = rest.some((arg) => arg === "--help" || arg === "-h");
  if (helpRequested && command !== undefined && printCommandHelp(command)) {
    // Help printed; exit 0 naturally.
  } else if (command === "scan") await cmdScan(rest);
  else if (command === "score") await cmdScore(rest);
  else if (command === "plan") await cmdPlan(rest);
  else if (command === "certify") await cmdCertify(rest);
  else if (command === "evidence") await cmdEvidence(rest);
  else if (command === "report") await cmdReport(rest);
  else if (command === "docs") await cmdDocs(rest);
  else if (command === "scope") await cmdScope(rest);
  else if (command === "assist") await cmdAssist(rest);
  else if (command === "model") {
    const modelCommand = rest[0];
    if (modelCommand === undefined) printCommandHelp("model");
    else if (modelCommand === "status" || modelCommand === "install" || modelCommand === "remove")
      await runModelCommand({ argv: rest });
    else throw new Error(`unknown model command: ${modelCommand}`);
  } else if (command === "--version" || command === "-v") console.log(cliVersion());
  else if (command === "--help" || command === "-h" || command === "help") {
    console.log(renderUsage({ state: await briefState(), version: cliVersion() }));
  } else if (command === undefined) {
    // No command: the primary, zero-knowledge entry point. Explains the two modes,
    // asks only yes/no, auto-downloads the model if needed, and drives the chosen
    // mode. Non-interactive invocations fall back to the static guide screen.
    await runOnboarding(resolve(rest[0] ?? "."));
  } else if (command !== undefined && isDirectoryPath(command) && rest.length === 0) {
    // A bare path is how new users type it first (`complyloop ~/myproject`).
    // Route it into the same zero-knowledge onboarding as no args. A lone
    // positional that is NOT an existing directory falls through to the
    // unknown-command branch below, so typos still fail loudly.
    await runOnboarding(resolve(command));
  } else if (command === "--wizard" || command === "wizard") {
    // The wizard is the primary guided flow, gated on an interactive terminal
    // ONLY — not on colour. `NO_COLOR=1 complyloop` used to fall through to help,
    // which meant respecting someone's colour preference silently took away the
    // feature they came for. `--wizard` forces it.
    if (process.stdout.isTTY) await runWizard();
    else console.log(renderUsage({ version: cliVersion() }));
  } else {
    // Exit non-zero. Printing help and exiting 0 tells a script that a
    // misspelled command succeeded.
    if (rest.length === 0 && !command.startsWith("-")) {
      console.error(`unknown command: ${command}\n`);
      console.error(
        `If you meant ${command} as a project folder, cd into it first, or run: complyloop assist ${command}`,
      );
    } else {
      console.error(`unknown command: ${command}\n`);
    }
    console.error(renderUsage({ version: cliVersion() }));
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
