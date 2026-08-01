/** §5 1.6 — HTML renderer. Pure function:
 *   (AssessmentResult, FrameworkPack, Locale) → string
 *
 * Determinism (§8.6): NO `new Date()` here. All timestamps come from
 * `AssessmentResult.assessed_at` (caller-supplied). No clock, no random,
 * no Math.random. Golden tests rely on byte-identical second runs.
 *
 * No framework, no CDN, no external fonts, no telemetry (§8.4): everything is
 * inline. Self-contained HTML so it prints cleanly via `page.pdf()`.
 *
 * Language discipline (§8.1): "evidence-ready", never "compliant". A test
 * fails this file if the word "compliant" leaks into the output.
 *
 * Watermark (§8.x): render the "methodology draft" watermark whenever
 * pack.status !== "reviewed" — fail safe (draft, not === "draft").
 */

import type { AssessmentResult, Control, ControlResult, FrameworkPack, Zone } from "@complyloop/shared";
import { GATE_CAP, RED_MAX, YELLOW_MAX } from "@complyloop/shared";
import { type Locale, type Strings, directionOf, loadStrings, t } from "./i18n.js";
import { lifecycleKey, questionCode } from "./question-code.js";

const PRIORITY_SHOWN = 10; // top-N detail rows in the report
const WORKDAYS_PER_WEEK = 5;

/** Points are fractional in the data model; show one decimal, dropping a
 * trailing ".0" so whole numbers stay clean. */
function fmtPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export interface RenderInput {
  assessment: AssessmentResult;
  pack: FrameworkPack;
  locale?: Locale;
}

export async function renderHtml(input: RenderInput): Promise<string> {
  const locale: Locale = input.locale ?? "en";
  const en = await loadStrings("en");
  const ar = locale === "ar" ? await loadStrings("ar") : undefined;
  const strings = locale === "ar" && ar ? ar : en;
  const dir = directionOf(strings);
  return render(input.assessment, input.pack, locale, strings, en, ar, dir);
}

/** Synchronous core for tests that preload strings via loadStrings(). */
export function renderHtmlSync(
  assessment: AssessmentResult,
  pack: FrameworkPack,
  en: Strings,
  ar: Strings | undefined,
  locale: Locale,
): string {
  const strings = locale === "ar" && ar ? ar : en;
  const dir = directionOf(strings);
  return render(assessment, pack, locale, strings, en, ar, dir);
}

function render(
  a: AssessmentResult,
  pack: FrameworkPack,
  locale: Locale,
  strings: Strings,
  en: Strings,
  ar: Strings | undefined,
  dir: "ltr" | "rtl",
): string {
  const tt = (path: string, vars?: Record<string, string | number>) =>
    t(en, ar, locale, path, vars);

  const byId = new Map<string, Control>(pack.controls.map((c) => [c.id, c]));
  const resultById = new Map(a.controls.map((c) => [c.id, c]));
  const gapsWithControl = a.gap_plan.map((g) => {
    const control = byId.get(g.control)!;
    return { gap: g, control, result: resultById.get(g.control) };
  });
  const totalGaps = a.gap_plan.length;
  const totalEffortDays = a.gap_plan.reduce((s, g) => s + g.effort_days, 0);
  const weeks = Math.ceil(totalEffortDays / WORKDAYS_PER_WEEK);
  // Project off raw_score, not the (gate-capped) headline: the plan is complete,
  // so raw_score + Σ points reconciles to 100. Basing this on the capped score
  // double-discounted the cap and understated the reachable total.
  const projectedScore = Math.min(
    100,
    Math.round(a.raw_score + a.gap_plan.reduce((s, g) => s + g.points, 0)),
  );

  const bindingOpenCount = gapsWithControl.filter((x) => x.control.third_party_binding).length;
  const bindingTotalInPack = pack.controls.filter((c) => c.third_party_binding).length;

  // "Where to start" and the trajectory read off open_reason (unassessed vs
  // confirmed) and evidence_source, so the report can tell the client which of
  // the three moves — answer the intake, close the gates, fix code — pays off.
  const startData = deriveStartData(a, byId);

  const draft = pack.status !== "reviewed";

  const head = renderHead(a, pack, strings, tt, dir, draft);
  const header = renderHeader(a, pack, strings, tt, draft);
  const zoneBar = renderZoneBar(a, strings, tt);
  // The trajectory plots today's score against milestones; with too little
  // assessed there is no "today" to plot from.
  const trajectory = totalGaps > 0 && isScoreable(a) ? renderTrajectory(a, startData, tt) : "";
  const gateBanner = a.capped_by_gates.length > 0 ? renderGateBanner(a, byId, tt) : "";
  const startHere = totalGaps > 0 ? renderStartHere(startData, tt) : "";
  const howScoring = renderHowScoring(tt);
  const pillarsSection = renderPillars(a, pack, tt, strings);
  const priority = totalGaps > 0
    ? renderPriorityActions(gapsWithControl, tt, strings, PRIORITY_SHOWN)
    : `<p class="empty">${escape(tt("no_gaps"))}</p>\n`;
  const bindingPriority = bindingOpenCount > 0
    ? renderBindingPriority(gapsWithControl, tt, strings, PRIORITY_SHOWN)
    : "";
  const overview = totalGaps > 0
    ? renderStageOverview(gapsWithControl, pack, tt, strings)
    : "";
  const callout = renderBindingCallout(tt, bindingTotalInPack, pack.controls.length, bindingOpenCount);
  const footer = renderFooter(a, pack, tt, PRIORITY_SHOWN, totalGaps, weeks, projectedScore, draft);
  const watermark = draft ? renderWatermark(tt) : "";

  return `<!doctype html>
<html lang="${escape(strings.lang)}" dir="${dir}">
<head>
${head}
</head>
<body>
${watermark}
<main class="report">
${header}
${zoneBar}
${trajectory}
${gateBanner}
${startHere}
${howScoring}
${pillarsSection}
${callout}
${section(strings, tt, "priority_actions_heading", tt("priority_actions_intro", { shown: Math.min(PRIORITY_SHOWN, totalGaps) }), priority)}
${bindingPriority ? section(strings, tt, "binding_priority_heading", tt("binding_priority_intro", { open: bindingOpenCount }), bindingPriority) : ""}
${overview ? section(strings, tt, "gap_overview_heading", tt("gap_overview_intro", { total: totalGaps }), overview) : ""}
${footer}
</main>
</body>
</html>
`;
}

