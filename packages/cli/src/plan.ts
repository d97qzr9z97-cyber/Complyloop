import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  FindingsFile,
  type AssessmentResult,
  type Control,
  type Finding,
  type FrameworkPack,
  type GapPlanItem,
  type RiskTier,
} from "@complyloop/shared";
import { runScore } from "./score.js";

/** `complyloop plan` — a plain-language, prioritized to-do list for an SMB.
 *
 * This is the human-facing companion to `score`: it turns the gap plan, code
 * findings and endpoint inventory into checkboxes a non-specialist can act on.
 * It is deterministic: the caller supplies `assessed_at`, and the renderer has
 * no clock, no model, no network.
 *
 * Source never leaves the machine. The plan contains control text, file paths,
 * route patterns and detector guidance only — the same trust boundary as the
 * findings file it reads. */

export interface PlanCommandOptions {
  findingsPath: string;
  packPath?: string;
  intakePath?: string;
  intakeDefPath?: string;
  documentsPath?: string;
  riskTier?: RiskTier;
  client?: string;
  /** ISO datetime, caller-supplied for determinism (§8.6) */
  assessedAt: string;
  /** Markdown destination. Default: .complyloop/action-plan.md beside findings. */
  outPath?: string;
  /** How many document/endpoint actions to list. `all` means no cap. */
  limit?: number | "all";
  /** How many "do first" actions to list. */
  top?: number;
}

export interface PlanResult {
  markdown: string;
  json: unknown;
  outPath: string;
  jsonPath: string;
  assessment: AssessmentResult;
  findings: FindingsFile;
  pack: FrameworkPack;
}

interface DetectorGuide {
  title: string;
  why: string;
  fix: string;
}

const DETECTOR_GUIDE: Record<string, DetectorGuide> = {
  "unlogged-model-call": {
    title: "Log every model call",
    why: "A model call has no structured record, so incidents and model changes cannot be investigated.",
    fix: "Add structured logging around the call: model/version, prompt hash, timestamp, user or tenant, outcome. Do not log raw personal data.",
  },
  "pii-in-prompt": {
    title: "Remove personal data from prompts",
    why: "Personal data is being placed in a model prompt, which widens the data flow and the transfer surface.",
    fix: "Mask or remove identifiers before the call, minimise the payload, and document the lawful basis for any personal data that must remain.",
  },
  "unpinned-model": {
    title: "Pin the model version",
    why: "An unpinned hosted model can change behaviour underneath you, so an assessment cannot be reproduced.",
    fix: "Pin the model to a dated or versioned id and record that id in your AI inventory and evaluation records.",
  },
  "no-eval-tests": {
    title: "Add AI evaluation tests",
    why: "No evaluation tests were found, so quality and safety regressions are invisible.",
    fix: "Add a small evaluation suite with golden cases and safety checks, and run it in CI before release.",
  },
  "no-human-checkpoint": {
    title: "Add a human review checkpoint",
    why: "High-impact AI output can reach a person or a decision without a human checkpoint.",
    fix: "Add an explicit review/approval step before high-impact actions, and record who approved what.",
  },
  "data-residency-signal": {
    title: "Resolve the data-residency position",
    why: "A model endpoint points outside the required region, which may create a cross-border transfer.",
    fix: "Use an in-region endpoint or document the transfer basis and safeguards; record the decision.",
  },
  "missing-disclosure": {
    title: "Disclose AI use to users",
    why: "Users are interacting with AI without a clear disclosure.",
    fix: "Add a plain-language notice where AI is used (chat, generated content, automated decisions) and link your AI policy.",
  },
  "no-kill-switch": {
    title: "Add an AI kill switch",
    why: "There is no documented way to stop the AI feature or model calls in an incident.",
    fix: "Add and document an abort switch/feature flag that disables the AI path and model calls.",
  },
};

const DEFAULT_TOP = 10;
const DEFAULT_LIMIT = 25;

function guideFor(detector: string): DetectorGuide {
  return (
    DETECTOR_GUIDE[detector] ?? {
      title: detector.replace(/-/g, " "),
      why: "The scanner raised this issue against an assessment requirement.",
      fix: "Review the location and remediation guidance for the linked control.",
    }
  );
}

