import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  DocumentsFile,
  FindingsFile,
  FrameworkPack,
  type AssessmentResult,
  type DocumentProvenance,
  type MultiAssessment,
  type RiskTier,
  type Zone,
} from "@complyloop/shared";
import { score, scoreMulti, type EvidenceInput } from "@complyloop/scoring";
import { AnswersFile, IntakeDefinition, PDPL_KSA_INTAKE_DEF_PATH, resolveAnswers } from "@complyloop/intake";
import { PACK_PATH as PDPL_KSA_PACK_PATH } from "@complyloop/framework-pdpl-ksa";
import { PACK_PATH as PDPL_IR_PACK_PATH } from "@complyloop/framework-pdpl-ir";
import { PACK_PATH as NDMO_PACK_PATH } from "@complyloop/framework-ndmo";
import { PACK_PATH as CBUAE_AI_PACK_PATH } from "@complyloop/framework-cbuae-ai";
import { PACK_PATH as EU_AI_ACT_PACK_PATH } from "@complyloop/framework-eu-ai-act";
import { PACK_PATH as SDAIA_PACK_PATH } from "@complyloop/framework-sdaia";
import { PACK_PATH as SDAIA_GENAI_PACK_PATH } from "@complyloop/framework-sdaia-genai";
import { detectorFindings, profileFromFindings } from "./evidence.js";

/** complyloop score — the teaser (§5 1.6): headline score + zone + top 3 gaps
 * in the terminal; the full report is the founder-run pipeline's paywall.
 *
 * Document evidence arrives via `--documents`, carrying both what the client
 * DECLARED (the artifact questionnaire) and what `complyloop docs` JUDGED
 * (`packages/docanalysis`). Provenance is threaded through with the states,
 * because `self_declared_score` must be able to tell a claim from a verdict —
 * see loadDocuments. Without the flag, document controls (incl. gates) resolve
 * open and the teaser is deliberately a floor. */

export const DEFAULT_PACK_PATH = SDAIA_PACK_PATH;
/** No SDAIA default: the SDAIA questionnaire is artifact-first now and has no
 * per-control definition (PLAN §0.5). Only packs with genuine business-fact
 * questions ship one, so `--intake` must be paired with `--intake-def`. */

/** A framework pack the CLI ships out of the box, paired with its intake
 * definition. `--pack`/`--intake-def` still accept any path for power users
 * and third-party packs — this registry only drives the interactive wizard's
 * framework picker (§0), so a shipped pack is reachable without already
 * knowing the flag exists. */
export interface FrameworkChoice {
  id: string;
  label: string;
  packPath: string;
  /** Present only when the pack asks business-fact questions no artifact can
   *  answer (PDPL's activity-gated articles). Absent for a purely
   *  artifact-evidenced pack like SDAIA. */
  intakeDefPath?: string;
  /** How applicability is established. `always` = the framework binds any AI
   * system in scope. `processes_personal_data` = conditional, and the scope
   * advisor proposes it (fail-closed) for a human to confirm — see scope.ts.
   * `uses_generative_ai` = conditional on a generative-AI system; the scope
   * advisor looks for an LLM/agent system or a GenAI SDK finding, and still
   * proposes it (fail-closed) until a human says otherwise. */
  appliesWhen:
    | "always"
    | "processes_personal_data"
    | "uses_generative_ai"
    | "handles_government_data"
    | "operates_in_uae"
    | "operates_in_eu";
}