interface StartData {
  unassessedCount: number;
  gateCount: number;
  confirmedCodeCount: number;
  /** trajectory milestones (rounded scores), monotonic: now ≤ gates ≤ intake ≤ 100 */
  now: number;
  afterGates: number;
  afterIntake: number;
}

/** Derive the "where to start" counts and the score-trajectory milestones from
 * the assessment. Milestones use each control's exact points_available, so they
 * reconcile with the headline the same way the gap plan does. */
function deriveStartData(a: AssessmentResult, byId: Map<string, Control>): StartData {
  const gateSet = new Set(a.capped_by_gates);
  const ptsOf = (id: string) => a.controls.find((c) => c.id === id)?.points_available ?? 0;
  const gatePts = a.capped_by_gates.reduce((s, id) => s + ptsOf(id), 0);
  const unassessed = a.controls.filter((c) => c.open_reason === "unassessed");
  const unassessedPtsExGates = unassessed
    .filter((c) => !gateSet.has(c.id))
    .reduce((s, c) => s + c.points_available, 0);
  const confirmedCode = a.controls.filter(
    (c) =>
      c.open_reason === "confirmed_gap" &&
      (byId.get(c.id)?.satisfied_by.detectors.length ?? 0) > 0,
  );
  return {
    unassessedCount: unassessed.length,
    gateCount: a.capped_by_gates.length,
    confirmedCodeCount: confirmedCode.length,
    now: a.score,
    afterGates: Math.min(100, Math.round(a.raw_score + gatePts)),
    afterIntake: Math.min(100, Math.round(a.raw_score + gatePts + unassessedPtsExGates)),
  };
}

function renderHead(
  a: AssessmentResult,
  pack: FrameworkPack,
  strings: Strings,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  dir: "ltr" | "rtl",
  draft: boolean,
): string {
  return `  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${escape(tt("title"))} — ${escape(a.client)}</title>
  <meta name="generator" content="complyloop-report"/>
  <meta name="framework-pack" content="${escape(pack.framework)}@${escape(pack.pack_version)}"/>
  <meta name="assessed-at" content="${escape(a.assessed_at)}"/>
  ${draft ? `<meta name="methodology" content="draft"/>` : ""}
  <style>${CSS}</style>`;
}