function locationsOf(f: Finding, max = 5): string {
  const shown = f.locations.slice(0, max).map((l) => (l.line ? `${l.path}:${l.line}` : l.path));
  const more = f.locations.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? ` (+${more} more)` : ""}`;
}

function controlIdsFor(pack: FrameworkPack, detector: string, limit = 5): string[] {
  return pack.controls
    .filter((c) => c.satisfied_by.detectors.includes(detector))
    .map((c) => c.id)
    .slice(0, limit);
}

function controlById(pack: FrameworkPack): Map<string, Control> {
  return new Map(pack.controls.map((c) => [c.id, c]));
}

function fmtPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function tag(control: Control): string {
  return `${control.id} — ${control.title_en}`;
}

function endpointWhy(e: {
  ai_related: boolean;
  personal_data_related: boolean;
  auth_signal: boolean;
  rate_limit_signal: boolean;
}): string {
  const parts: string[] = [];
  if (e.ai_related && e.personal_data_related)
    parts.push(
      "This endpoint reaches an AI model and carries personal data. Confirm authentication, rate limiting, output logging, user disclosure and the transfer basis.",
    );
  else if (e.ai_related)
    parts.push(
      "This endpoint reaches an AI model. Confirm authentication, rate limiting, output logging and user disclosure.",
    );
  else if (e.personal_data_related)
    parts.push(
      "This endpoint handles personal data. Confirm lawful basis, minimisation, retention and access control.",
    );
  else
    parts.push(
      "Public surface found in the codebase. Confirm it is intended, authenticated if needed, and covered by the data-flow inventory.",
    );
  if (!e.auth_signal) parts.push("No authentication signal was found near the handler.");
  if (!e.rate_limit_signal) parts.push("No rate-limit signal was found near the handler.");
  return parts.join(" ");
}

function planJson(
  findings: FindingsFile,
  assessment: AssessmentResult,
  pack: FrameworkPack,
  limit: number | "all",
  top: number,
): unknown {
  const byId = controlById(pack);
  const endpoints = (findings.discovered?.endpoints ?? []).slice(
    0,
    limit === "all" ? undefined : limit,
  );
  const gaps = assessment.gap_plan
    .map((g) => ({ gap: g, control: byId.get(g.control) }))
    .filter((x): x is { gap: GapPlanItem; control: Control } => x.control !== undefined);
  const documentActions = gaps
    .filter((x) => x.control.remediation_type === "document")
    .slice(0, limit === "all" ? undefined : limit)
    .map(({ gap, control }) => ({
      control: control.id,
      title: control.title_en,
      action: control.action_en,
      artifact: control.artifact_en,
      acceptance: control.acceptance_en,
      owner_role: control.owner_role,
      effort_days: gap.effort_days,
      points: gap.points,
      gate: control.gate,
      third_party_binding: control.third_party_binding === true,
    }));
  const processActions = gaps
    .filter((x) => x.control.remediation_type === "process")
    .slice(0, limit === "all" ? undefined : limit)
    .map(({ gap, control }) => ({
      control: control.id,
      title: control.title_en,
      action: control.action_en,
      artifact: control.artifact_en,
      acceptance: control.acceptance_en,
      owner_role: control.owner_role,
      effort_days: gap.effort_days,
      points: gap.points,
      gate: control.gate,
    }));
  return {
    plan_version: "1.0",
    client: assessment.client,
    framework: `${pack.framework}@${pack.pack_version}`,
    pack_status: pack.status,
    assessed_at: assessment.assessed_at,
    score: assessment.score,
    self_declared_score: assessment.self_declared_score,
    zone: assessment.zone,
    coverage: assessment.coverage,
    code_actions: findings.findings.map((f) => {
      const guide = guideFor(f.detector);
      return {
        detector: f.detector,
        severity: f.severity,
        count: f.count,
        locations: f.locations,
        title: guide.title,
        why: guide.why,
        fix: guide.fix,
        controls: controlIdsFor(pack, f.detector),
      };
    }),
    endpoint_reviews: endpoints.map((e) => ({
      ...e,
      why: endpointWhy(e),
    })),
    document_actions: documentActions,
    process_actions: processActions,
    top_actions: gaps.slice(0, top).map(({ gap, control }) => ({
      rank: gap.rank,
      control: control.id,
      title: control.title_en,
      points: gap.points,
      effort_days: gap.effort_days,
      remediation_type: gap.remediation_type,
      gate: control.gate,
      unlocks_cap: gap.unlocks_cap,
      action: control.action_en,
      owner_role: control.owner_role,
    })),
    totals: {
      findings: findings.findings.length,
      endpoints: endpoints.length,
      document_actions: documentActions.length,
      process_actions: processActions.length,
      unassessed_controls: assessment.controls.filter((c) => c.open_reason === "unassessed").length,
    },
  };
}

export async function buildPlanMarkdown(
  findings: FindingsFile,
  assessment: AssessmentResult,
  pack: FrameworkPack,
  limit: number | "all" = DEFAULT_LIMIT,
  top: number = DEFAULT_TOP,
): Promise<string> {
  const byId = controlById(pack);
  const gaps = assessment.gap_plan
    .map((g) => ({ gap: g, control: byId.get(g.control) }))
    .filter((x): x is { gap: GapPlanItem; control: Control } => x.control !== undefined);
  const codeFindings = [...findings.findings].sort(
    (a, b) =>
      ({ high: 0, medium: 1, low: 2, info: 3 })[a.severity] -
        ({ high: 0, medium: 1, low: 2, info: 3 })[b.severity] || a.id.localeCompare(b.id),
  );
  const endpoints = [...(findings.discovered?.endpoints ?? [])].sort(
    (a, b) =>
      Number(b.ai_related || b.personal_data_related) -
        Number(a.ai_related || a.personal_data_related) ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  );
  const shownEndpoints = limit === "all" ? endpoints : endpoints.slice(0, limit);
  const documents = gaps
    .filter((x) => x.control.remediation_type === "document")
    .slice(0, limit === "all" ? undefined : limit);
  const processes = gaps
    .filter((x) => x.control.remediation_type === "process")
    .slice(0, limit === "all" ? undefined : limit);
  const topActions = gaps.slice(0, top);
  const unassessed = assessment.controls.filter((c) => c.open_reason === "unassessed");

  const lines: string[] = [];
  lines.push(`# ComplyLoop action plan — ${assessment.client}`);
  lines.push("");
  lines.push(
    `**Framework:** ${pack.framework}@${pack.pack_version} · methodology ${pack.status.toUpperCase()}`,
  );
  lines.push(
    `**Readiness:** ${assessment.score}/100 evidenced · ${assessment.self_declared_score ?? assessment.score}/100 self-declared · zone ${assessment.zone.toUpperCase()}`,
  );
  if (assessment.coverage !== undefined) {
    lines.push(
      `**Coverage:** ${assessment.coverage.assessed_controls} of ${assessment.coverage.applicable_controls} controls assessed (${Math.round(assessment.coverage.assessed_weight_share * 100)}% of applicable weight)`,
    );
  }
  lines.push(`**Generated:** ${assessment.assessed_at}`);
  lines.push("");
  lines.push(
    "This is a local, deterministic to-do list. It is not legal advice or certification; " +
      "the methodology is a draft until a qualified reviewer signs it off.",
  );
  lines.push("");

  lines.push("## Do these first");
  lines.push("");
  if (topActions.length === 0) {
    lines.push("No open gaps in this framework — evidence-ready.");
  } else {
    topActions.forEach(({ gap, control }, i) => {
      lines.push(
        `${i + 1}. **${tag(control)}** — +${fmtPoints(gap.points)} pts · ${gap.remediation_type} · ~${gap.effort_days}d${gap.unlocks_cap ? " · unlocks a gate" : ""}`,
      );
      if (control.action_en) lines.push(`   - Do: ${control.action_en}`);
      if (control.owner_role) lines.push(`   - Owner: ${control.owner_role.replace(/_/g, " ")}`);
    });
  }
  lines.push("");

  lines.push("## Fix these code issues");
  lines.push("");
  if (codeFindings.length === 0) {
    lines.push("No code-level issues were found by the scanner. Keep the evidence and re-scan after changes.");
  } else {
    for (const f of codeFindings) {
      const guide = guideFor(f.detector);
      lines.push(
        `- [ ] **[${f.severity.toUpperCase()}] ${guide.title}** — \`${f.detector}\` · ${f.count} site(s)`,
      );
      lines.push(`  - Where: ${locationsOf(f)}`);
      lines.push(`  - Why: ${guide.why}`);
      lines.push(`  - Fix: ${guide.fix}`);
      const controls = controlIdsFor(pack, f.detector);
      if (controls.length > 0) lines.push(`  - Linked controls: ${controls.join(", ")}`);
    }
  }
  lines.push("");

  lines.push("## Review these endpoints");
  lines.push("");
  if (endpoints.length === 0) {
    lines.push("No application endpoints were discovered. If this is a service, check that routes use a supported framework shape.");
  } else {
    for (const e of shownEndpoints) {
      const flags = [
        e.ai_related ? "AI-related" : "",
        e.personal_data_related ? "personal-data" : "",
        e.auth_signal ? "auth signal found" : "AUTH NOT FOUND",
        e.rate_limit_signal ? "rate-limit signal found" : "RATE LIMIT NOT FOUND",
      ].filter(Boolean);
      lines.push(
        `- [ ] **${e.method} ${e.route}** — \`${e.path}:${e.line}\` · ${e.framework} · ${flags.join(" · ")}`,
      );
      lines.push(`  - Why: ${endpointWhy(e)}`);
    }
    if (shownEndpoints.length < endpoints.length) {
      lines.push(`  - ${endpoints.length - shownEndpoints.length} more endpoint(s) hidden; run with \`--all\` to list them.`);
    }
  }
  lines.push("");

  lines.push("## Create or obtain these documents");
  lines.push("");
  if (documents.length === 0) {
    lines.push("No open document actions.");
  } else {
    for (const { gap, control } of documents) {
      lines.push(`- [ ] **${tag(control)}** — ${control.artifact_en ?? "document"} · ~${gap.effort_days}d${control.gate ? " · gate" : ""}`);
      if (control.action_en) lines.push(`  - Do: ${control.action_en}`);
      if (control.acceptance_en) lines.push(`  - Done when: ${control.acceptance_en}`);
      if (control.owner_role) lines.push(`  - Owner: ${control.owner_role.replace(/_/g, " ")}`);
    }
  }
  lines.push("");

  lines.push("## Governance and process actions");
  lines.push("");
  if (processes.length === 0) {
    lines.push("No open process actions.");
  } else {
    for (const { gap, control } of processes) {
      lines.push(`- [ ] **${tag(control)}** — ~${gap.effort_days}d${control.gate ? " · gate" : ""}`);
      if (control.action_en) lines.push(`  - Do: ${control.action_en}`);
      if (control.acceptance_en) lines.push(`  - Done when: ${control.acceptance_en}`);
      if (control.owner_role) lines.push(`  - Owner: ${control.owner_role.replace(/_/g, " ")}`);
    }
  }
  lines.push("");

  lines.push("## Not assessed yet");
  lines.push("");
  lines.push(
    `${unassessed.length} control(s) are unassessed — open only because no document or answer has been provided yet. Declaring the documents you already hold is the fastest way to separate real gaps from unknowns.`,
  );
  lines.push("");
  lines.push("## What to run next");
  lines.push("");
  lines.push("```bash");
  lines.push("complyloop wizard .       # declare the documents you already hold");
  lines.push("complyloop docs <file>    # judge a document against its rubric");
  lines.push("complyloop score          # see the updated readiness score");
  lines.push("complyloop report         # full HTML/PDF report");
  lines.push("```");
  lines.push("");
  return lines.join("\n");
}

