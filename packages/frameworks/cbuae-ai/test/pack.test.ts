import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPES, FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "cbuae-ai.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** Pin the pack to the archived CBUAE rulebook section. Section 3's AI
 * subsection runs 3.92-3.114; the four load-bearing obligations (governance,
 * independent validation, model-error handling and customer disclosure) are
 * asserted against the source text so a transcription slip cannot pass. */
describe("cbuae-ai pack — Big Data Analytics and AI (2021)", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("cbuae-ai");
    expect(pack.pack_version).toBe("2021.1");
    expect(pack.status).toBe("draft");
  });

  test("ships all 23 paragraphs across the rulebook's six subheadings", () => {
    expect(pack.controls).toHaveLength(23);
    const byPillar = pack.controls.reduce<Record<string, number>>(
      (acc, c) => ({ ...acc, [c.pillar]: (acc[c.pillar] ?? 0) + 1 }),
      {},
    );
    expect(byPillar).toEqual({
      materiality: 2,
      governance: 4,
      design: 8,
      management_monitoring: 3,
      ethics: 3,
      customer_protection: 3,
    });
  });

  test("cites each paragraph of the in-force rulebook section", () => {
    for (const c of pack.controls) {
      expect(c.citation.doc).toContain("CBUAE Guidelines for Financial Institutions Adopting Enabling Technologies");
      expect(c.citation.section).toMatch(/paragraph 3\.\d{2,3}/);
      expect(c.citation.url).toBe(
        "https://rulebook.centralbank.ae/sites/default/files/en_net_file_store/CBUAE_EN_2413_VER1.pdf",
      );
      expect(c.citation.retrieved).toBe("2026-12-13");
    }
    const clauses = pack.controls.map((c) => /3\.\d{2,3}/.exec(c.citation.section)![0]);
    expect(new Set(clauses).size).toBe(23);
    expect(clauses[0]).toBe("3.92");
    expect(clauses.at(-1)).toBe("3.114");
  });

  test("keeps the source's hard requirements verbatim", () => {
    const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    expect(byId["CBUAE-GOV-01"]!.requirement_en).toContain("lifecycle");
    expect(byId["CBUAE-GOV-04"]!.requirement_en).toContain("five years");
    expect(byId["CBUAE-DES-05"]!.requirement_en).toContain("independent validation");
    expect(byId["CBUAE-MON-02"]!.requirement_en).toContain("swiftly detect");
    expect(byId["CBUAE-CUS-01"]!.requirement_en).toContain("plain-language");
    expect(byId["CBUAE-CUS-02"]!.requirement_en).toContain("acceptance of the risks");
  });

  test("maps the two observable duties to shipped detectors", () => {
    const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    expect(byId["CBUAE-DES-04"]!.evidence_source).toBe("scan");
    expect(byId["CBUAE-DES-04"]!.satisfied_by.detectors).toEqual(["no-kill-switch"]);
    expect(byId["CBUAE-CUS-01"]!.evidence_source).toBe("scan");
    expect(byId["CBUAE-CUS-01"]!.satisfied_by.detectors).toEqual(["missing-disclosure"]);
    const scanControls = pack.controls.filter((c) => c.evidence_source === "scan");
    expect(scanControls).toHaveLength(2);
  });

  test("every remaining control is document-evidenced with a shipped artifact", () => {
    for (const c of pack.controls) {
      if (c.evidence_source === "scan") continue;
      expect(c.evidence_source).toBe("document");
      expect(c.satisfied_by.artifact_types.length).toBeGreaterThan(0);
      for (const a of c.satisfied_by.artifact_types) expect(ARTIFACT_TYPES).toContain(a);
    }
  });

  test("every control is actionable and has a definition of done", () => {
    for (const c of pack.controls) {
      expect(c.action_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.artifact_en?.trim().length ?? 0).toBeGreaterThan(10);
      expect(c.acceptance_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.owner_role).toBeTruthy();
      expect(c.effort_days).toBeGreaterThan(0);
      expect(c.status).toBe("draft");
    }
  });

  test("gates the governance framework and independent validation", () => {
    expect(pack.controls.filter((c) => c.gate).map((c) => c.id)).toEqual([
      "CBUAE-GOV-01",
      "CBUAE-DES-05",
    ]);
  });

  test("uses unique ids and declared pillars", () => {
    const ids = pack.controls.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of pack.controls) expect(pack.pillars).toContain(c.pillar);
  });
});