function renderHeader(
  a: AssessmentResult,
  pack: FrameworkPack,
  strings: Strings,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  draft: boolean,
): string {
  const inputs = a.inputs;
  const parts: string[] = [
    `<dl class="kv">`,
    `<dt>${escape(tt("client_label"))}</dt><dd>${escape(a.client)}</dd>`,
    `<dt>${escape(tt("pack_label"))}</dt><dd>${escape(pack.name_en)} (${escape(pack.framework)}@${escape(pack.pack_version)})</dd>`,
    `<dt>${escape(tt("assessed_at_label"))}</dt><dd>${escape(a.assessed_at)}</dd>`,
    `<dt>${escape(tt("methodology_label"))}</dt><dd>${escape(draft ? tt("methodology_draft") : tt("methodology_reviewed"))}</dd>`,
    `<dt>${escape(tt("inputs_label"))}</dt><dd>${renderInputs(inputs, tt)}</dd>`,
    `</dl>`,
  ];
  return `  <header>
    <h1>${escape(tt("title"))}</h1>
    ${parts.join("\n    ")}
  </header>`;
}

function renderInputs(
  inputs: AssessmentResult["inputs"],
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const bits: string[] = [];
  if (inputs.findings_file) bits.push(`${escape(tt("findings_file_label"))}: <code>${escape(inputs.findings_file)}</code>`);
  if (inputs.intake_id) bits.push(`${escape(tt("intake_id_label"))}: <code>${escape(inputs.intake_id)}</code>`);
  if (inputs.documents.length > 0) bits.push(`${escape(tt("documents_label"))}: ${inputs.documents.map((d) => `<code>${escape(d)}</code>`).join(", ")}`);
  if (bits.length === 0) return escape(tt("none_label"));
  return bits.join(" · ");
}

/** A headline number only once enough has been assessed to make one mean
 *  something. Results predating `coverage` keep the old behaviour. */
function isScoreable(a: AssessmentResult): boolean {
  return a.coverage?.scoreable ?? true;
}

/** True only when the gate cap is actually clamping the score. `capped_by_gates`
 *  is populated whenever a gate is open, which is a different claim: at a raw
 *  score of 0 the cap holds nothing back, and saying so blames the gates for a
 *  number that is really just unmeasured. */
function capBinds(a: AssessmentResult): boolean {
  return a.capped_by_gates.length > 0 && a.raw_score > GATE_CAP;
}

/** The claimed-vs-evidenced line.
 *
 *  Rendered only when the two numbers actually differ, so a client with no
 *  declarations (or fully verified evidence) never sees a confusing second
 *  figure. The evidenced score stays the headline and keeps the zone — a claim
 *  never makes anyone "evidence-ready" (§8.1). This is deliberately a plain
 *  labelled line rather than a second gauge: the visual treatment of the score
 *  block is Fable's to design (CLAUDE.md), this only supplies the data. */
function renderSelfDeclaredLine(
  a: AssessmentResult,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const claimed = a.self_declared_score;
  if (claimed === undefined || claimed <= a.score) return "";
  return `<p class="self-declared"><span class="self-declared-label">${escape(
    tt("self_declared_label"),
  )}</span> ${escape(
    tt("self_declared_note", { claimed, evidenced: a.score, gap: claimed - a.score }),
  )}</p>`;
}

function renderCoverageLine(
  a: AssessmentResult,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  if (!a.coverage) return "";
  return `<p class="coverage">${escape(
    tt("coverage_line", {
      assessed: a.coverage.assessed_controls,
      applicable: a.coverage.applicable_controls,
      percent: Math.round(a.coverage.assessed_weight_share * 100),
    }),
  )}</p>`;
}