export async function runPlan(opts: PlanCommandOptions): Promise<PlanResult> {
  const { assessment, pack } = await runScore({
    findingsPath: opts.findingsPath,
    ...(opts.packPath !== undefined && { packPath: opts.packPath }),
    ...(opts.intakePath !== undefined && { intakePath: opts.intakePath }),
    ...(opts.intakeDefPath !== undefined && { intakeDefPath: opts.intakeDefPath }),
    ...(opts.documentsPath !== undefined && { documentsPath: opts.documentsPath }),
    ...(opts.riskTier !== undefined && { riskTier: opts.riskTier }),
    ...(opts.client !== undefined && { client: opts.client }),
    assessedAt: opts.assessedAt,
  });
  const findings = FindingsFile.parse(JSON.parse(await readFile(opts.findingsPath, "utf-8")));
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const top = opts.top ?? DEFAULT_TOP;
  const markdown = await buildPlanMarkdown(findings, assessment, pack, limit, top);
  const json = planJson(findings, assessment, pack, limit, top);

  const findingsAbs = opts.findingsPath;
  const outPath =
    opts.outPath ??
    join(dirname(findingsAbs), "action-plan.md");
  const jsonPath = outPath.replace(/\.md$/i, ".json");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, markdown, "utf-8");
  await writeFile(jsonPath, `${JSON.stringify(json, null, 2)}\n`, "utf-8");
  return { markdown, json, outPath, jsonPath, assessment, findings, pack };
}
