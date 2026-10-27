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
import { GATE_CAP, RED_MAX, YELLOW_MAX } from "@complyloop/shared";
import { questionCode } from "@complyloop/report";
import { bold, color, dim, stripAnsi, supportsColor, zone as zoneColor } from "./theme.js";

/** Scoped on purpose: the tier describes the DOCUMENT evidence, not the
 *  headline. Dropping the prefix would badge a mostly-detector-derived score as
 *  "model-verified" — see `deriveVerificationTier` in @complyloop/scoring. */
const TIER_LABEL: Record<string, string> = {
  "self-declared": "documents: self-declared",
  "model-verified": "documents: model-verified",
  "human-attested": "documents: human-attested",
};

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

/** Show a headline number only when enough has actually been assessed to make
 *  one mean something. Assessments produced before `coverage` existed carry no
 *  field, and keep the old behaviour. */
function isScoreable(a: AssessmentResult): boolean {
  return a.coverage?.scoreable ?? true;
}

/** True only when the gate cap is actually holding the score down.
 *
 *  `capped_by_gates` is populated whenever a gate is open, which is not the
 *  same thing: with a raw score of 0 the 49 cap clamps nothing, and saying
 *  "capped at 49" there tells the client the gates are what is holding them
 *  back when the real answer is that almost nothing has been assessed. */
function capBinds(a: AssessmentResult): boolean {
  return a.capped_by_gates.length > 0 && a.raw_score > GATE_CAP;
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
  // The zone bar plots a score on a red/yellow/green track — with nothing
  // assessed there is no position to plot, so it is omitted rather than
  // parked at 0 where it reads as a failing grade.
  if (isScoreable(a)) lines.push(renderZoneBar(a, colored));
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
  const scoreable = isScoreable(a);
  // Below the coverage threshold there is no score to show — only an absence of
  // measurement. Printing "0 / 100" there states a verdict we have not earned.
  const scoreStr = scoreable ? `${a.score} / 100` : "not yet scoreable";
  const label = scoreable ? "Readiness score" : "Readiness";

  const capLine = capBinds(a)
    ? `capped at ${GATE_CAP} by ${a.capped_by_gates.length} open gate${a.capped_by_gates.length === 1 ? "" : "s"}`
    : draft
      // 46 columns max — PANEL_WIDTH. The previous wording was 47 and rendered
      // the box one column ragged; it only surfaced once this line started
      // appearing in place of a (shorter) binding-cap line.
      ? "methodology DRAFT — not yet human-reviewed"
      : "";

  const coverageLine = a.coverage
    ? `${a.coverage.assessed_controls} of ${a.coverage.applicable_controls} controls assessed (${Math.round(a.coverage.assessed_weight_share * 100)}% of weight)`
    : "";

  // What the client's own declarations add up to, beside what is evidenced.
  // Shown only when it differs, and never as the headline — a declared document
  // counts half until someone reads it, and a claim is not a zone (§8.1).
  const claimed = a.self_declared_score;
  const selfDeclaredLine =
    scoreable && claimed !== undefined && claimed > a.score
      // Must fit PANEL_WIDTH (46) — padTo pads but never truncates, so a
      // longer string renders the box ragged (§0.3.9).
      ? `self-declared ${claimed} / 100 · ${claimed - a.score} pts unverified`
      : "";

  const inner: string[] = [
    scoreable
      ? justify(paint(bold, label), paint((s) => bold(zoneColor[a.zone](s)), scoreStr))
      : justify(paint(bold, label), paint(dim, scoreStr)),
    ...(scoreable
      ? [padTo(`${paint(zoneColor[a.zone], "●")} ${a.zone.toUpperCase()} · ${ZONE_LABEL[a.zone]}`)]
      : []),
    // Its own line, not appended to the zone line: "● RED · not tender-ready ·
    // documents: model-verified" is 52 visible columns and padTo pads without
    // truncating, so it rendered the box ragged (§0.3.11).
    ...(scoreable && a.verification_tier
      ? [padTo(paint(dim, TIER_LABEL[a.verification_tier] ?? a.verification_tier))]
      : []),
    ...(coverageLine ? [padTo(paint(dim, coverageLine))] : []),
    ...(selfDeclaredLine ? [padTo(paint(dim, selfDeclaredLine))] : []),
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
  // Word it by what is actually true: a cap that is not clamping anything is
  // still a blocker to clear, but it is not the reason the score is where it is.
  const headline = capBinds(a)
    ? `⚠ Open gate controls cap the score at ${GATE_CAP}`
    : `⚠ Open gate controls — the score cannot exceed ${GATE_CAP} until these close`;
  const head = colored ? zoneColor.red(bold(headline)) : headline;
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
  // Count a code finding by whether a DETECTOR backs the control, not by its
  // `evidence_source` label. Since artifact-first (§0.5) the five hybrid
  // controls are labelled `document` while still carrying a detector, so
  // reading the label under-reported real code findings by five.
  const confirmedCode = a.controls.filter(
    (c) =>
      c.open_reason === "confirmed_gap" &&
      (byId.get(c.id)?.satisfied_by.detectors.length ?? 0) > 0,
  ).length;
  const head = bold("What to do first");
  const rows = [
    `  ${color.cyan("1.")} Tell us which documents you already hold — ${bold(String(unassessed))} requirements are not reviewed yet`,
    // Phrased as the standing rule, not a claim about today's number: with a
    // raw score under 49 the cap is not what is holding anything down.
    `  ${color.cyan("2.")} Address ${bold(String(gates))} critical requirement${gates === 1 ? "" : "s"} — the readiness indicator cannot exceed ${GATE_CAP} until they are addressed`,
    `  ${color.cyan("3.")} Resolve ${bold(String(confirmedCode))} confirmed project issue${confirmedCode === 1 ? "" : "s"} from the review`,
  ];
  const out = `${head}\n${rows.join("\n")}`;
  return colored ? out : stripAnsi(out);
}

function renderPillars(a: AssessmentResult, pack: FrameworkPack, colored: boolean): string {
  const head = bold("Assessment areas");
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