function renderZoneBar(
  a: AssessmentResult,
  strings: Strings,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const zoneLabel: Record<Zone, string> = {
    red: tt("zone_not_ready"),
    yellow: tt("zone_conditional"),
    green: tt("zone_ready"),
  };
  const tierLabel = a.verification_tier
    ? tt(`tier_${a.verification_tier.replace(/-/g, "_")}`)
    : "";
  const zoneTextClass: Record<Zone, string> = {
    red: "zone-red",
    yellow: "zone-yellow",
    green: "zone-green",
  };

  // Under-covered: report what has been measured, not a number implying a
  // verdict. The zone bar goes with it — there is no position to plot.
  if (!isScoreable(a)) {
    return `  <section class="score not-scoreable">
    <div class="score-row">
      <span class="score-pending">${escape(tt("not_scoreable"))}</span>
    </div>
    ${renderCoverageLine(a, tt)}
    <p class="pending-body">${escape(tt("not_scoreable_body"))}</p>
  </section>`;
  }

  // Marker at left: score% within a 0–100 track.
  const markerLeft = `${a.score}%`;
  return `  <section class="score">
    <div class="score-row">
      <span class="score-number">${a.score}<span class="score-max">${escape(tt("of_100"))}</span></span>
      <span class="zone-label ${zoneTextClass[a.zone]}">${escape(tt(`zone_label_${a.zone}` as "zone_label_green"))} · ${escape(zoneLabel[a.zone])}</span>
    </div>
    ${tierLabel ? `<p class="tier-badge">${escape(tierLabel)}</p>` : ""}
    ${renderCoverageLine(a, tt)}
    ${renderSelfDeclaredLine(a, tt)}
    <div class="zone-bar" role="img" aria-label="${escape(zoneLabel[a.zone])}">
      <span class="zone-seg red" style="left:0;width:${RED_MAX}%"></span>
      <span class="zone-seg yellow" style="left:${RED_MAX}%;width:${YELLOW_MAX - RED_MAX}%"></span>
      <span class="zone-seg green" style="left:${YELLOW_MAX}%;width:${100 - YELLOW_MAX}%"></span>
      <span class="zone-marker" style="left:${markerLeft}"></span>
      <span class="zone-tick" style="left:${RED_MAX}%">49</span>
      <span class="zone-tick" style="left:${YELLOW_MAX}%">79</span>
    </div>
  </section>`;
}

function renderGateBanner(
  a: AssessmentResult,
  byId: Map<string, Control>,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const rows = a.capped_by_gates
    .map((id) => {
      const c = byId.get(id);
      const q = c ? questionCode(c) : id;
      return `<li><code>${escape(q)}</code> — ${escape(c?.title_en ?? id)}</li>`;
    })
    .join("\n      ");
  const binding = capBinds(a);
  return `  <section class="gate-banner">
    <h2>${escape(tt(binding ? "gate_banner_title" : "gate_banner_title_nonbinding"))}</h2>
    <p>${escape(tt(binding ? "gate_banner_body" : "gate_banner_body_nonbinding"))}</p>
    <ul>
      ${rows}
    </ul>
  </section>`;
}

function renderTrajectory(
  a: AssessmentResult,
  s: StartData,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const steps = [
    { label: tt("trajectory_now"), score: s.now, cls: "now" },
    { label: tt("trajectory_gates"), score: s.afterGates, cls: "mid" },
    { label: tt("trajectory_intake"), score: s.afterIntake, cls: "mid" },
    { label: tt("trajectory_full"), score: 100, cls: "full" },
  ];
  const chips = steps
    .map(
      (st) => `      <li class="traj-step ${st.cls}">
        <span class="traj-score">${st.score}</span>
        <span class="traj-track"><span class="traj-fill" style="width:${st.score}%"></span></span>
        <span class="traj-label">${escape(st.label)}</span>
      </li>`,
    )
    .join("\n");
  return `  <section class="trajectory">
    <h2>${escape(tt("trajectory_heading"))}</h2>
    <ol class="traj">
${chips}
    </ol>
  </section>`;
}

function renderStartHere(
  s: StartData,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const step = (
    n: number,
    titleKey: string,
    bodyKey: string,
    bodyNoneKey: string,
    count: number,
  ): string => {
    const has = count > 0;
    const title = tt(titleKey, { count });
    const body = has ? tt(bodyKey, { count }) : tt(bodyNoneKey);
    return `      <li class="step${has ? "" : " done"}">
        <span class="step-n">${has ? n : "✓"}</span>
        <div class="step-body"><h3>${escape(title)}</h3><p>${escape(body)}</p></div>
      </li>`;
  };
  return `  <section class="start">
    <h2>${escape(tt("start_heading"))}</h2>
    <p class="intro">${escape(tt("start_intro"))}</p>
    <ol class="steps">
${step(1, "start_step1_title", "start_step1_body", "start_step1_body_none", s.unassessedCount)}
${step(2, "start_step2_title", "start_step2_body", "start_step2_body_none", s.gateCount)}
${step(3, "start_step3_title", "start_step3_body", "start_step3_body_none", s.confirmedCodeCount)}
    </ol>
  </section>`;
}

function renderHowScoring(
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  return `  <aside class="how-scoring">
    <h2>${escape(tt("how_scoring_heading"))}</h2>
    <p>${escape(tt("how_scoring_body"))}</p>
  </aside>`;
}

