import { describe, expect, test } from "vitest";
import { AssessmentResult, GATE_CAP, zoneForScore } from "../src/assessment.js";

const validAssessment = () => ({
  client: "acme-fintech",
  pack: "sdaia-ethics@2025.1",
  assessed_at: "2026-07-19T10:00:00.000Z",
  inputs: { documents: [] },
  score: 46,
  raw_score: 83, // 83 + (9 + 8) gap points reconciles to 100
  zone: "red",
  capped_by_gates: ["SDAIA-ACC-07"],
  pillars: [{ pillar: "accountability", score: 31, max: 100 }],
  controls: [
    { id: "SDAIA-ACC-03", state: "open", open_reason: "confirmed_gap", points_available: 9, evidence: [] },
    { id: "SDAIA-ACC-07", state: "open", open_reason: "unassessed", points_available: 8, evidence: [] },
  ],
  gap_plan: [
    { control: "SDAIA-ACC-03", points: 9, effort_days: 1, remediation_type: "document", unlocks_cap: false, rank: 1 },
    { control: "SDAIA-ACC-07", points: 8, effort_days: 3, remediation_type: "document", unlocks_cap: true, rank: 2 },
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

  test("rejects when raw_score + gap points do not reconcile to 100", () => {
    const a = validAssessment();
    a.raw_score = 50; // 50 + 17 != 100
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });

  test("accepts fractional gap points that reconcile to 100", () => {
    const a = validAssessment();
    a.raw_score = 82.5;
    a.gap_plan[0]!.points = 9.25;
    a.gap_plan[1]!.points = 8.25;
    expect(AssessmentResult.safeParse(a).success).toBe(true);
  });

  test("rejects open_reason on a satisfied control", () => {
    const a = validAssessment();
    // make SDAIA-ACC-03 satisfied but keep its open_reason → contradiction
    a.controls[0]!.state = "satisfied";
    a.gap_plan = a.gap_plan.filter((g) => g.control !== "SDAIA-ACC-03");
    a.gap_plan[0]!.rank = 1;
    a.raw_score = 92; // 92 + 8 = 100
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });

  test("rejects an open control missing open_reason", () => {
    const a = validAssessment();
    delete (a.controls[0] as { open_reason?: string }).open_reason;
    expect(AssessmentResult.safeParse(a).success).toBe(false);
  });
});
