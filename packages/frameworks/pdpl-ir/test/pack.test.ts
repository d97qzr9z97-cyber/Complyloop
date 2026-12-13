import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPES, FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "pdpl-ir.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** Pin the pack to the archived Implementing Regulation. The Regulation adds
 * operational rules on top of the Law, and every control must be traceable to a
 * real article, so the Article list and the load-bearing deadlines are asserted
 * explicitly rather than left to prose review. */
describe("pdpl-ir pack — Implementing Regulation coverage", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("pdpl-ir");
    expect(pack.pack_version).toBe("2023.2");
    expect(pack.status).toBe("draft");
  });

  test("covers the operational articles, one control per article", () => {
    expect(pack.controls.map((c) => c.id)).toEqual([
      "PDPLIR-ART-03",
      "PDPLIR-ART-04",
      "PDPLIR-ART-05",
      "PDPLIR-ART-07",
      "PDPLIR-ART-08",
      "PDPLIR-ART-09",
      "PDPLIR-ART-10",
      "PDPLIR-ART-11",
      "PDPLIR-ART-12",
      "PDPLIR-ART-14",
      "PDPLIR-ART-16",
      "PDPLIR-ART-17",
      "PDPLIR-ART-18",
      "PDPLIR-ART-19",
      "PDPLIR-ART-20",
      "PDPLIR-ART-22",
      "PDPLIR-ART-23",
      "PDPLIR-ART-24",
      "PDPLIR-ART-25",
      "PDPLIR-ART-32",
      "PDPLIR-ART-33",
      "PDPLIR-ART-34",
    ]);
  });

  test("every control cites the archived Regulation with an article and paragraph range", () => {
    for (const c of pack.controls) {
      expect(c.citation.doc).toContain("Implementing Regulation of the Personal Data Protection Law");
      expect(c.citation.section).toMatch(/^Article \d+ — /);
      expect(c.citation.url).toBe(
        "https://sdaia.gov.sa/en/SDAIA/about/Documents/ImplementingRegulationPersonalDataProtectionLaw.pdf",
      );
      expect(c.citation.retrieved).toBe("2026-08-14");
    }
  });

  test("keeps the load-bearing deadlines and thresholds verbatim", () => {
    const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    expect(byId["PDPLIR-ART-03"]!.requirement_en).toContain("within 30 days");
    expect(byId["PDPLIR-ART-03"]!.requirement_en).toContain("30 further days");
    expect(byId["PDPLIR-ART-24"]!.requirement_en).toContain("72 hours");
    expect(byId["PDPLIR-ART-33"]!.requirement_en).toContain("five years");
    expect(byId["PDPLIR-ART-33"]!.requirement_en).toContain("transfers outside the Kingdom");
    expect(byId["PDPLIR-ART-25"]!.requirement_en).toContain("two or more datasets");
    expect(byId["PDPLIR-ART-11"]!.requirement_en).toContain("separate consent");
    expect(byId["PDPLIR-ART-12"]!.requirement_en).toContain("no harder than giving consent");
  });

  test("every control is actionable and evidenceable with a shipped artifact type", () => {
    for (const c of pack.controls) {
      expect(c.action_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.artifact_en?.trim().length ?? 0).toBeGreaterThan(10);
      expect(c.acceptance_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.owner_role).toBeTruthy();
      expect(c.evidence_source).toBe("document");
      expect(c.satisfied_by.artifact_types.length).toBeGreaterThan(0);
      for (const a of c.satisfied_by.artifact_types) expect(ARTIFACT_TYPES).toContain(a);
      expect(c.status).toBe("draft");
    }
  });

  test("gates the two artifacts an assessor asks for first", () => {
    expect(pack.controls.filter((c) => c.gate).map((c) => c.id)).toEqual([
      "PDPLIR-ART-24",
      "PDPLIR-ART-33",
    ]);
  });

  test("uses bounded weights and a site-wide applicability axis", () => {
    for (const c of pack.controls) {
      expect(c.weight).toBeGreaterThanOrEqual(1);
      expect(c.weight).toBeLessThanOrEqual(10);
      expect(c.effort_days).toBeGreaterThan(0);
      expect(c.applicability.risk_tiers).toEqual(["high", "limited", "minimal"]);
    }
    expect(new Set(pack.controls.map((c) => c.weight)).size).toBeGreaterThan(1);
  });

  test("does not duplicate the conditional-activity articles owned by pdpl-ksa", () => {
    // Health, credit, advertising, marketing, research and official-document
    // copying stay in the Law pack, where they carry an explicit N/A option.
    for (const id of ["26", "27", "28", "29", "30", "31"]) {
      expect(pack.controls.some((c) => c.id === `PDPLIR-ART-${id}`)).toBe(false);
    }
  });

  test("uses unique ids and declared pillars", () => {
    const ids = pack.controls.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of pack.controls) expect(pack.pillars).toContain(c.pillar);
  });
});