function renderPillars(
  a: AssessmentResult,
  pack: FrameworkPack,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  strings: Strings,
): string {
  const cards = a.pillars
    .map((p) => {
      const name = pillarName(p.pillar, strings, tt);
      return `      <article class="pillar" style="--pillar:${p.score}%">
        <header><h3>${escape(name)}</h3><span class="pillar-score">${p.score}</span></header>
        <div class="pillar-bar"><span style="width:${p.score}%"></span></div>
      </article>`;
    })
    .join("\n");
  return `  <section class="pillars">
    <h2>${escape(tt("pillars_heading"))}</h2>
    <div class="pillar-grid">
${cards}
    </div>
  </section>`;
}

function pillarName(
  pillar: string,
  strings: Strings,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const known = nestedStrings(strings, "pillars")[pillar];
  if (known) return known;
  return tt("pillar_other", { pillar });
}

interface GapRow {
  gap: AssessmentResult["gap_plan"][number];
  control: Control;
  result: ControlResult | undefined;
}

function renderPriorityActions(
  gaps: GapRow[],
  tt: (path: string, vars?: Record<string, string | number>) => string,
  strings: Strings,
  shown: number,
): string {
  const rows = gaps.slice(0, shown).map((r) => renderGapRow(r, tt, strings)).join("\n      ");
  return `    <table class="gaps">
      <thead><tr>
        <th>${escape(tt("col_rank"))}</th>
        <th>${escape(tt("col_points"))}</th>
        <th>${escape(tt("col_action"))}</th>
        <th>${escape(tt("col_pillar"))}</th>
        <th>${escape(tt("col_source"))}</th>
        <th>${escape(tt("col_effort"))}</th>
        <th>${escape(tt("col_type"))}</th>
      </tr></thead>
      <tbody>
      ${rows}
      </tbody>
    </table>`;
}

function renderBindingPriority(
  gaps: GapRow[],
  tt: (path: string, vars?: Record<string, string | number>) => string,
  strings: Strings,
  shown: number,
): string {
  // Rank 1..N within the binding subset — the old view reused the global gap
  // ranks, so this table showed #2, #3, #11, #18… pointing at rows the reader
  // never saw in the top-10 above it.
  const rows = gaps.filter((r) => r.control.third_party_binding)
    .slice(0, shown)
    .map((r, i) => renderGapRow(r, tt, strings, i + 1))
    .join("\n      ");
  return `    <table class="gaps">
      <thead><tr>
        <th>${escape(tt("col_rank"))}</th>
        <th>${escape(tt("col_points"))}</th>
        <th>${escape(tt("col_action"))}</th>
        <th>${escape(tt("col_pillar"))}</th>
        <th>${escape(tt("col_source"))}</th>
        <th>${escape(tt("col_effort"))}</th>
        <th>${escape(tt("col_type"))}</th>
      </tr></thead>
      <tbody>
      ${rows}
      </tbody>
    </table>`;
}

function ownerLabel(role: string | undefined, strings: Strings): string {
  if (!role) return "";
  return nestedStrings(strings, "owner")[role] ?? role;
}

/** The action cell: the imperative instruction, then the concrete deliverable,
 * the acceptance test, and the owning team. Replaces the old row that repeated
 * the checklist question twice and named no deliverable. Falls back to the raw
 * remediation text for packs that carry no authored remediation content. */
function renderActionDetail(
  control: Control,
  strings: Strings,
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const kv = (labelKey: string, value: string): string =>
    `<div class="ad"><span class="ad-k">${escape(tt(labelKey))}</span> <span class="ad-v">${escape(value)}</span></div>`;
  if (control.artifact_en || control.acceptance_en || control.owner_role) {
    const rows: string[] = [];
    if (control.artifact_en) rows.push(kv("artifact_label", control.artifact_en));
    if (control.acceptance_en) rows.push(kv("acceptance_label", control.acceptance_en));
    if (control.owner_role) rows.push(kv("owner_label", ownerLabel(control.owner_role, strings)));
    return `<div class="action-detail">${rows.join("")}</div>`;
  }
  return `<div class="action-detail">${escape(control.remediation_en || control.title_en)}</div>`;
}

