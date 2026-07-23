/** §0 UX — terminal scorecard. A pure function that renders an
 *  `AssessmentResult` (+ pack) into a multi-line string mirroring the HTML
 *  report's layout (§5 1.6): brand header → readiness score + zone bar with
 *  score marker → gate banner → pillar mini-bars → top-N gaps with SDAIA
 *  question codes + badges → footer.
 *
 * Colors via `picocolors` (auto-strips under non-TTY/NO_COLOR). Determinism
 * (§8.6): reads from the result; never `new Date()`. A snapshot test pins
 * the plain-text shape on a fixture.
 *
 * `renderTeaser` (the original single-line teaser) stays as the plain-text
 * fallback for `--plain`/tests; the scorecard is the pretty default. */

import type { AssessmentResult, Control, FrameworkPack, Zone } from "@complyloop/shared";
import { RED_MAX, YELLOW_MAX } from "@complyloop/shared";
import { questionCode } from "@complyloop/report";
import { bold, color, dim, stripAnsi, supportsColor, zone as zoneColor } from "./theme.js";

const ZONE_LABEL: Record<Zone, string> = {
  red: "not tender-ready",
  yellow: "conditional",
  green: "evidence-ready",
};

const TOP_N = 5;

/** Fractional points → one decimal, trailing ".0" dropped (see report layout). */
function fmtPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export interface ScorecardOptions {
  /** force plain text even on a TTY (the `--plain` flag) */
  plain?: boolean;
}

export function renderScorecard(
  a: AssessmentResult,
  pack: FrameworkPack,
  opts: ScorecardOptions = {},
): string {
  const colored = (opts.plain === true ? false : supportsColor);
  const byId = new Map<string, Control>(pack.controls.map((c) => [c.id, c]));
  const draft = pack.status !== "reviewed";

  const lines: string[] = [];
  // Rich gauge panel: big box-drawn score + zone + cap note. Acts as the
  // headline visualization; the zone bar and pillars sit below it.
  lines.push(renderGaugePanel(a, draft, colored));
  lines.push("");
  lines.push(renderZoneBar(a, colored));
  if (a.capped_by_gates.length > 0) lines.push(renderGateBanner(a, byId, colored));
  if (a.gap_plan.length > 0) {
    lines.push("");
    lines.push(renderStartHint(a, byId, colored));
  }
  lines.push("");
  lines.push(renderPillars(a, pack, colored));
  if (a.gap_plan.length > 0) {
    lines.push("");
    lines.push(renderGaps(a, pack, colored));
  }
  lines.push("");
  lines.push(renderFooter(a, draft, colored));
  return lines.join("\n");
}

/** Big box-drawn headline panel — the visual punch above the zone bar.
 *  Layout (PANEL_WIDTH content columns between the ` │` gutters):
 *    ╭────────────────────────────────────────────────╮
 *    │ Readiness score                       19 / 100 │
 *    │ ● RED · not tender-ready                       │
 *    │ capped by 2 open gates                         │
 *    │ sdaia-ethics@2025.2                            │
 *    ╰────────────────────────────────────────────────╯
 *
 *  Width math runs on VISIBLE columns, never on `String.length` — color
 *  helpers inject ANSI escapes whose bytes must not count as padding, or
 *  the colored box (what every TTY user sees) comes out ragged while the
 *  plain snapshot stays green. `boxWidths` in the tests pins both modes.
 */
const PANEL_WIDTH = 46;

function renderGaugePanel(a: AssessmentResult, draft: boolean, colored: boolean): string {
  const paint = (fn: (s: string) => string, s: string) => (colored ? fn(s) : s);
  const scoreStr = `${a.score} / 100`;
  const label = "Readiness score";

  const capLine =
    a.capped_by_gates.length > 0
      ? `capped by ${a.capped_by_gates.length} open gate${a.capped_by_gates.length === 1 ? "" : "s"}`
      : draft
        ? "methodology DRAFT — pack not yet human-reviewed"
        : "";

  const inner: string[] = [
    justify(paint(bold, label), paint((s) => bold(zoneColor[a.zone](s)), scoreStr)),
    padTo(`${paint(zoneColor[a.zone], "●")} ${a.zone.toUpperCase()} · ${ZONE_LABEL[a.zone]}`),
    ...(capLine ? [padTo(capLine)] : []),
    padTo(paint(dim, a.pack)),
  ];

  const rule = "─".repeat(PANEL_WIDTH + 2);
  const top = paint(color.blue, `╭${rule}╮`);
  const bot = paint(color.blue, `╰${rule}╯`);
  const edge = paint(color.blue, "│");
  return [top, ...inner.map((r) => `${edge} ${r} ${edge}`), bot].join("\n");
}

