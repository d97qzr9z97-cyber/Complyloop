import { describe, expect, test } from "vitest";
import { Control, FrameworkPack } from "../src/control.js";

const validControl = (): Control => ({
  id: "SDAIA-ACC-03",
  framework: "sdaia-ethics",
  pack_version: "2025.1",
  pillar: "accountability",
  title_en: "An accountable owner is designated for each AI system",
  requirement_en: "The organization designates a named accountable owner for each AI system.",
  citation: {
    doc: "SDAIA AI Ethics Principles v2",
    section: "4.6.2",
    url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf",
    retrieved: "2026-07-19",
  },
  evidence_source: "document",
  satisfied_by: { detectors: [], intake_questions: [], artifact_types: ["ai-governance-policy"] },
  applicability: { risk_tiers: ["high", "limited"], system_kinds: ["ml_model", "llm_api"] },
  weight: 8,
  gate: true,
  effort_days: 1,
  remediation_type: "document",
  remediation_en: "Name an accountable owner and record the mandate in the governance policy.",
  status: "draft",
});

describe("Control", () => {
  test("accepts a valid control", () => {
    expect(Control.parse(validControl())).toBeTruthy();
  });

  test("a control without a citation is a bug", () => {
    const c = validControl();
    delete (c as Record<string, unknown>)["citation"];
    expect(Control.safeParse(c).success).toBe(false);
  });

  test("scan-sourced control must name detectors", () => {
    const c = validControl();
    c.evidence_source = "scan";
    expect(Control.safeParse(c).success).toBe(false);
    c.satisfied_by.detectors = ["unlogged-model-call"];
    expect(Control.safeParse(c).success).toBe(true);
  });

  test("document-sourced control must map to an artifact type", () => {
    const c = validControl();
    c.satisfied_by.artifact_types = [];
    expect(Control.safeParse(c).success).toBe(false);
  });

  test("weight is bounded 1-10", () => {
    const c = validControl();
    c.weight = 11;
    expect(Control.safeParse(c).success).toBe(false);
  });
});

describe("FrameworkPack", () => {
  const validPack = () => ({
    framework: "sdaia-ethics",
    pack_version: "2025.1",
    name_en: "SDAIA AI Ethics Principles",
    pillars: ["accountability"],
    status: "draft",
    controls: [validControl()],
  });

  test("accepts a valid pack", () => {
    expect(FrameworkPack.parse(validPack())).toBeTruthy();
  });

  test("rejects duplicate control ids", () => {
    const p = validPack();
    p.controls.push(validControl());
    expect(FrameworkPack.safeParse(p).success).toBe(false);
  });

  test("rejects a control whose pillar is not declared", () => {
    const p = validPack();
    p.controls[0]!.pillar = "transparency";
    expect(FrameworkPack.safeParse(p).success).toBe(false);
  });

  test("a reviewed pack may not contain draft controls", () => {
    const p = validPack();
    p.status = "reviewed";
    expect(FrameworkPack.safeParse(p).success).toBe(false);
    p.controls[0]!.status = "reviewed";
    expect(FrameworkPack.safeParse(p).success).toBe(true);
  });
});