function renderGapRow(
  r: GapRow,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  strings: Strings,
  displayRank?: number,
): string {
  const pillar = pillarName(r.control.pillar, strings, tt);
  const remediationType =
    nestedStrings(strings, "remediation_type")[r.gap.remediation_type]
    ?? tt("remediation_type_other", { type: r.gap.remediation_type });
  const badges: string[] = [];
  if (r.control.gate) badges.push(`<span class="badge gate">${escape(tt("gate_badge"))}</span>`);
  if (r.control.third_party_binding) badges.push(`<span class="badge binding">${escape(tt("binding_badge"))}</span>`);
  const reason = r.result?.open_reason;
  if (reason)
    badges.push(
      `<span class="badge reason-${reason === "confirmed_gap" ? "confirmed" : "unassessed"}">${escape(
        tt(reason === "confirmed_gap" ? "reason_confirmed" : "reason_unassessed"),
      )}</span>`,
    );
  const qCode = questionCode(r.control);
  const title = r.control.action_en ?? r.control.title_en;
  return `        <tr>
          <td class="rank">${displayRank ?? r.gap.rank}</td>
          <td class="points">+${fmtPoints(r.gap.points)}</td>
          <td class="action"><div class="action-title">${escape(title)}</div>${renderActionDetail(r.control, strings, tt)}${badges.length ? `<div class="badges">${badges.join(" ")}</div>` : ""}</td>
          <td>${escape(pillar)}</td>
          <td class="source"><code>${escape(qCode)}</code></td>
          <td class="effort">${r.gap.effort_days}<span class="unit">${escape(tt("days_unit"))}</span></td>
          <td class="rtype">${escape(remediationType)}</td>
        </tr>`;
}

function nestedStrings(strings: Strings, key: string): Record<string, string> {
  const v = (strings as Record<string, unknown>)[key];
  return v && typeof v === "object" ? (v as Record<string, string>) : {};
}

const STAGE_ORDER = ["plan_design", "prepare_input_data", "build_validate", "deploy_monitor"] as const;

function renderStageOverview(
  gaps: GapRow[],
  pack: FrameworkPack,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  strings: Strings,
): string {
  // Group by lifecycle stage (or "other"), preserving SDAIA's four-phase order,
  // then groups not in STAGE_ORDER (a CBUAE/EU pack) follow alphabetically.
  const groups = new Map<string, GapRow[]>();
  for (const g of gaps) {
    const key = g.control.lifecycle_stage ?? "other";
    const arr = groups.get(key) ?? [];
    arr.push(g);
    groups.set(key, arr);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    const ai = (STAGE_ORDER as readonly string[]).indexOf(a);
    const bi = (STAGE_ORDER as readonly string[]).indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });
  const rows = keys.map((key) => {
    const items = groups.get(key)!;
    const points = items.reduce((s, x) => s + x.gap.points, 0);
    const effort = items.reduce((s, x) => s + x.gap.effort_days, 0);
    const bindingOpen = items.filter((x) => x.control.third_party_binding).length;
    const stageLabel = key === "other" ? tt("lifecycle_other") : tt(lifecycleKey(key));
    return `        <tr>
          <td class="stage">${escape(stageLabel)}</td>
          <td class="num open">${items.length}</td>
          <td class="num">+${fmtPoints(points)}</td>
          <td class="num">${effort}</td>
          <td class="num binding">${bindingOpen}</td>
        </tr>`;
  }).join("\n");
  return `    <table class="overview">
      <thead><tr>
        <th>${escape(tt("stage_label"))}</th>
        <th>${escape(tt("stage_open"))}</th>
        <th>${escape(tt("stage_points"))}</th>
        <th>${escape(tt("stage_effort"))}</th>
        <th>${escape(tt("stage_binding"))}</th>
      </tr></thead>
      <tbody>
${rows}
      </tbody>
    </table>`;
}

function renderBindingCallout(
  tt: (path: string, vars?: Record<string, string | number>) => string,
  bindingTotalInPack: number,
  packControlTotal: number,
  bindingOpenCount: number,
): string {
  return `  <aside class="callout">
    <h2>${escape(tt("third_party_callout_title"))}</h2>
    <p>${escape(tt("third_party_callout_body", {
      bindingTotal: bindingTotalInPack,
      packTotal: packControlTotal,
      openBinding: bindingOpenCount,
    }))}</p>
  </aside>`;
}

function renderFooter(
  a: AssessmentResult,
  pack: FrameworkPack,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  shownN: number,
  totalGaps: number,
  weeks: number,
  projectedScore: number,
  draft: boolean,
): string {
  const statusText = draft ? tt("methodology_draft") : tt("methodology_reviewed");
  const topOf = tt("footer_top_of", { shown: Math.min(shownN, totalGaps), total: totalGaps });
  const fullPlan = tt("footer_full_plan", { projected: projectedScore, weeks });
  const methodology = tt("footer_methodology", { status: statusText });
  return `  <footer>
    <p>${escape(topOf)} · ${escape(fullPlan)}</p>
    <p>${escape(methodology)} · ${escape(tt("footer_confidential"))}</p>
  </footer>`;
}

