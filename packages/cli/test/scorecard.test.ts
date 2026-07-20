import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack, GATE_CAP } from "@complyloop/shared";
import { score, type EvidenceInput } from "@complyloop/scoring";
import { renderScorecard } from "../src/ui/scorecard.js";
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

describe("renderScorecard — terminal mirror of the HTML report (§5 1.6)", () => {
  test("renders headline score, zone bar with marker, and zone label", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    expect(out).toContain(`${assessment.score}/100`);
    expect(out).toContain("RED");
    expect(out).toContain("not tender-ready");
    // zone ticks 49 / 79 from the bar
    expect(out).toContain("49");
    expect(out).toContain("79");
  });

  test("renders gate banner with SDAIA question codes (PD.3, PD.14), not internal ids", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    expect(out).toContain("cap the score at 49");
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
    const firstLines = out.split("\n").filter((l) => /\+\d+pts/.test(l)).slice(0, 2);
    expect(firstLines[0]).toContain("PD.3");
    expect(firstLines[1]).toContain("PD.14");
    // a third-party binding control carries 3P
    expect(out).toMatch(/\[3P\]|\[GATE 3P\]/);
    // effort and remediation columns present
    expect(out).toContain("document");
    expect(out).toMatch(/~\d+(\.\d+)?d/);
  });

  test("footer projects the final score and weeks for the full plan", () => {
    const out = stripAnsi(renderScorecard(assessment, pack, { plain: true }));
    const totalEffort = assessment.gap_plan.reduce((s, g) => s + g.effort_days, 0);
    const weeks = Math.ceil(totalEffort / 5);
    const projected = Math.min(100, assessment.score + assessment.gap_plan.reduce((s, g) => s + g.points, 0));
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
});