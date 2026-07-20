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

import type { AssessmentResult, Control, FrameworkPack, Zone } from "@complyloop/shared";
import { RED_MAX, YELLOW_MAX } from "@complyloop/shared";
import { type Locale, type Strings, directionOf, loadStrings, t } from "./i18n.js";
import { lifecycleKey, questionCode } from "./question-code.js";

const PRIORITY_SHOWN = 10; // top-N detail rows in the report
const WORKDAYS_PER_WEEK = 5;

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
  const gapsWithControl = a.gap_plan.map((g) => {
    const control = byId.get(g.control)!;
    return { gap: g, control };
  });
  const totalGaps = a.gap_plan.length;
  const totalEffortDays = a.gap_plan.reduce((s, g) => s + g.effort_days, 0);
  const weeks = Math.ceil(totalEffortDays / WORKDAYS_PER_WEEK);
  const projectedScore = Math.min(100, a.score + a.gap_plan.reduce((s, g) => s + g.points, 0));

  const bindingOpenCount = gapsWithControl.filter((x) => x.control.third_party_binding).length;
  const bindingTotalInPack = pack.controls.filter((c) => c.third_party_binding).length;

  const draft = pack.status !== "reviewed";

  const head = renderHead(a, pack, strings, tt, dir, draft);
  const header = renderHeader(a, pack, strings, tt, draft);
  const zoneBar = renderZoneBar(a, strings, tt);
  const gateBanner = a.capped_by_gates.length > 0 ? renderGateBanner(a, byId, tt) : "";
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
${gateBanner}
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
  const zoneTextClass: Record<Zone, string> = {
    red: "zone-red",
    yellow: "zone-yellow",
    green: "zone-green",
  };
  // Marker at left: score% within a 0–100 track.
  const markerLeft = `${a.score}%`;
  return `  <section class="score">
    <div class="score-row">
      <span class="score-number">${a.score}<span class="score-max">${escape(tt("of_100"))}</span></span>
      <span class="zone-label ${zoneTextClass[a.zone]}">${escape(tt(`zone_label_${a.zone}` as "zone_label_green"))} · ${escape(zoneLabel[a.zone])}</span>
    </div>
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
  return `  <section class="gate-banner">
    <h2>${escape(tt("gate_banner_title"))}</h2>
    <p>${escape(tt("gate_banner_body"))}</p>
    <ul>
      ${rows}
    </ul>
  </section>`;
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
  const rows = gaps.filter((r) => r.control.third_party_binding)
    .slice(0, shown)
    .map((r) => renderGapRow(r, tt, strings))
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

function renderGapRow(
  r: GapRow,
  tt: (path: string, vars?: Record<string, string | number>) => string,
  strings: Strings,
): string {
  const pillar = pillarName(r.control.pillar, strings, tt);
  const remediationType =
    nestedStrings(strings, "remediation_type")[r.gap.remediation_type]
    ?? tt("remediation_type_other", { type: r.gap.remediation_type });
  const badges: string[] = [];
  if (r.control.gate) badges.push(`<span class="badge gate">${escape(tt("gate_badge"))}</span>`);
  if (r.control.third_party_binding) badges.push(`<span class="badge binding">${escape(tt("binding_badge"))}</span>`);
  const qCode = questionCode(r.control);
  const actionText = r.control.remediation_en || r.control.title_en;
  return `        <tr>
          <td class="rank">${r.gap.rank}</td>
          <td class="points">+${r.gap.points}</td>
          <td class="action"><div class="action-title">${escape(r.control.title_en)}</div><div class="action-detail">${escape(actionText)}</div>${badges.length ? `<div class="badges">${badges.join(" ")}</div>` : ""}</td>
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
          <td class="num">+${points}</td>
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