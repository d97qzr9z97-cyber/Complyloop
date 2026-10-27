import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack, GATE_CAP } from "@complyloop/shared";
import { score, type EvidenceInput } from "@complyloop/scoring";
import { PANEL_WIDTH, justify, padTo, renderScorecard, visibleWidth } from "../src/ui/scorecard.js";
import { stripAnsi } from "../src/ui/theme.js";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../frameworks/sdaia/controls/sdaia-ethics.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

const worstEvidence = (): EvidenceInput => ({
  detector_findings: {
    "unlogged-model-call": true,
    "pii-in-prompt": true,
    "unpinned-model": true,
    "no-eval-tests": true,
    "no-human-checkpoint": true,
    "missing-disclosure": true,
    "data-residency-signal": true,
    "no-kill-switch": true,
  },
  intake: {},
  documents: {},
});

const assessment = score({
  client: "acme-fintech",
  assessed_at: "2026-07-19T13:00:00.000Z",
  pack,
  profile: { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] },
  evidence: worstEvidence(),
});

/** Worst evidence assesses only the 9 scan-touched controls, so it is below the
 *  coverage threshold and legitimately renders "not yet scoreable". For the
 *  assertions that are ABOUT the score and zone, answer everything badly
 *  instead: fully assessed, everything failing → a real, scoreable 0/100. */
const fullyAssessed = score({
  client: "acme-fintech",
  assessed_at: "2026-07-19T13:00:00.000Z",
  pack,
  profile: { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] },
  evidence: {
    ...worstEvidence(),
    intake: Object.fromEntries(
      pack.controls.flatMap((c) => c.satisfied_by.intake_questions).map((q) => [q, "open" as const]),
    ),
    documents: Object.fromEntries(
      pack.controls.flatMap((c) => c.satisfied_by.artifact_types).map((a) => [a, "open" as const]),
    ),
  },
});

