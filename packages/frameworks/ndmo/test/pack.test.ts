import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPES, FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "ndmo.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** Pin the pack to the archived NDMO Standards. The two shipped domains carry
 * 20 specifications; the classification mapping and the 72-hour clock are the
 * load-bearing text and are asserted directly against the source. */
describe("ndmo pack — Data Classification and PDP domains", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("ndmo");
    expect(pack.pack_version).toBe("2021.1");
    expect(pack.status).toBe("draft");
  });

  test("ships both domains with ten specifications each", () => {
    expect(pack.controls).toHaveLength(20);
    const byPillar = pack.controls.reduce<Record<string, number>>(
      (acc, c) => ({ ...acc, [c.pillar]: (acc[c.pillar] ?? 0) + 1 }),
      {},
    );
    expect(byPillar).toEqual({ data_classification: 10, personal_data_protection: 10 });
  });

  test("every control cites the archived Standards with its specification id", () => {
    for (const c of pack.controls) {
      expect(c.citation.doc).toContain("NDMO Data Management and Personal Data Protection Standards");
      expect(c.citation.section).toMatch(/(DC|PDP)\.\d+\.\d+/);
      expect(c.citation.url).toBe(
        "https://sdaia.gov.sa/en/SDAIA/about/Documents/DataManagementPersonalDataProtectionStandards.pdf",
      );
      expect(c.citation.retrieved).toBe("2026-12-13");
    }
  });

  test("keeps the classification mapping and the 72-hour clock verbatim", () => {
    const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    const classify = byId["NDMO-DC-05"]!.requirement_en;
    expect(classify).toContain("Top Secret");
    expect(classify).toContain("Secret");
    expect(classify).toContain("Confidential");
    expect(classify).toContain("Public");
    expect(byId["NDMO-PDP-04"]!.requirement_en).toContain("72 hours");
    expect(byId["NDMO-PDP-10"]!.requirement_en).toContain("24 months");
    expect(byId["NDMO-PDP-07"]!.requirement_en).toContain("portability");
  });

  test("preserves the NDMO priority by mapping P1/P2/P3 to a visible weight", () => {
    for (const c of pack.controls) {
      expect([3, 5, 7]).toContain(c.weight);
      expect(c.citation.section).toMatch(/\(P[123]\)$/);
      const priority = /\(P([123])\)$/.exec(c.citation.section)![1];
      expect(c.weight).toBe({ "1": 7, "2": 5, "3": 3 }[priority!]);
    }
  });

  test("every control is actionable and evidenceable with a shipped artifact type", () => {
    for (const c of pack.controls) {
      expect(c.action_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.artifact_en?.trim().length ?? 0).toBeGreaterThan(10);
      expect(c.acceptance_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.owner_role).toBeTruthy();
      expect(c.evidence_source).toBe("document");
      for (const a of c.satisfied_by.artifact_types) expect(ARTIFACT_TYPES).toContain(a);
      expect(c.status).toBe("draft");
    }
  });

  test("gates the classification impact assessment and the breach process", () => {
    expect(pack.controls.filter((c) => c.gate).map((c) => c.id)).toEqual([
      "NDMO-DC-05",
      "NDMO-PDP-08",
    ]);
  });

  test("uses unique ids and declared pillars", () => {
    const ids = pack.controls.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of pack.controls) expect(pack.pillars).toContain(c.pillar);
  });
});