export const KNOWN_FRAMEWORKS: readonly FrameworkChoice[] = [
  {
    id: "sdaia",
    label: "SDAIA AI Ethics Principles (2025)",
    packPath: DEFAULT_PACK_PATH,
    // Scope, p.9: "shall apply to all AI stakeholders designing, developing,
    // deploying, implementing, using, or being affected by AI systems within KSA".
    appliesWhen: "always",
  },
  {
    id: "sdaia-genai",
    label: "SDAIA Generative AI Guidelines (2025)",
    packPath: SDAIA_GENAI_PACK_PATH,
    // Appendix 2 is written for government entities using GenAI tools; the
    // controls are a useful baseline for any entity deploying GenAI. Conditional
    // on actually using generative AI, and never ruled out by a scan.
    appliesWhen: "uses_generative_ai",
  },
  {
    id: "pdpl-ir",
    label: "PDPL Implementing Regulations (2023)",
    packPath: PDPL_IR_PACK_PATH,
    // The Regulation operationalises the Law for any controller: request
    // clocks, notice content, processor clauses, breach reporting, DPIA, DPO
    // and records. Conditional activities (health, credit, marketing) stay in
    // the Law pack with their explicit N/A options.
    appliesWhen: "processes_personal_data",
  },
  {
    id: "pdpl-ksa",
    label: "PDPL-KSA — Personal Data Protection Law",
    packPath: PDPL_KSA_PACK_PATH,
    intakeDefPath: PDPL_KSA_INTAKE_DEF_PATH,
    // Article 2: triggers on processing personal data in the Kingdom, or of
    // residents from anywhere. Conditional — but never ruled out by a scan.
    appliesWhen: "processes_personal_data",
  },
  {
    id: "ndmo",
    label: "NDMO Data Management and PDP Standards (2021)",
    packPath: NDMO_PACK_PATH,
    // Binds public entities and their business partners handling government
    // data (Standards §3). No scan can evidence it, so it is proposed for human
    // confirmation.
    appliesWhen: "handles_government_data",
  },
  {
    id: "cbuae-ai",
    label: "CBUAE AI Guidelines (UAE, 2021)",
    packPath: CBUAE_AI_PACK_PATH,
    // Binds UAE-licensed financial institutions. A Saudi-first scan gets no
    // prompt unless it carries a UAE signal; `--pack cbuae-ai` selects it
    // explicitly for anyone serving UAE customers.
    appliesWhen: "operates_in_uae",
  },
  {
    id: "eu-ai-act",
    label: "EU AI Act (Regulation 2024/1689)",
    packPath: EU_AI_ACT_PACK_PATH,
    // Binds providers and deployers placing systems on the EU market, wherever
    // they are established. Not proposed for a scan with no EU signal; select
    // explicitly with `--pack eu-ai-act` when selling into the EU.
    appliesWhen: "operates_in_eu",
  },
];

export interface ScoreCommandOptions {
  findingsPath: string;
  packPath?: string;
  intakePath?: string;
  intakeDefPath?: string;
  documentsPath?: string;
  riskTier?: RiskTier;
  client?: string;
  /** ISO datetime, caller-supplied for determinism (§8.6) */
  assessedAt: string;
}

export interface ScoreCommandResult {
  assessment: AssessmentResult;
  /** The loaded pack — surfaced so the CLI renderer can mirror the HTML
   *  report (pillar cards, question codes, badges) without reloading it. */
  pack: FrameworkPack;
  teaser: string;
}

async function loadIntake(
  defPath: string,
  answersPath: string,
): Promise<{ states: Record<string, "open" | "partial" | "satisfied">; warnings: string[] }> {
  const def = IntakeDefinition.parse(JSON.parse(await readFile(defPath, "utf-8")));
  const answers = AnswersFile.parse(JSON.parse(await readFile(answersPath, "utf-8")));
  const { states, problems } = resolveAnswers(def, answers);
  const warnings = problems.map((p) => `intake: ${p}`);
  const out: Record<string, "open" | "partial" | "satisfied"> = {};
  // resolveAnswers returns a full map over every question the DEFINITION
  // declares, defaulting an unanswered question to "open" (fail closed — the
  // score must not benefit from silence). But forwarding that default as-is
  // makes every unanswered question look ANSWERED to score()'s open_reason
  // logic, which infers "assessed" purely from key presence — every intake
  // control would read as a confirmed gap instead of unassessed. Only forward
  // keys the client actually answered; the score is unaffected either way
  // (worstState() defaults an absent key to "open" too), but open_reason
  // becomes honest.
  for (const [k, v] of Object.entries(states)) {
    if (v === "not_applicable") continue;
    if (!(k in answers.answers)) continue;
    out[k] = v;
  }
  return { states: out, warnings };
}