function section(
  strings: Strings,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  headingKey: string,
  intro: string,
  body: string,
): string {
  return `  <section class="block">
    <h2>${escape(tt(headingKey))}</h2>
    <p class="intro">${escape(intro)}</p>
${body}
  </section>`;
}

function renderWatermark(
  tt: (path: string, vars?: Record<string, string | number>) => string,
): string {
  return `  <div class="watermark" aria-hidden="true"><span>${escape(tt("watermark"))}</span></div>`;
}

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, "Noto Sans", "Noto Naskh Arabic", sans-serif;
  color: #1a1a1a; background: #fff;
}
.report {
  max-width: 980px;
  margin: 0 auto;
  padding: 48px 56px 64px;
  position: relative;
}
[dir="rtl"] .report { text-align: right; }
h1 { font-size: 26px; margin: 0 0 12px; }
h2 { font-size: 18px; margin: 28px 0 8px; border-bottom: 2px solid #111; padding-bottom: 4px; }
h3 { font-size: 14px; margin: 0 0 4px; }
p { margin: 6px 0; }
p.intro { color: #555; font-size: 13px; margin-top: 0; }
.kv { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; font-size: 13px; }
.kv dt { color: #777; font-weight: 600; }
.kv dd { margin: 0; }
code { font: 12px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f3f3f3; padding: 1px 4px; border-radius: 3px; }

.score { margin: 20px 0 4px; }
.score-row { display: flex; align-items: baseline; gap: 16px; margin-bottom: 12px; }
.score-number { font-size: 56px; font-weight: 700; line-height: 1; letter-spacing: -1px; }
.score-max { font-size: 22px; color: #777; font-weight: 500; }
.zone-label { font-size: 16px; font-weight: 600; padding: 4px 10px; border-radius: 4px; }
.zone-label.zone-red { background: #fde7e7; color: #9a1f1f; }
.zone-label.zone-yellow { background: #fff3d6; color: #7a5500; }
.zone-label.zone-green { background: #ddf3dd; color: #15481a; }
.zone-bar { position: relative; height: 22px; border-radius: 4px; overflow: visible; background: #f3f3f3; margin-top: 6px; }
.zone-seg { position: absolute; top: 0; height: 22px; }
.zone-seg.red { background: #e35454; }
.zone-seg.yellow { background: #f0c419; }
.zone-seg.green { background: #4ea65a; }
.zone-marker { position: absolute; top: -6px; bottom: -6px; width: 4px; background: #111; transform: translateX(-2px); box-shadow: 0 0 0 2px #fff; border-radius: 2px; }
.zone-tick { position: absolute; top: 24px; font-size: 10px; color: #777; transform: translateX(-50%); }

.gate-banner {
  border: 1px solid #9a1f1f; background: #fde7e7; color: #5a1212;
  padding: 12px 16px; border-radius: 6px; margin: 18px 0;
}
.gate-banner h2 { border: 0; margin-top: 0; color: #5a1212; }
.gate-banner ul { margin: 6px 0 0; padding-inline-start: 18px; }
.gate-banner li { margin: 2px 0; }

.pillars { margin-top: 20px; }
.pillar-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
.pillar { border: 1px solid #e3e3e3; border-radius: 6px; padding: 10px 12px; background: #fafafa; }
.pillar header { display: flex; justify-content: space-between; align-items: baseline; }
.pillar-score { font-size: 18px; font-weight: 700; }
.pillar-bar { height: 6px; background: #ececec; border-radius: 3px; margin-top: 6px; overflow: hidden; }
.pillar-bar span { display: block; height: 100%; background: #4ea65a; }

.callout { border-inline-start: 4px solid #2b6cb0; background: #f0f6fc; padding: 10px 14px; margin: 16px 0; }
.callout h2 { border: 0; margin-top: 0; padding-bottom: 0; }

table.gaps, table.overview { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
table.gaps th, table.gaps td, table.overview th, table.overview td {
  text-align: start; padding: 6px 8px; border-bottom: 1px solid #ececec; vertical-align: top;
}
table.gaps thead th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #777; border-bottom: 2px solid #111; }
table.gaps td.rank { color: #777; width: 32px; }
table.gaps td.points { font-weight: 700; color: #2b6cb0; white-space: nowrap; }
table.gaps td.action .action-title { font-weight: 600; }
table.gaps td.action .action-detail { color: #555; font-size: 12px; margin-top: 2px; }
table.gaps td.action .badges { margin-top: 4px; }
table.gaps td.effort { white-space: nowrap; }
table.gaps .unit, table.overview .unit { color: #888; font-size: 11px; }
table.gaps td.source code { font-weight: 600; }
table.overview th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #777; }
table.overview td.num, table.overview th.num { text-align: end; width: 96px; }
table.overview td.binding { background: #f0f6fc; font-weight: 600; }

.badge { font-size: 10px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; padding: 2px 6px; border-radius: 3px; margin-inline-end: 4px; }
.badge.gate { background: #5a1212; color: #fff; }
.badge.binding { background: #2b6cb0; color: #fff; }
.badge.reason-confirmed { background: #7a3010; color: #fff; }
.badge.reason-unassessed { background: #eee; color: #555; }

p.coverage { margin: 6px 0 0; font-size: 12.5px; color: #666; }
p.self-declared { margin: 8px 0 0; font-size: 12.5px; color: #555; line-height: 1.5; }
.self-declared-label { font-weight: 600; color: #333; }
.tier-badge { display: inline-block; margin: 6px 0 0; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; background: #f3f3f3; color: #444; }
.not-scoreable .score-pending { font-size: 30px; font-weight: 700; color: #555; letter-spacing: -0.5px; }
.not-scoreable .pending-body { margin-top: 6px; font-size: 12.5px; color: #555; max-width: 68ch; }

/* score trajectory: now → gates closed → evidence declared → full plan */
.trajectory { margin-top: 22px; }
.traj { list-style: none; margin: 8px 0 0; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.traj-step { display: flex; flex-direction: column; gap: 6px; border-inline-start: 3px solid #e3e3e3; padding-inline-start: 10px; }
.traj-step.now { border-inline-start-color: #e35454; }
.traj-step.full { border-inline-start-color: #4ea65a; }
.traj-score { font-size: 26px; font-weight: 700; line-height: 1; }
.traj-track { height: 5px; background: #ececec; border-radius: 3px; overflow: hidden; }
.traj-fill { display: block; height: 100%; background: #2b6cb0; }
.traj-step.now .traj-fill { background: #e35454; }
.traj-step.full .traj-fill { background: #4ea65a; }
.traj-label { font-size: 11px; color: #777; text-transform: uppercase; letter-spacing: .04em; }

/* where to start: the three moves */
.start { margin-top: 24px; }
.steps { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 10px; }
.step { display: flex; gap: 12px; align-items: flex-start; border: 1px solid #e3e3e3; border-radius: 8px; padding: 12px 14px; background: #fafafa; }
.step.done { opacity: .62; }
.step-n { flex: 0 0 28px; height: 28px; border-radius: 50%; background: #111; color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 14px; }
.step.done .step-n { background: #4ea65a; }
.step-body h3 { font-size: 14px; margin: 2px 0 4px; }
.step-body p { margin: 0; color: #555; font-size: 12.5px; }

/* how your score works */
.how-scoring { border-inline-start: 4px solid #888; background: #f7f7f7; padding: 10px 14px; margin: 18px 0; }
.how-scoring h2 { border: 0; margin-top: 0; padding-bottom: 2px; font-size: 15px; }
.how-scoring p { margin: 0; color: #444; font-size: 12.5px; }

/* action cell: deliverable / done-when / owner */
table.gaps td.action .action-detail .ad { margin-top: 3px; font-size: 12px; color: #555; }
table.gaps td.action .action-detail .ad-k { display: inline-block; min-width: 78px; color: #999; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; font-size: 10px; }
table.gaps td.action .action-detail .ad-v { color: #444; }

.empty { color: #555; font-style: italic; }

footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #ddd; font-size: 12px; color: #555; }
footer p { margin: 4px 0; }

.watermark {
  position: fixed; top: 0; left: 0; right: 0; bottom: 0;
  display: flex; align-items: center; justify-content: center;
  pointer-events: none; z-index: 9999;
}
.watermark span {
  transform: rotate(-35deg);
  font-size: 60px; font-weight: 800; letter-spacing: 4px;
  color: rgba(180, 30, 30, 0.12);
  border: 6px solid rgba(180, 30, 30, 0.12); padding: 10px 30px; border-radius: 12px;
}

@media print {
  body { font-size: 11px; }
  .report { padding: 24px; max-width: none; }
  .zone-bar, .pillar-bar { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  h2 { page-break-after: avoid; }
  table.gaps, table.overview { page-break-inside: auto; }
  tr { page-break-inside: avoid; }
}
`;