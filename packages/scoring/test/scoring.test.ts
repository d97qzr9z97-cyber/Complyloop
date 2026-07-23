import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack, GATE_CAP } from "@complyloop/shared";
import { score, type EvidenceInput, type ScoreInput } from "../src/index.js";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../frameworks/sdaia/controls/sdaia-ethics.json",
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
  intake: Object.fromEntries(
    pack.controls.filter((c) => c.evidence_source === "intake")
      .map((c) => [c.satisfied_by.intake_questions[0]!, "satisfied" as const]),
  ),
  documents: Object.fromEntries(
    pack.controls.flatMap((c) => c.satisfied_by.artifact_types).map((a) => [a, "satisfied" as const]),
  ),
});

const base = (evidence: EvidenceInput): ScoreInput => ({
  client: "acme-fintech",
  assessed_at: ASSESSED_AT,
  pack,
  profile: { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] },
  evidence,
});

describe("score — golden cases on the SDAIA checklist pack", () => {
  test("worst evidence lands in red and is capped by both gates", () => {
    const a = score(base(worstEvidence()));
    expect(a.zone).toBe("red");
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.capped_by_gates.sort()).toEqual(["SDAIA-PD-03", "SDAIA-PD-14"]);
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
    const gateIds = new Set(["SDAIA-PD-03", "SDAIA-PD-14"]);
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
    // Walk the whole evidence space rather than a hand-listed ladder, so the
    // property keeps holding as the pack grows (it went 12 -> 75 controls).
    const ev = worstEvidence();
    let prev = score(base(ev)).score;
    const best = bestEvidence();
    const steps: (() => void)[] = [
      ...Object.keys(ev.detector_findings).map((d) => () => {
        ev.detector_findings[d] = false;
      }),
      ...Object.keys(best.intake).map((q) => () => {
        ev.intake[q] = "satisfied";
      }),
      ...Object.keys(best.documents).map((a) => () => {
        ev.documents[a] = "satisfied";
      }),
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
    const impactAssessment = a.controls.find((c) => c.id === "SDAIA-PD-14")!;
    expect(impactAssessment.state).toBe("not_applicable");
    expect(a.score).toBe(100);
  });

  test("missing evidence never grants satisfaction (unscanned scan control is open)", () => {
    const ev = bestEvidence();
    delete ev.detector_findings["unlogged-model-call"];
    const a = score(base(ev));
    expect(a.controls.find((c) => c.id === "SDAIA-PD-18")!.state).toBe("open");
  });

  test("partial document evidence earns half weight — and a partial gate still caps", () => {
    const evPartial = bestEvidence();
    evPartial.documents["impact-assessment"] = "partial";
    const a = score(base(evPartial));
    expect(a.score).toBeLessThan(100);
    expect(a.score).toBeGreaterThan(score(base(worstEvidence())).score);
    expect(a.capped_by_gates).toEqual(["SDAIA-PD-14"]); // partial ≠ satisfied for a gate
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.controls.find((c) => c.id === "SDAIA-PD-14")!.state).toBe("partial");
  });

  test("reconciliation: raw_score + Σ gap points = 100 at every point in the evidence space", () => {
    // The invariant behind the "full plan reaches 100/100" claim. Walk from
    // worst to best evidence; at each step the (fractional) gap points must
    // exactly close the distance from raw_score to 100 — the per-control
    // rounding bug that made the plan top out at 80/100 would break this.
    const ev = worstEvidence();
    const best = bestEvidence();
    const steps: (() => void)[] = [
      ...Object.keys(ev.detector_findings).map((d) => () => { ev.detector_findings[d] = false; }),
      ...Object.keys(best.intake).map((q) => () => { ev.intake[q] = "satisfied"; }),
      ...Object.keys(best.documents).map((a) => () => { ev.documents[a] = "satisfied"; }),
    ];
    const check = () => {
      const a = score(base(ev));
      const sum = a.gap_plan.reduce((s, g) => s + g.points, 0);
      expect(a.raw_score + sum).toBeCloseTo(100, 6);
    };
    check();
    for (const apply of steps) {
      apply();
      check();
    }
  });

  test("open_reason distinguishes unassessed from confirmed gaps", () => {
    // A fired detector is a confirmed gap; an unanswered intake question is not.
    const ev = worstEvidence(); // all detectors fired, no intake answers
    const a = score(base(ev));
    const scanControl = a.controls.find((c) => c.id === "SDAIA-PD-18")!; // unlogged-model-call
    const intakeControl = a.controls.find((c) => c.id === "SDAIA-PD-01")!; // intake, unanswered
    expect(scanControl.open_reason).toBe("confirmed_gap");
    expect(intakeControl.open_reason).toBe("unassessed");
    // satisfied/N-A controls carry no reason
    const best = score(base(bestEvidence()));
    expect(best.controls.every((c) => c.open_reason === undefined)).toBe(true);
  });

  test("gate gap items are flagged unlocks_cap", () => {
    const a = score(base(worstEvidence()));
    const gate = a.gap_plan.find((g) => g.control === "SDAIA-PD-03")!;
    const nonGate = a.gap_plan.find((g) => g.control === "SDAIA-PD-18")!;
    expect(gate.unlocks_cap).toBe(true);
    expect(nonGate.unlocks_cap).toBe(false);
  });

  test("determinism: same input, same output", () => {
    expect(score(base(worstEvidence()))).toEqual(score(base(worstEvidence())));
  });

  test("output always validates against the AssessmentResult schema", () => {
    // score() parses through the schema internally; reaching here means it passed
    const a = score(base(worstEvidence()));
    expect(a.pack).toBe("sdaia-ethics@2025.2");
  });
});