async function loadDocuments(documentsPath: string): Promise<{
  states: Record<string, "open" | "partial" | "satisfied">;
  provenance: Record<string, DocumentProvenance>;
  maxState: Record<string, "open" | "partial" | "satisfied">;
  byControl: Record<string, "open" | "partial" | "satisfied">;
  byControlProvenance: Record<string, DocumentProvenance>;
  byControlMaxState: Record<string, "open" | "partial" | "satisfied">;
  warnings: string[];
  /** sha256 of the file's bytes — see AssessmentInputs.documents_hash. */
  hash: string;
}> {
  const raw = await readFile(documentsPath, "utf-8");
  const file = DocumentsFile.parse(JSON.parse(raw));
  const warnings: string[] = [];
  const out: Record<string, "open" | "partial" | "satisfied"> = {};
  const provenance: Record<string, DocumentProvenance> = {};
  const maxState: Record<string, "open" | "partial" | "satisfied"> = {};
  const byControl: Record<string, "open" | "partial" | "satisfied"> = {};
  const byControlProvenance: Record<string, DocumentProvenance> = {};
  const byControlMaxState: Record<string, "open" | "partial" | "satisfied"> = {};
  for (const [k, entry] of Object.entries(file.documents)) {
    if (entry === undefined || entry.state === "not_applicable") continue;
    out[k] = entry.state;
    // Carried through so self_declared_score can tell a claim from a verdict.
    // Without it every judged partial would be re-inflated into the claimed
    // number and the evidenced/claimed gap would never close.
    provenance[k] = entry.provenance;
    // The judge's ceiling, so scoring can tell a judgement that COULD have said
    // "satisfied" from one that structurally could not (§0.7).
    if (entry.judgement?.max_state && entry.judgement.max_state !== "not_applicable") {
      maxState[k] = entry.judgement.max_state;
    }
    for (const [control, state] of Object.entries(entry.per_control ?? {})) {
      if (state === "not_applicable") continue;
      const current = byControl[control];
      if (current === undefined || ["open", "partial", "satisfied"].indexOf(state) < ["open", "partial", "satisfied"].indexOf(current))
        byControl[control] = state;
      const currentProvenance = byControlProvenance[control];
      if (
        currentProvenance === undefined ||
        { declared: 0, analyzed: 1, human: 2 }[entry.provenance] >
          { declared: 0, analyzed: 1, human: 2 }[currentProvenance]
      )
        byControlProvenance[control] = entry.provenance;
      if (entry.judgement?.max_state && entry.judgement.max_state !== "not_applicable")
        byControlMaxState[control] = entry.judgement.max_state;
    }
  }
  const hash = `sha256:${createHash("sha256").update(raw).digest("hex")}`;
  return { states: out, provenance, maxState, byControl, byControlProvenance, byControlMaxState, warnings, hash };
}

interface LoadedDocuments {
  states: Record<string, "open" | "partial" | "satisfied">;
  provenance: Record<string, DocumentProvenance>;
  maxState: Record<string, "open" | "partial" | "satisfied">;
  byControl: Record<string, "open" | "partial" | "satisfied">;
  byControlProvenance: Record<string, DocumentProvenance>;
  byControlMaxState: Record<string, "open" | "partial" | "satisfied">;
}

/** Everything a score run needs that is NOT pack-specific. Extracted so a
 *  multi-framework run loads it ONCE: a pack can only read the channels its own
 *  controls declare, so the same intake answers and document verdicts are
 *  correct for every pack in the run. The one pack-specific piece is
 *  `detector_findings`, built per pack in `evidenceFor` because the detector
 *  registry is the pack's. */
