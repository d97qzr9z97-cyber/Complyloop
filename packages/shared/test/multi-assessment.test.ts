import { describe, expect, test } from "vitest";
import { MultiAssessment } from "../src/multi-assessment.js";
import type { MultiAssessment as MultiAssessmentShape } from "../src/multi-assessment.js";
import { AssessmentResult } from "../src/assessment.js";

const ASSESSED_AT = "2026-07-19T10:00:00.000Z";

/** A complete, valid §4.4 assessment with the given gaps. Each framework
 *  reconciles on its own (raw_score + Σ points = 100), because the multi
 *  schema re-checks that after regrouping. */
function assessment(pack: string, rawScore: number, gaps: [string, number][]) {
  const points = gaps.reduce((s, [, p]) => s + p, 0);
  expect(rawScore + points).toBe(100); // fixture sanity, not a claim under test
  return AssessmentResult.parse({
    client: "acme-fintech",
    pack,
    assessed_at: ASSESSED_AT,
    inputs: { documents: [] },
    score: Math.min(Math.round(rawScore), 49),
    raw_score: rawScore,
    zone: "red",
    capped_by_gates: [],
    pillars: [{ pillar: "accountability", score: Math.round(rawScore), max: 100 }],
    controls: gaps.map(([id, p]) => ({
      id,
      state: "open",
      open_reason: "unassessed",
      points_available: p,
      evidence: [],
    })),
    gap_plan: gaps.map(([id, p], i) => ({
      control: id,
      points: p,
      effort_days: 1,
      remediation_type: "document",
      unlocks_cap: false,
      rank: i + 1,
    })),
  });
}

const SDAIA = "sdaia-ethics@2025.2";
const PDPL = "pdpl-ksa@2023.1";

/** Two frameworks whose two gap controls are closed by two shared documents. */
const valid = (): MultiAssessmentShape => ({
  client: "acme-fintech",
  assessed_at: ASSESSED_AT,
  frameworks: [
    assessment(SDAIA, 83, [
      ["SDAIA-PD-10", 9],
      ["SDAIA-PD-11", 8],
    ]),
    assessment(PDPL, 90, [["PDPL-ART-08", 10]]),
  ],
  action_plan: [
    {
      rank: 1,
      kind: "artifact" as const,
      key: "impact-assessment",
      points: { [SDAIA]: 9, [PDPL]: 10 },
      controls: { [SDAIA]: ["SDAIA-PD-10"], [PDPL]: ["PDPL-ART-08"] },
      unlocks_cap: {},
      effort_days: 3,
    },
    {
      rank: 2,
      kind: "artifact" as const,
      key: "data-protection-record",
      points: { [SDAIA]: 8 },
      controls: { [SDAIA]: ["SDAIA-PD-11"] },
      unlocks_cap: {},
      effort_days: 2,
    },
  ],
});

describe("MultiAssessment", () => {
  test("accepts a plan that partitions and reconciles both frameworks", () => {
    expect(MultiAssessment.parse(valid())).toBeTruthy();
  });

  test("rejects the same framework pack twice", () => {
    const m = valid();
    m.frameworks[1] = structuredClone(m.frameworks[0]!);
    expect(() => MultiAssessment.parse(m)).toThrow(/duplicate framework/);
  });

  test("rejects a framework assessed for a different client or moment", () => {
    const otherClient = valid();
    otherClient.frameworks[0]!.client = "someone-else";
    expect(() => MultiAssessment.parse(otherClient)).toThrow(/client/);

    const otherTime = valid();
    otherTime.frameworks[1]!.assessed_at = "2026-07-20T10:00:00.000Z";
    expect(() => MultiAssessment.parse(otherTime)).toThrow(/assessed_at/);
  });

  test("rejects a plan that silently drops a control", () => {
    const m = valid();
    m.action_plan[0]!.controls[SDAIA] = ["SDAIA-PD-10"];
    // points still reconcile, but SDAIA-PD-11 now has no action at all
    m.action_plan.pop();
    expect(() => MultiAssessment.parse(m)).toThrow(/covers 1 controls but/);
  });

  test("rejects a plan whose points do not reconcile to the gap plan", () => {
    const m = valid();
    m.action_plan[1]!.points[SDAIA] = 7; // 7 + 9 != 17
    expect(() => MultiAssessment.parse(m)).toThrow(/worth 16 points on/);
  });

  test("rejects a point total with no controls behind it", () => {
    const m = valid();
    m.action_plan[0]!.controls = { [SDAIA]: ["SDAIA-PD-10"] };
    expect(() => MultiAssessment.parse(m)).toThrow(/points and controls must name the same frameworks/);
  });

  test("rejects an action naming a framework that was never scored", () => {
    const m = valid();
    m.action_plan[0]!.points["cbuae-ai@2026.1"] = 4;
    m.action_plan[0]!.controls["cbuae-ai@2026.1"] = ["CBUAE-GOV-01"];
    expect(() => MultiAssessment.parse(m)).toThrow(/unknown framework/);
  });

  test("rejects the same unit of work twice (that is the whole point)", () => {
    const m = valid();
    m.action_plan.push({ ...structuredClone(m.action_plan[1]!), rank: 3 });
    expect(() => MultiAssessment.parse(m)).toThrow(/more than once/);
  });

  test("rejects non-contiguous ranks", () => {
    const m = valid();
    m.action_plan[1]!.rank = 3;
    expect(() => MultiAssessment.parse(m)).toThrow(/1\.\.N/);
  });

  test("rejects a cap unlock that is not one of the action's controls", () => {
    const m = valid();
    m.action_plan[0]!.unlocks_cap = { [SDAIA]: ["SDAIA-PD-11"] };
    expect(() => MultiAssessment.parse(m)).toThrow(/not one of this action's controls/);
  });

  test("rejects an action worth nothing anywhere", () => {
    const m = valid();
    m.action_plan[0]!.points = {};
    m.action_plan[0]!.controls = {};
    expect(() => MultiAssessment.parse(m)).toThrow(/worth points somewhere/);
  });
});
