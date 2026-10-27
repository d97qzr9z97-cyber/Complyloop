import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "sdaia-ethics.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** The pack is the moat and the thing an assessor reads. These assertions pin
 * it to Annexure C of the archived source (pages 41-48), not to convenience. */
describe("sdaia-ethics pack — Annexure C coverage", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("sdaia-ethics");
    expect(pack.pack_version).toBe("2025.2");
  });

  test("carries all 75 checklist questions across the 4 lifecycle phases", () => {
    expect(pack.controls).toHaveLength(75);
    const byStage = pack.controls.reduce<Record<string, number>>(
      (acc, c) => ({ ...acc, [c.lifecycle_stage ?? "none"]: (acc[c.lifecycle_stage ?? "none"] ?? 0) + 1 }),
      {},
    );
    expect(byStage).toEqual({
      plan_design: 28,
      prepare_input_data: 14,
      build_validate: 13,
      deploy_monitor: 20,
    });
  });

  test("every control cites Annexure C with its source question code", () => {
    for (const c of pack.controls) {
      expect(c.citation.section, c.id).toContain("Annexure C");
      expect(c.citation.section, c.id).toMatch(/question (PD|PID|BV|DM)\.\d+/);
      expect(c.citation.url).toContain("sdaia.gov.sa");
    }
  });

  test("the third-party binding column is carried through (44 of 75 bind vendors)", () => {
    const binding = pack.controls.filter((c) => c.third_party_binding);
    expect(binding).toHaveLength(44);
    // this subset is what a government buyer demands of a bidding vendor
    expect(binding.map((c) => c.id)).toContain("SDAIA-DM-01");
  });

  test("draft until human review (§2.4.5) — reports carry the watermark", () => {
    expect(pack.status).toBe("draft");
  });

  test("evidence is artifacts plus a little scan; the codebase is a minority", () => {
    const bySource = pack.controls.reduce<Record<string, number>>(
      (acc, c) => ({ ...acc, [c.evidence_source]: (acc[c.evidence_source] ?? 0) + 1 }),
      {},
    );
    // Artifact-first (PLAN §0.5): there is no per-control `intake` channel any
    // more — a control is evidenced by a document, by a detector, or by both.
    expect(Object.keys(bySource).sort()).toEqual(["document", "scan"]);
    // guards the pitch: the codebase is a minority of the evidence (§1.2)
    expect(bySource["scan"]!).toBeLessThan(pack.controls.length * 0.3);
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

  test("gates are few and foundational", () => {
    const gates = pack.controls.filter((c) => c.gate).map((c) => c.id);
    expect(gates).toEqual(["SDAIA-PD-03", "SDAIA-PD-14"]);
  });

  test("every control applies at every risk tier — Annexure C has no tier column", () => {
    // An earlier revision invented a high-risk-only subset, which made the
    // PD.14 gate skippable for 2 of 3 tiers. Scoping must come from the source.
    for (const c of pack.controls) {
      expect([...c.applicability.risk_tiers].sort(), c.id).toEqual(["high", "limited", "minimal"]);
    }
  });

  test("only controls whose question names the scanned mechanism are evidenced by scan alone", () => {
    // Everything else that carries a detector must ALSO name an artifact, so a
    // clean detector cannot credit a broader requirement than it actually
    // checked (§8 precision rule).
    const pureScan = pack.controls
      .filter((c) => c.satisfied_by.detectors.length > 0 && c.satisfied_by.artifact_types.length === 0)
      .map((c) => c.id);
    expect(pureScan.sort()).toEqual([
      "SDAIA-DM-01", // "are the end-users aware ... non-human correspondent"
      "SDAIA-PD-02", // "necessary human intervention mechanisms"
      "SDAIA-PD-04", // "abort or intervene in the system"
      "SDAIA-PD-18", // "design a log mechanism for audit and debug purposes"
    ]);
  });

  test("the process-heavy scan controls are hybrids: detector can fail them, silence cannot pass them", () => {
    const hybrids = pack.controls
      .filter((c) => c.satisfied_by.detectors.length > 0 && c.satisfied_by.artifact_types.length > 0)
      .map((c) => c.id);
    expect(hybrids.sort()).toEqual([
      "SDAIA-BV-01",  // adversarial testing + tested fallback plan
      "SDAIA-BV-11",  // stakeholder UAT sign-off before production
      "SDAIA-BV-12",  // justification for sensitive attributes in the model
      "SDAIA-PD-17",  // National Data Management + PDP standards generally
      "SDAIA-PID-03", // dataset reviewed for personal data; minimized training
    ]);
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

  test("the action is an imperative instruction, not the checklist question restated", () => {
    for (const c of pack.controls) {
      // No question mark, and does not open with an interrogative stem — the
      // original report's core weakness was actions that were just questions.
      expect(c.action_en, c.id).not.toContain("?");
      expect(c.action_en, c.id).not.toMatch(/^(Did|Do|Does|Have|Has|Is|Are|Was|Were|Can|Could|Should)\b/i);
      // distinct from the verbatim requirement text
      expect(c.action_en, c.id).not.toBe(c.requirement_en);
    }
  });

  test("scan and document controls carry a concrete artifact + acceptance test", () => {
    const evidenced = pack.controls.filter(
      (c) => c.evidence_source === "scan" || c.evidence_source === "document",
    );
    for (const c of evidenced) {
      // acceptance names a verifiable end state, not a generic placeholder
      expect(c.acceptance_en!.length, c.id).toBeGreaterThan(30);
    }
  });
});
