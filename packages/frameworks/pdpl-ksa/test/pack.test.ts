import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "pdpl-ksa.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** The PDPL-KSA overlay: give Article 29 (cross-border data transfer) its own
 * cited control instead of it only being reachable through SDAIA's PD.17
 * (PLAN.md §0 next-milestone). These assertions pin it to the primary law
 * text (Royal Decree M/19, as amended by M/148), not to convenience. */
describe("pdpl-ksa pack — controller obligations overlay", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("pdpl-ksa");
    expect(pack.pack_version).toBe("2023.1");
    expect(pack.status).toBe("draft");
  });

  test("carries 26 controller-obligation articles", () => {
    expect(pack.controls).toHaveLength(26);
  });

  test("every control cites a specific PDPL article, not the law in general", () => {
    for (const c of pack.controls) {
      expect(c.citation.doc, c.id).toContain("Personal Data Protection Law");
      expect(c.citation.section, c.id).toMatch(/^Article \d+$/);
      expect(c.citation.url, c.id).toContain("sdaia.gov.sa");
    }
  });

  test("Article 29 (cross-border transfer) has its own control, cited to Article 29 directly", () => {
    const a29 = pack.controls.find((c) => c.id === "PDPL-ART-29");
    expect(a29).toBeDefined();
    expect(a29!.citation.section).toBe("Article 29");
    expect(a29!.pillar).toBe("cross_border_transfer");
    // reuses the same hardened detector as SDAIA-PD-17, but as its own
    // legally-cited control — not a paraphrase buried in an ethics checklist
    expect(a29!.evidence_source).toBe("document");
    expect(a29!.satisfied_by.detectors).toEqual(["data-residency-signal"]);
    expect(a29!.gate).toBe(true);
  });

  test("the gates are lawful basis (Art 5) and cross-border transfer (Art 29)", () => {
    // A gate is what an assessor asks for first — the score is misleading
    // until it closes. Consent is what every other obligation presupposes;
    // cross-border transfer cannot be walked back once breached. Breach
    // notification (Art 20) is critical but event-triggered incident response,
    // so it is core-weighted rather than gating.
    const gates = pack.controls.filter((c) => c.gate).map((c) => c.id);
    expect(gates.sort()).toEqual(["PDPL-ART-05", "PDPL-ART-29"]);
    expect(pack.controls.find((c) => c.id === "PDPL-ART-20")!.gate).toBe(false);
    expect(pack.controls.find((c) => c.id === "PDPL-ART-20")!.weight).toBe(7);
  });

  test("Article 29 is a hybrid: the detector can fail it, a clean scan cannot pass it", () => {
    // The detector only spots a foreign-region/gateway residency signal in
    // code; Article 29(2) also demands a recorded adequacy assessment and a
    // minimum-necessary justification, which no scanner observes.
    const a29 = pack.controls.find((c) => c.id === "PDPL-ART-29")!;
    expect(a29.satisfied_by.detectors).toEqual(["data-residency-signal"]);
    expect(a29.satisfied_by.artifact_types).toEqual(["data-protection-record"]);
  });

  test("Article 29's requirement records the 29(3) life/health carve-out", () => {
    const a29 = pack.controls.find((c) => c.id === "PDPL-ART-29")!;
    expect(a29.requirement_en).toContain("29(3)");
    expect(a29.requirement_en).toContain("extreme necessity");
  });

  test("Article 9 is about restriction grounds, not response time (that is Article 21)", () => {
    // Article 9 is permissive about time frames ("the Controller MAY set...");
    // the response-time obligation lives in Article 21 and has its own control.
    const a09 = pack.controls.find((c) => c.id === "PDPL-ART-09")!;
    expect(a09.requirement_en).toContain("restricted only on the grounds");
    expect(a09.requirement_en).toContain("Article 16");
    expect(pack.controls.find((c) => c.id === "PDPL-ART-21")).toBeDefined();
  });

  test("no unsourced third_party_binding claim — the field is SDAIA-specific and is omitted here", () => {
    expect(pack.controls.every((c) => c.third_party_binding === undefined)).toBe(true);
  });

  test("scan-sourced controls only reference detectors that exist", () => {
    const built = new Set([
      "unlogged-model-call",
      "pii-in-prompt",
      "no-human-checkpoint",
      "unpinned-model",
      "no-eval-tests",
      "data-residency-signal",
      "missing-disclosure",
      "no-kill-switch",
    ]);
    for (const c of pack.controls)
      for (const d of c.satisfied_by.detectors)
        expect(built.has(d), `unknown detector "${d}" in ${c.id}`).toBe(true);
  });

  test("document-sourced controls map to a real artifact type", () => {
    for (const c of pack.controls.filter((c) => c.evidence_source === "document")) {
      expect(c.satisfied_by.artifact_types.length, c.id).toBeGreaterThan(0);
    }
  });

  test("every pillar declared by the pack is actually used", () => {
    const used = new Set(pack.controls.map((c) => c.pillar));
    expect([...used].sort()).toEqual([...pack.pillars].sort());
  });

  test("every control carries client-facing remediation content", () => {
    for (const c of pack.controls) {
      expect(c.action_en, `${c.id} action_en`).toBeTruthy();
      expect(c.artifact_en, `${c.id} artifact_en`).toBeTruthy();
      expect(c.acceptance_en, `${c.id} acceptance_en`).toBeTruthy();
      expect(c.owner_role, `${c.id} owner_role`).toBeTruthy();
    }
  });

  test("the action is an imperative instruction, distinct from the requirement text", () => {
    for (const c of pack.controls) {
      expect(c.action_en, c.id).not.toContain("?");
      expect(c.action_en, c.id).not.toBe(c.requirement_en);
    }
  });

  test("mostly document-evidenced, like the SDAIA pack — the codebase is a minority of the evidence", () => {
    const bySource = pack.controls.reduce<Record<string, number>>(
      (acc, c) => ({ ...acc, [c.evidence_source]: (acc[c.evidence_source] ?? 0) + 1 }),
      {},
    );
    expect(bySource["scan"] ?? 0).toBeLessThan(pack.controls.length * 0.3);
    expect(bySource["document"]!).toBeGreaterThan(pack.controls.length * 0.5);
    // The five activity-gated articles still ask a real question — no document
    // can answer "do you process Health Data?" (see CONDITIONAL_ARTICLES).
    expect(bySource["intake"]!).toBe(5);
  });
});