describe("renderScorecard — terminal mirror of the HTML report (§5 1.6)", () => {
  test("renders headline score, zone bar with marker, and zone label", () => {
    const out = stripAnsi(renderScorecard(fullyAssessed, pack, { plain: true }));
    expect(out).toContain(`${fullyAssessed.score}/100`);
    expect(out).toContain("RED");
    expect(out).toContain("not tender-ready");
    // zone ticks 49 / 79 from the bar
    expect(out).toContain("49");
    expect(out).toContain("79");
  });

  test("renders gate banner with SDAIA question codes (PD.3, PD.14), not internal ids", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    const banner = out.split("\n").find((l) => l.includes("Open gate controls"))!;
    expect(banner).toBeDefined();
    // raw score is 0 here, so the 49 cap clamps nothing — the banner must not
    // claim it is capping, only that it blocks rising above 49
    expect(banner).toContain("cannot exceed 49");
    expect(banner).not.toContain("cap the score at 49");
    expect(out).toContain("PD.3");
    expect(out).toContain("PD.14");
    expect(out).not.toMatch(/\bSDAIA-PD-03\b/);
    expect(GATE_CAP).toBe(49); // banner is gated on capped_by_gates; assertion sanity
  });

  test("renders one pillar line per pack.pillars entry (derived, not hardcoded)", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    for (const pillar of pack.pillars) {
      expect(out).toContain(pillar.replace(/_/g, " "));
    }
  });

  test("top-5 gaps carry +pts, SDAIA question code, effort days, remediation type, badges", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    expect(out).toContain(`Top 5 of ${assessment.gap_plan.length} gaps`);
    // gates rank first
    const firstLines = out.split("\n").filter((l) => /\+[\d.]+pts/.test(l)).slice(0, 2);
    expect(firstLines[0]).toContain("PD.3");
    expect(firstLines[1]).toContain("PD.14");
    // a third-party binding control carries a 3P badge (now alongside a
    // confirmed/unassessed reason tag inside the same bracket group)
    expect(out).toMatch(/\b3P\b/);
    // effort and remediation columns present
    expect(out).toContain("document");
    expect(out).toMatch(/~\d+(\.\d+)?d/);
  });

  test("footer projects the final score and weeks for the full plan", () => {
    const out = stripAnsi(renderScorecard(fullyAssessed, pack, { plain: true }));
    const totalEffort = fullyAssessed.gap_plan.reduce((s, g) => s + g.effort_days, 0);
    const weeks = Math.ceil(totalEffort / 5);
    const projected = Math.min(100, Math.round(fullyAssessed.raw_score + fullyAssessed.gap_plan.reduce((s, g) => s + g.points, 0)));
    expect(out).toContain(`reaches ${projected}/100 in ~${weeks} week`);
    expect(out).toContain("methodology DRAFT");
    expect(out).toContain("Client-confidential");
  });

  test("draft watermark/mark shows only when pack.status !== 'reviewed' (fail safe)", () => {
    const outDraft = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    expect(outDraft).toContain("methodology DRAFT");
    const reviewedPack: typeof pack = {
      ...pack,
      status: "reviewed" as const,
      controls: pack.controls.map((c) => ({ ...c, status: "reviewed" as const })),
    };
    const outReviewed = stripAnsi(renderScorecard(assessment, reviewedPack, { plain: true }));
    expect(outReviewed).not.toContain("methodology DRAFT");
    expect(outReviewed).toContain("methodology reviewed");
  });

  test("determinism: same input renders byte-identical output twice", () => {
    const a = renderScorecard(assessment, pack, { plain: true });
    const b = renderScorecard(assessment, pack, { plain: true });
    expect(a).toBe(b);
  });

  test("language discipline (§8.1): never 'compliant'", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    expect(out.toLowerCase()).not.toContain("compliant");
  });

  test("golden snapshot (plain)", () => {
    expect(renderScorecard(assessment, pack, { plain: true })).toMatchSnapshot();
  });

  // Regression: the gauge panel padded on `String.length`, which counts ANSI
  // escape bytes. The plain snapshot stayed green (uniformly off by one)
  // while the colored box — the only version a TTY user ever sees — came out
  // ragged at 48/39/49/40 columns against a 50-column border. Width math must
  // run on visible columns, so both modes are pinned here.
  describe("gauge panel box alignment", () => {
    const boxRows = (s: string): string[] =>
      stripAnsi(s)
        .split("\n")
        .filter((l) => /^[│╭╰]/.test(l));

    test("every box row is the same visible width as its border", () => {
      // Both panel modes: the scoreable one, and the "not yet scoreable" one
      // whose lines differ (no zone row, a coverage row, a draft caption).
      for (const a of [assessment, fullyAssessed]) {
        const rows = boxRows(renderScorecard(a, pack, { plain: true }));
        expect(rows.length).toBeGreaterThanOrEqual(3); // top + content + bottom
        const widths = new Set(rows.map((r) => [...r].length));
        expect([...widths], `panel widths for score ${a.score}`).toHaveLength(1);
      }
    });

    test("box corners and edges are well-formed", () => {
      const rows = boxRows(renderScorecard(assessment, pack, { plain: true }));
      expect(rows.at(0)).toMatch(/^╭─+╮$/);
      expect(rows.at(-1)).toMatch(/^╰─+╯$/);
      for (const row of rows.slice(1, -1)) expect(row).toMatch(/^│ .* │$/);
    });

    test("the score is flush to the right edge of the panel", () => {
      const rows = boxRows(renderScorecard(fullyAssessed, pack, { plain: true }));
      const scoreRow = rows.find((r) => r.includes("Readiness score"));
      expect(scoreRow).toBeDefined();
      expect(scoreRow).toMatch(new RegExp(`${fullyAssessed.score} / 100 │$`));
    });

    // picocolors no-ops under a non-TTY runner, so rendering can't produce
    // escapes here. Drive the width helpers directly with literal ANSI — this
    // is the assertion that actually pins the colored-mode regression.
    describe("width math ignores ANSI escapes", () => {
      const RED = "\x1b[31m";
      const RESET = "\x1b[39m";
      const painted = `${RED}●${RESET} RED`;

      test("visibleWidth counts columns, not escape bytes", () => {
        expect(visibleWidth(painted)).toBe(5); // "● RED"
        expect(painted.length).toBeGreaterThan(5); // the trap the old code fell into
      });

      test("padTo fills to PANEL_WIDTH visible columns regardless of color", () => {
        expect(visibleWidth(padTo(painted))).toBe(PANEL_WIDTH);
        expect(visibleWidth(padTo("● RED"))).toBe(PANEL_WIDTH);
        // colored and plain rows land on identical visible width
        expect(visibleWidth(padTo(painted))).toBe(visibleWidth(padTo("● RED")));
      });

      test("padTo never truncates content that already exceeds the width", () => {
        const long = "x".repeat(PANEL_WIDTH + 10);
        expect(padTo(long)).toBe(long);
      });

      test("justify puts both ends inside PANEL_WIDTH with color applied", () => {
        const row = justify(`${RED}Readiness score${RESET}`, `${RED}0 / 100${RESET}`);
        expect(visibleWidth(row)).toBe(PANEL_WIDTH);
        expect(stripAnsi(row).startsWith("Readiness score")).toBe(true);
        expect(stripAnsi(row).endsWith("0 / 100")).toBe(true);
      });
    });
  });
});
describe("self-declared score in the gauge panel", () => {
  /** The terminal half of PLAN §0.5 item 3. Declarations resolve to `partial`,
   * so a client holding every document still reads red; the panel shows what
   * they claimed beside what is evidenced, and never lets the claim be the
   * headline or the zone. */
  // The fixture scores off worst-case evidence, so it sits below the coverage
  // threshold and the panel withholds every number. Force it scoreable — this
  // suite is about the second number, not about coverage gating.
  const withClaim = (score: number, claimed: number | undefined) => ({
    ...assessment,
    score,
    ...(claimed !== undefined && { self_declared_score: claimed }),
    zone: "red" as const,
    coverage: { ...assessment.coverage!, scoreable: true },
  });

  test("shows the claimed number and the gap when it exceeds the evidenced score", () => {
    const out = renderScorecard(withClaim(48, 94), pack, { plain: true });
    expect(out).toContain("self-declared 94 / 100");
    expect(out).toContain("46 pts unverified");
  });

  test("stays silent when the client has claimed nothing extra", () => {
    expect(renderScorecard(withClaim(48, 48), pack, { plain: true })).not.toContain("self-declared");
    expect(renderScorecard(withClaim(48, undefined), pack, { plain: true })).not.toContain(
      "self-declared",
    );
  });

  test("the headline and zone still follow the evidenced score", () => {
    const out = renderScorecard(withClaim(48, 94), pack, { plain: true });
    expect(out).toContain("48 / 100");
    expect(out).toContain("RED");
    expect(out).not.toContain("GREEN");
  });

  test("panel rows stay inside the box with the extra line (ANSI-aware width, §0.3.9)", () => {
    const colored = renderScorecard(withClaim(48, 94), pack, { plain: false });
    const widths = colored
      .split("\n")
      .filter((l) => l.includes("│"))
      .map((l) => visibleWidth(l));
    expect(new Set(widths).size).toBe(1);
  });
});
