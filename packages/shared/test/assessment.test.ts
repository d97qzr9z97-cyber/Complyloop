import { describe, expect, test } from "vitest";
import { AssessmentResult, GATE_CAP, zoneForScore } from "../src/assessment.js";

const validAssessment = () => ({
  client: "acme-fintech",
  pack: "sdaia-ethics@2025.1",
  assessed_at: "2026-07-19T10:00:00.000Z",
  inputs: { documents: [] },
  score: 46,
  zone: "red",
  capped_by_gates: ["SDAIA-ACC-07"],
  pillars: [{ pillar: "accountability", score: 31, max: 100 }],
  controls: [
    { id: "SDAIA-ACC-03", state: "open", points_available: 9, evidence: [] },
    { id: "SDAIA-ACC-07", state: "open", points_available: 8, evidence: [] },
  ],
  gap_plan: [
    { control: "SDAIA-ACC-03", points: 9, effort_days: 1, remediation_type: "document", rank: 1 },
    { control: "SDAIA-ACC-07", points: 8, effort_days: 3, remediation_type: "document", rank: 2 },
  ],
});

describe("zoneForScore", () => {
  test("zone boundaries per PLAN.md §1.4", () => {
    expect(zoneForScore(0)).toBe("red");
    expect(zoneForScore(49)).toBe("red");
    expect(zoneForScore(50)).toBe("yellow");
    expect(zoneForScore(79)).toBe("yellow");
    expect(zoneForScore(80)).toBe("green");
    expect(zoneForScore(100)).toBe("green");
  });
});

describe("AssessmentResult", () => {
  test("accepts a valid assessment", () => {
    expect(AssessmentResult.parse(validAssessment())).toBeTruthy();
  });

  test("rejects zone inconsistent with score", () => {
    const a = validAssessment();
    a.zone = "green";
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });

  test("open gates cap the score", () => {
    const a = validAssessment();
    a.score = GATE_CAP + 20;
    a.zone = zoneForScore(a.score);
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });

  test("gap plan may only reference open or partial controls", () => {
    const a = validAssessment();
    a.controls[0]!.state = "satisfied";
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });

  test("gap plan ranks must be contiguous starting at 1", () => {
    const a = validAssessment();
    a.gap_plan[1]!.rank = 3;
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });

  test("rejects gap plan referencing unknown control", () => {
    const a = validAssessment();
    a.gap_plan[0]!.control = "SDAIA-XXX-99";
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });
});
