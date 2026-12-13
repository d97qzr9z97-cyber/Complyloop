import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPES, FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "sdaia-genai.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** Pin the pack to Appendix 2 of the archived SDAIA Generative AI Guidelines
 * (SDAIA-P116E v1, May 2025, pp.27-28). The checklist has 12 items in 5
 * sections; anything that changes the count or the wording must change this
 * test on purpose. */
describe("sdaia-genai pack — Appendix 2 coverage", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("sdaia-genai");
    expect(pack.pack_version).toBe("2025.1");
    expect(pack.status).toBe("draft");
  });

  test("carries all 12 checklist items across the 5 Appendix 2 sections", () => {
    expect(pack.controls).toHaveLength(12);
    const byPillar = pack.controls.reduce<Record<string, number>>(
      (acc, c) => ({ ...acc, [c.pillar]: (acc[c.pillar] ?? 0) + 1 }),
      {},
    );
    expect(byPillar).toEqual({
      legal_ethical: 1,
      data_processing: 2,
      training: 3,
      disclosure: 2,
      outputs: 4,
    });
  });

  test("every control cites the archived guidelines and its Appendix 2 section", () => {
    for (const c of pack.controls) {
      expect(c.citation.doc).toContain("SDAIA Generative AI Guidelines for Government");
      expect(c.citation.doc).toContain("SDAIA-P116E");
      expect(c.citation.section).toContain("Appendix 2");
      expect(c.citation.url).toBe(
        "https://sdaia.gov.sa/en/SDAIA/about/Files/GenAIGuidelinesForGovernmentENCompressed.pdf",
      );
      expect(c.citation.retrieved).toBe("2026-07-19");
    }
  });

  test("keeps the checklist wording verbatim for the load-bearing items", () => {
    const byCode = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    expect(byCode["SDAIA-GEN-01"]!.requirement_en).toContain("Personal Data Protection Law");
    expect(byCode["SDAIA-GEN-01"]!.requirement_en).toContain("AI Ethics Principles");
    expect(byCode["SDAIA-GEN-07"]!.requirement_en).toContain("authorized personnel");
    expect(byCode["SDAIA-GEN-10"]!.requirement_en).toContain("official reports and legal documents");
    expect(byCode["SDAIA-GEN-12"]!.requirement_en).toContain("generated code");
  });

  test("every control is actionable and evidenceable with a shipped artifact type", () => {
    for (const c of pack.controls) {
      expect(c.action_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.artifact_en?.trim().length ?? 0).toBeGreaterThan(10);
      expect(c.acceptance_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.owner_role).toBeTruthy();
      expect(c.evidence_source).toBe("document");
      expect(c.satisfied_by.artifact_types.length).toBeGreaterThan(0);
      for (const a of c.satisfied_by.artifact_types)
        expect(ARTIFACT_TYPES).toContain(a);
      expect(c.status).toBe("draft");
    }
  });

  test("one gate and a bounded weight scheme, both flagged for human review", () => {
    expect(pack.controls.filter((c) => c.gate).map((c) => c.id)).toEqual(["SDAIA-GEN-01"]);
    for (const c of pack.controls) {
      expect(c.weight).toBeGreaterThanOrEqual(1);
      expect(c.weight).toBeLessThanOrEqual(10);
      expect(c.effort_days).toBeGreaterThan(0);
    }
    // The guidelines do not assign weights; the scheme is a methodology choice
    // (PLAN.md §0.6), so it must stay visible here rather than look sourced.
    expect(new Set(pack.controls.map((c) => c.weight)).size).toBeGreaterThan(1);
  });

  test("marks the contract/procurement items as third-party binding", () => {
    const binding = pack.controls.filter((c) => c.third_party_binding).map((c) => c.id);
    expect(binding).toEqual(["SDAIA-GEN-01", "SDAIA-GEN-02", "SDAIA-GEN-03", "SDAIA-GEN-07"]);
  });

  test("uses unique ids and no unknown pillars", () => {
    const ids = pack.controls.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of pack.controls) expect(pack.pillars).toContain(c.pillar);
  });
});