interface SharedEvidence {
  findings: FindingsFile;
  findingsHash: string;
  intake: Record<string, "open" | "partial" | "satisfied">;
  documents: LoadedDocuments;
  /** Absent when no documents file was supplied. */
  documentsHash?: string;
  warnings: string[];
}

function emptyDocuments(): LoadedDocuments {
  return {
    states: {},
    provenance: {},
    maxState: {},
    byControl: {},
    byControlProvenance: {},
    byControlMaxState: {},
  };
}

async function loadSharedEvidence(opts: ScoreCommandOptions): Promise<SharedEvidence> {
  const findingsRaw = await readFile(opts.findingsPath, "utf-8");
  const findings = FindingsFile.parse(JSON.parse(findingsRaw));
  const warnings: string[] = [];

  let intake: Record<string, "open" | "partial" | "satisfied"> = {};
  if (opts.intakePath) {
    if (!opts.intakeDefPath)
      throw new Error(
        "--intake needs --intake-def: answers are meaningless without the definition that gives each question its states",
      );
    const loaded = await loadIntake(opts.intakeDefPath, opts.intakePath);
    intake = loaded.states;
    warnings.push(...loaded.warnings);
  }

  let documents = emptyDocuments();
  let documentsHash: string | undefined;
  if (opts.documentsPath) {
    const loaded = await loadDocuments(opts.documentsPath);
    documentsHash = loaded.hash;
    documents = {
      states: loaded.states,
      provenance: loaded.provenance,
      maxState: loaded.maxState,
      byControl: loaded.byControl,
      byControlProvenance: loaded.byControlProvenance,
      byControlMaxState: loaded.byControlMaxState,
    };
    warnings.push(...loaded.warnings);
  }

  return {
    findings,
    findingsHash: `sha256:${createHash("sha256").update(findingsRaw).digest("hex")}`,
    intake,
    documents,
    ...(documentsHash !== undefined && { documentsHash }),
    warnings,
  };
}

function evidenceFor(shared: SharedEvidence, pack: FrameworkPack): EvidenceInput {
  const d = shared.documents;
  return {
    detector_findings: detectorFindings(shared.findings, pack),
    intake: shared.intake,
    documents: d.states,
    document_provenance: d.provenance,
    document_max_state: d.maxState,
    documents_by_control: d.byControl,
    documents_by_control_provenance: d.byControlProvenance,
    documents_by_control_max_state: d.byControlMaxState,
  };
}

function packInputs(opts: ScoreCommandOptions, shared: SharedEvidence) {
  return {
    findings_file: shared.findingsHash,
    ...(opts.intakePath !== undefined && { intake_id: opts.intakePath }),
    ...(opts.documentsPath !== undefined && {
      documents: [opts.documentsPath],
      ...(shared.documentsHash !== undefined && { documents_hash: shared.documentsHash }),
    }),
  };
}

export async function loadPack(path: string): Promise<FrameworkPack> {
  return FrameworkPack.parse(JSON.parse(await readFile(path, "utf-8")));
}

export async function runScore(opts: ScoreCommandOptions): Promise<ScoreCommandResult> {
  const shared = await loadSharedEvidence(opts);
  const pack = await loadPack(opts.packPath ?? DEFAULT_PACK_PATH);

  const assessment = score({
    client: opts.client ?? shared.findings.scan.repo_label,
    assessed_at: opts.assessedAt,
    pack,
    profile: profileFromFindings(shared.findings, opts.riskTier),
    evidence: evidenceFor(shared, pack),
    inputs: packInputs(opts, shared),
  });

  return { assessment, pack, teaser: renderTeaser(assessment, pack.status, shared.warnings) };
}

// ---------------------------------------------------------------------------
// Multi-framework run — PLAN.md §7.3
// ---------------------------------------------------------------------------

