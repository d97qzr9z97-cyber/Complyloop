import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack, GATE_CAP } from "@complyloop/shared";
import { score, type EvidenceInput, type ScoreInput } from "../src/index.js";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../frameworks/sdaia/controls/sdaia-ethics.stub.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

const ASSESSED_AT = "2026-07-19T12:00:00.000Z";

/** All evidence bad: every detector fired, nothing answered, no documents. */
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

/** All evidence good: scans clean, intake satisfied, documents satisfied. */
const bestEvidence = (): EvidenceInput => ({
  detector_findings: {
    "unlogged-model-call": false,
    "pii-in-prompt": false,
    "unpinned-model": false,
    "no-eval-tests": false,
    "no-human-checkpoint": false,
    "missing-disclosure": false,
    "data-residency-signal": false,
    "no-kill-switch": false,
  },
  intake: { "Q-ACC-03": "satisfied", "Q-FAI-01": "satisfied" },
  documents: {
    "ai-governance-policy": "satisfied",
    "impact-assessment": "satisfied",
    "ai-system-inventory": "satisfied",
    "testing-record": "satisfied",
  },
});

const base = (evidence: EvidenceInput): ScoreInput => ({
  client: "acme-fintech",
  assessed_at: ASSESSED_AT,
  pack,
  profile: { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] },
  evidence,
});

describe("score — golden cases on the stub pack", () => {
  test("worst evidence lands in red and is capped by both gates", () => {
    const a = score(base(worstEvidence()));
    expect(a.zone).toBe("red");
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.capped_by_gates.sort()).toEqual(["SDAIA-ACC-01", "SDAIA-ACC-02"]);
    expect(a.gap_plan.length).toBeGreaterThan(0);
  });

  test("best evidence scores 100, green, no gaps", () => {
    const a = score(base(bestEvidence()));
    expect(a.score).toBe(100);
    expect(a.zone).toBe("green");
    expect(a.capped_by_gates).toEqual([]);
    expect(a.gap_plan).toEqual([]);
  });

  test("gates rank first in the gap plan (they unlock the cap)", () => {
    const a = score(base(worstEvidence()));
    const gateIds = new Set(["SDAIA-ACC-01", "SDAIA-ACC-02"]);
    expect(gateIds.has(a.gap_plan[0]!.control)).toBe(true);
    expect(gateIds.has(a.gap_plan[1]!.control)).toBe(true);
  });

  test("clearing the gates lifts the cap", () => {
    const ev = worstEvidence();
    ev.documents["ai-governance-policy"] = "satisfied";
    ev.documents["impact-assessment"] = "satisfied";
    const a = score(base(ev));
    expect(a.capped_by_gates).toEqual([]);
  });
});

describe("score — properties", () => {
  test("monotonicity: closing any control never lowers the score", () => {
    const ev = worstEvidence();
    let prev = score(base(ev)).score;
    const steps: (() => void)[] = [
      () => (ev.documents["ai-governance-policy"] = "satisfied"),
      () => (ev.documents["impact-assessment"] = "satisfied"),
      () => (ev.detector_findings["unlogged-model-call"] = false),
      () => (ev.detector_findings["pii-in-prompt"] = false),
      () => (ev.intake["Q-ACC-03"] = "satisfied"),
      () => (ev.detector_findings["unpinned-model"] = false),
      () => (ev.intake["Q-FAI-01"] = "satisfied"),
      () => (ev.detector_findings["no-eval-tests"] = false),
      () => (ev.detector_findings["no-human-checkpoint"] = false),
      () => (ev.detector_findings["missing-disclosure"] = false),
      () => (ev.detector_findings["data-residency-signal"] = false),
      () => (ev.detector_findings["no-kill-switch"] = false),
    ];
    for (const apply of steps) {
      apply();
      const next = score(base(ev)).score;
      expect(next).toBeGreaterThanOrEqual(prev);
      prev = next;
    }
    expect(prev).toBe(100);
  });

  test("N/A controls do not dilute: minimal-tier client skips high-only controls", () => {
    const a = score({
      ...base(bestEvidence()),
      profile: { risk_tier: "minimal", system_kinds: ["llm_api"] },
    });
    const impactAssessment = a.controls.find((c) => c.id === "SDAIA-ACC-02")!;
    expect(impactAssessment.state).toBe("not_applicable");
    expect(a.score).toBe(100);
  });

  test("missing evidence never grants satisfaction (unscanned scan control is open)", () => {
    const ev = bestEvidence();
    delete ev.detector_findings["unlogged-model-call"];
    const a = score(base(ev));
    expect(a.controls.find((c) => c.id === "SDAIA-REL-01")!.state).toBe("open");
  });

  test("partial document evidence earns half weight — and a partial gate still caps", () => {
    const evPartial = bestEvidence();
    evPartial.documents["impact-assessment"] = "partial";
    const a = score(base(evPartial));
    expect(a.score).toBeLessThan(100);
    expect(a.score).toBeGreaterThan(score(base(worstEvidence())).score);
    expect(a.capped_by_gates).toEqual(["SDAIA-ACC-02"]); // partial ≠ satisfied for a gate
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.controls.find((c) => c.id === "SDAIA-ACC-02")!.state).toBe("partial");
  });

  test("determinism: same input, same output", () => {
    expect(score(base(worstEvidence()))).toEqual(score(base(worstEvidence())));
  });

  test("output always validates against the AssessmentResult schema", () => {
    // score() parses through the schema internally; reaching here means it passed
    const a = score(base(worstEvidence()));
    expect(a.pack).toBe("sdaia-ethics@2025.1");
  });
});
