import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  DocumentsFile,
  FindingsFile,
  FrameworkPack,
  type AssessmentResult,
  type DocumentProvenance,
  type RiskTier,
  type Zone,
} from "@complyloop/shared";
import { score } from "@complyloop/scoring";
import { AnswersFile, IntakeDefinition, PDPL_KSA_INTAKE_DEF_PATH, resolveAnswers } from "@complyloop/intake";
import { PACK_PATH as PDPL_KSA_PACK_PATH } from "@complyloop/framework-pdpl-ksa";
import { PACK_PATH as SDAIA_PACK_PATH } from "@complyloop/framework-sdaia";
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
   * advisor proposes it (fail-closed) for a human to confirm — see scope.ts. */
  appliesWhen: "always" | "processes_personal_data";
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
    id: "pdpl-ksa",
    label: "PDPL-KSA — Personal Data Protection Law",
    packPath: PDPL_KSA_PACK_PATH,
    intakeDefPath: PDPL_KSA_INTAKE_DEF_PATH,
    // Article 2: triggers on processing personal data in the Kingdom, or of
    // residents from anywhere. Conditional — but never ruled out by a scan.
    appliesWhen: "processes_personal_data",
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
}> {
  const file = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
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
  return { states: out, provenance, maxState, byControl, byControlProvenance, byControlMaxState, warnings };
}

export async function runScore(opts: ScoreCommandOptions): Promise<ScoreCommandResult> {
  const findingsRaw = await readFile(opts.findingsPath, "utf-8");
  const findingsHash = `sha256:${createHash("sha256").update(findingsRaw).digest("hex")}`;
  const findings = FindingsFile.parse(JSON.parse(findingsRaw));
  const pack = FrameworkPack.parse(
    JSON.parse(await readFile(opts.packPath ?? DEFAULT_PACK_PATH, "utf-8")),
  );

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

  let documents: Record<string, "open" | "partial" | "satisfied"> = {};
  let documentProvenance: Record<string, DocumentProvenance> = {};
  let documentMaxState: Record<string, "open" | "partial" | "satisfied"> = {};
  let documentsByControl: Record<string, "open" | "partial" | "satisfied"> = {};
  let documentsByControlProvenance: Record<string, DocumentProvenance> = {};
  let documentsByControlMaxState: Record<string, "open" | "partial" | "satisfied"> = {};
  if (opts.documentsPath) {
    const loaded = await loadDocuments(opts.documentsPath);
    documents = loaded.states;
    documentProvenance = loaded.provenance;
    documentMaxState = loaded.maxState;
    documentsByControl = loaded.byControl;
    documentsByControlProvenance = loaded.byControlProvenance;
    documentsByControlMaxState = loaded.byControlMaxState;
    warnings.push(...loaded.warnings);
  }

  const assessment = score({
    client: opts.client ?? findings.scan.repo_label,
    assessed_at: opts.assessedAt,
    pack,
    profile: profileFromFindings(findings, opts.riskTier),
    evidence: {
      detector_findings: detectorFindings(findings, pack),
      intake,
      documents,
      document_provenance: documentProvenance,
      document_max_state: documentMaxState,
      documents_by_control: documentsByControl,
      documents_by_control_provenance: documentsByControlProvenance,
      documents_by_control_max_state: documentsByControlMaxState,
    },
    inputs: {
      findings_file: findingsHash,
      ...(opts.intakePath !== undefined && { intake_id: opts.intakePath }),
      ...(opts.documentsPath !== undefined && { documents: [opts.documentsPath] }),
    },
  });

  return { assessment, pack, teaser: renderTeaser(assessment, pack.status, warnings) };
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