export interface MultiScoreCommandOptions extends ScoreCommandOptions {
  /** One path per framework. Two or more is the cross-sell run (`--pack a
   *  --pack b`); one is accepted so the caller does not need a second code
   *  path, but it is just `runScore` regrouped by work unit. */
  packPaths: string[];
  /** Where the multi-assessment JSON lands. Defaults beside the findings file,
   *  the same convention `report` uses. */
  outPath?: string;
}

export interface MultiScoreCommandResult {
  multi: MultiAssessment;
  packs: FrameworkPack[];
  outPath: string;
  warnings: string[];
}

export function defaultMultiOutPath(findingsPath: string): string {
  return join(dirname(findingsPath), "multi-assessment.json");
}

/** Score every requested framework from ONE evidence set and write the combined
 *  assessment. The per-framework results inside it are the ordinary `score()`
 *  output, so nothing about a single framework's number changes because it was
 *  run beside another one — that is asserted in `packages/scoring`. */
export async function runScoreMulti(
  opts: MultiScoreCommandOptions,
): Promise<MultiScoreCommandResult> {
  const shared = await loadSharedEvidence(opts);
  const packs: FrameworkPack[] = [];
  for (const path of opts.packPaths) packs.push(await loadPack(path));

  // Same framework twice is a user error, not a comparison: the two entries
  // would carry the same `framework@version` id, and `MultiAssessment` cannot
  // tell them apart — so say why here rather than throwing a schema error.
  const ids = packs.map((p) => `${p.framework}@${p.pack_version}`);
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate !== undefined)
    throw new Error(
      `--pack was given the same framework twice (${duplicate}) — pass one path per framework`,
    );

  const multi = scoreMulti({
    client: opts.client ?? shared.findings.scan.repo_label,
    assessed_at: opts.assessedAt,
    profile: profileFromFindings(shared.findings, opts.riskTier),
    frameworks: packs.map((pack) => ({
      pack,
      evidence: evidenceFor(shared, pack),
      inputs: packInputs(opts, shared),
    })),
  });

  const outPath = opts.outPath ?? defaultMultiOutPath(opts.findingsPath);
  // `--out` may point into a directory that does not exist yet; the caller asked
  // for the file, so create it rather than failing after a successful scan.
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(multi, null, 2)}\n`, "utf-8");
  return { multi, packs, outPath, warnings: shared.warnings };
}

const ZONE_LABEL: Record<Zone, string> = {
  red: "not tender-ready",
  yellow: "conditional",
  green: "evidence-ready",
};

/** Fractional points → one decimal, trailing ".0" dropped (see report layout). */
function fmtPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function renderTeaser(a: AssessmentResult, packStatus: string, warnings: string[]): string {
  // Coverage gating applies HERE too, not just in the gauge panel. This is the
  // non-TTY path — pipes, CI logs, `> out.txt` — and it used to print
  // "Score 0/100 — RED · not tender-ready" on a scan-only run whose coverage was
  // 12.6%. That number is exactly what §0 decided to withhold: with nine of
  // seventy-five controls assessed, 0/100 is not a low score, it is an
  // unanswered question, and showing it tells a first-time user their codebase
  // failed when nobody has asked them anything yet.
  const scoreable = a.coverage?.scoreable ?? true;
  const lines: string[] = [
    `${a.pack} readiness${packStatus === "draft" ? " — methodology DRAFT (report watermark applies)" : ""}`,
  ];

  if (scoreable) {
    lines.push(`Score ${a.score}/100 — ${a.zone.toUpperCase()} · ${ZONE_LABEL[a.zone]}`);
  } else {
    const pct = Math.round((a.coverage?.assessed_weight_share ?? 0) * 100);
    lines.push(
      `Not yet scoreable — ${pct}% of controls assessed ` +
        `(${a.coverage?.assessed_controls ?? 0} of ${a.coverage?.applicable_controls ?? 0}).`,
      "A scan alone cannot evidence most of this framework. Tell us which documents",
      "you already hold and the score becomes real.",
    );
  }

  // A cap only binds a number that exists. Claiming one while the score is
  // withheld reads as "you scored 0 because of these gates", which is wrong.
  if (scoreable && a.capped_by_gates.length > 0)
    lines.push(`Capped by open gates: ${a.capped_by_gates.join(", ")}`);
  const top = a.gap_plan.slice(0, 3);
  if (top.length > 0) {
    lines.push(`Top ${top.length} of ${a.gap_plan.length} gaps:`);
    top.forEach(
      (g, i) =>
        lines.push(
          `  ${i + 1}. +${fmtPoints(g.points)} pts — ${g.control} · ${g.remediation_type} · ~${g.effort_days}d`,
        ),
    );
  } else {
    lines.push("No open gaps in this pack.");
  }
  lines.push("Full report: complyloop report");
  for (const w of warnings) lines.push(`warning: ${w}`);
  return lines.join("\n");
}

/** Plain-text multi-framework summary — DATA only.
 *
 *  The two-gauge terminal panel and the report's two-gauge layout are the
 *  reserved visual surface (CLAUDE.md:30-46), so this deliberately prints the
 *  numbers and the work plan and nothing more: one line per framework (score,
 *  zone, gate cap, draft watermark) plus the deduplicated action plan. A
 *  renderer can lay this out; it must not have to recompute it. */
export function renderMultiTeaser(multi: MultiAssessment, packs: FrameworkPack[]): string {
  const statusById = new Map<string, string>(
    packs.map((p): [string, string] => [`${p.framework}@${p.pack_version}`, p.status]),
  );
  const lines = [`multi-framework readiness — ${multi.frameworks.length} frameworks`];

  for (const framework of multi.frameworks) {
    const draft = statusById.get(framework.pack) === "draft" ? " · methodology DRAFT" : "";
    const scoreable = framework.coverage?.scoreable ?? true;
    if (!scoreable) {
      const pct = Math.round((framework.coverage?.assessed_weight_share ?? 0) * 100);
      lines.push(`  ${framework.pack}  not yet scoreable — ${pct}% assessed${draft}`);
      continue;
    }
    // Coverage gating and the cap-binds-only-a-number rule are the same here as
    // in renderTeaser: a withheld score cannot be capped by anything.
    const cap =
      framework.capped_by_gates.length > 0
        ? ` · capped by ${framework.capped_by_gates.join(", ")}`
        : "";
    lines.push(
      `  ${framework.pack}  ${framework.score}/100 ${framework.zone.toUpperCase()}${cap}${draft}`,
    );
  }

  const openControls = multi.frameworks.reduce((s, f) => s + f.gap_plan.length, 0);
  const crossCutting = multi.action_plan.filter((a) => Object.keys(a.points).length > 1).length;
  lines.push(
    `action plan: ${multi.action_plan.length} actions for ${openControls} open controls` +
      (crossCutting > 0 ? ` — ${crossCutting} clear gaps in more than one framework` : ""),
  );
  const next = multi.action_plan.slice(0, 3);
  if (next.length > 0) {
    lines.push(`Top ${next.length} actions:`);
    next.forEach((a, i) => {
      const worth = Object.entries(a.points)
        .map(([pack, points]) => `+${fmtPoints(points)} ${pack}`)
        .join(", ");
      const gate = Object.keys(a.unlocks_cap).length > 0 ? " · unlocks a gate" : "";
      lines.push(`  ${i + 1}. ${a.kind}: ${a.key} — ${worth} · ~${a.effort_days}d${gate}`);
    });
  }
  return lines.join("\n");
}

/** Resolve a `--pack` reference: a shipped framework id (`cbuae-ai`) or a path
 * to any pack JSON. Ids keep the certify/help instructions honest — they name
 * packs without asking the user to know the workspace layout. */
export function resolvePackReference(ref: string): string {
  return KNOWN_FRAMEWORKS.find((f) => f.id === ref)?.packPath ?? ref;
}