/** Visible column count — ANSI escapes occupy no columns. Exported because
 *  a non-TTY test runner makes picocolors a no-op, so the escape-aware
 *  padding is only assertable by driving these helpers directly. */
export function visibleWidth(s: string): number {
  return [...stripAnsi(s)].length;
}

/** Right-pad to PANEL_WIDTH visible columns. */
export function padTo(s: string): string {
  return s + " ".repeat(Math.max(0, PANEL_WIDTH - visibleWidth(s)));
}

/** Left text, right text, flush to the panel's two edges. */
export function justify(left: string, right: string): string {
  const gap = Math.max(1, PANEL_WIDTH - visibleWidth(left) - visibleWidth(right));
  return `${left}${" ".repeat(gap)}${right}`;
}

export { PANEL_WIDTH };

function renderZoneBar(a: AssessmentResult, colored: boolean): string {
  // 40-cell track: red fills RED_MAX/100%, yellow fills (79-49)%, green (100-79)%.
  // Two-line layout: a pointer ▲ above the colored blocks, with score/zone below.
  const width = 40;
  const rW = Math.round((RED_MAX / 100) * width);
  const yW = Math.round(((YELLOW_MAX - RED_MAX) / 100) * width);
  const gW = width - rW - yW;
  const blocks = colored
    ? `${zoneColor.red("█".repeat(rW))}${zoneColor.yellow("█".repeat(yW))}${zoneColor.green("█".repeat(gW))}`
    : "█".repeat(width);
  const mark = Math.max(0, Math.min(width - 1, Math.round((a.score / 100) * width) - 1));
  const pointer = `${" ".repeat(mark)}${color.inverse("▲")}`;
  const label = `${bold(`${a.score}`)}/100 ${zoneColor[a.zone](`${a.zone.toUpperCase()} · ${ZONE_LABEL[a.zone]}`)}`;
  const ticks = `${dim("0")}${" ".repeat(rW - 2)}${dim("49")}${" ".repeat(yW - 3)}${dim("79")} ${dim("100")}`;
  const out = [pointer, blocks, ticks, label].join("\n");
  return colored ? out : stripAnsi(out);
}

function renderGateBanner(
  a: AssessmentResult,
  byId: Map<string, Control>,
  colored: boolean,
): string {
  const head = colored ? zoneColor.red(bold("⚠ Open gate controls cap the score at 49")) : "⚠ Open gate controls cap the score at 49";
  const rows = a.capped_by_gates.map((id) => {
    const c = byId.get(id);
    const code = c ? questionCode(c) : id;
    return `  ${color.red(code.padEnd(6))} ${dim(c?.title_en ?? id)}`;
  });
  const out = colored ? `${head}\n${rows.join("\n")}` : stripAnsi(`${head}\n${rows.join("\n")}`);
  return out;
}

/** The three moves, in order of leverage — mirrors the HTML report's
 *  "Where to start". Reads open_reason so it can say how many gaps are merely
 *  unassessed (answer the intake) vs. confirmed in code (fix them). */
function renderStartHint(
  a: AssessmentResult,
  byId: Map<string, Control>,
  colored: boolean,
): string {
  const unassessed = a.controls.filter((c) => c.open_reason === "unassessed").length;
  const gates = a.capped_by_gates.length;
  const confirmedCode = a.controls.filter(
    (c) => c.open_reason === "confirmed_gap" && byId.get(c.id)?.evidence_source === "scan",
  ).length;
  const head = bold("Where to start");
  const rows = [
    `  ${color.cyan("1.")} Answer the intake — ${bold(String(unassessed))} controls are unassessed, not failed`,
    `  ${color.cyan("2.")} Close ${bold(String(gates))} open gate${gates === 1 ? "" : "s"} — they cap the score at 49`,
    `  ${color.cyan("3.")} Fix ${bold(String(confirmedCode))} confirmed code finding${confirmedCode === 1 ? "" : "s"} from the scan`,
  ];
  const out = `${head}\n${rows.join("\n")}`;
  return colored ? out : stripAnsi(out);
}

function renderPillars(a: AssessmentResult, pack: FrameworkPack, colored: boolean): string {
  const head = bold("Pillars");
  const rows = a.pillars.map((p) => {
    const width = 24;
    const filled = Math.round((p.score / 100) * width);
    const bar = colored
      ? `${zoneColor.green("▇".repeat(filled))}${dim("·".repeat(width - filled))} ${bold(`${p.score}`.padStart(3))}${dim("/100")}`
      : `${"▇".repeat(filled)}${"·".repeat(width - filled)} ${`${p.score}`.padStart(3)}/100`;
    return `  ${bar}  ${dim(pillarLabel(p.pillar, pack))}`;
  });
  return colored ? `${head}\n${rows.join("\n")}` : stripAnsi(`${head}\n${rows.join("\n")}`);
}

function pillarLabel(pillar: string, _pack: FrameworkPack): string {
  // Display the raw pillar id in the terminal; Arabic display names live in
  // the report package (renderHtml). Keep the CLI minimal here.
  return pillar.replace(/_/g, " ");
}

const GAP_TITLE_MAX = 68;

function renderGaps(a: AssessmentResult, pack: FrameworkPack, colored: boolean): string {
  const byId = new Map<string, Control>(pack.controls.map((c) => [c.id, c]));
  const reasonById = new Map(a.controls.map((c) => [c.id, c.open_reason]));
  const head = bold(`Top ${Math.min(TOP_N, a.gap_plan.length)} of ${a.gap_plan.length} gaps`);
  const rows = a.gap_plan.slice(0, TOP_N).map((g) => {
    const c = byId.get(g.control)!;
    const code = questionCode(c);
    const badges: string[] = [];
    if (c.gate) badges.push(colored ? zoneColor.red("GATE") : "GATE");
    if (c.third_party_binding) badges.push(colored ? color.blue("3P") : "3P");
    const reason = reasonById.get(g.control);
    if (reason) badges.push(dim(reason === "confirmed_gap" ? "confirmed" : "unassessed"));
    const badge = badges.length ? ` ${dim("[" + badges.join(" ") + "]")}` : "";
    const ptsStr = `+${fmtPoints(g.points)}pts`.padEnd(7);
    const codeStr = color.cyan(code.padEnd(7));
    const eff = `~${g.effort_days}d`.padStart(7);
    const rtype = g.remediation_type.padEnd(8);
    // The imperative action, not the checklist question — plus who owns it.
    const action = c.action_en ?? c.title_en;
    const title = action.length > GAP_TITLE_MAX ? action.slice(0, GAP_TITLE_MAX - 1) + "…" : action;
    const owner = c.owner_role ? ` ${dim("· owner: " + c.owner_role.replace(/_/g, " "))}` : "";
    const row = `${ptsStr} ${codeStr} ${eff} ${rtype}${badge}\n        ${title}${owner}`;
    return colored ? row : stripAnsi(row);
  });
  return colored ? `${head}\n${rows.join("\n")}` : stripAnsi(`${head}\n${rows.join("\n")}`);
}

function renderFooter(a: AssessmentResult, draft: boolean, colored: boolean): string {
  const totalEffort = a.gap_plan.reduce((s, g) => s + g.effort_days, 0);
  const weeks = Math.ceil(totalEffort / 5);
  // Project off raw_score (see report layout): the complete plan reaches 100.
  const projected = Math.min(
    100,
    Math.round(a.raw_score + a.gap_plan.reduce((s, g) => s + g.points, 0)),
  );
  const footerLine = `Full plan reaches ${projected}/100 in ~${weeks} week${weeks === 1 ? "" : "s"}`;
  const method = draft ? "pack status: methodology DRAFT" : "pack status: methodology reviewed";
  const confidential = "Client-confidential — handle per engagement letter";
  const out = `${dim(footerLine)}\n${dim(method)} · ${dim(confidential)}`;
  return colored ? out : stripAnsi(out);
}