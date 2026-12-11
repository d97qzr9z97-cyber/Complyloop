import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack, type MultiAssessment } from "@complyloop/shared";
import { actionUnitFor, score, scoreMulti, type EvidenceInput } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const packOf = (rel: string) =>
  FrameworkPack.parse(JSON.parse(readFileSync(join(here, rel), "utf-8")));

const SDAIA = packOf("../../frameworks/sdaia/controls/sdaia-ethics.json");
const PDPL = packOf("../../frameworks/pdpl-ksa/controls/pdpl-ksa.json");

const packId = (pack: FrameworkPack) => `${pack.framework}@${pack.pack_version}`;

const ASSESSED_AT = "2026-07-19T12:00:00.000Z";
const PROFILE = { risk_tier: "high" as const, system_kinds: ["llm_api" as const, "ml_model" as const] };

/** Every detector this pack references actually fired, nothing declared, no
 *  documents — the deepest red either pack can be, so every control is a gap.
 *  That is the case the cross-sell screen exists for. */
function allFired(pack: FrameworkPack): EvidenceInput {
  const ids = [...new Set(pack.controls.flatMap((c) => c.satisfied_by.detectors))];
  return {
    detector_findings: Object.fromEntries(ids.map((d) => [d, true])),
    intake: {},
    documents: {},
  };
}

function multiRun(packs: FrameworkPack[]): MultiAssessment {
  return scoreMulti({
    client: "acme-fintech",
    assessed_at: ASSESSED_AT,
    profile: PROFILE,
    frameworks: packs.map((pack) => ({ pack, evidence: allFired(pack) })),
  });
}

const byKey = (m: MultiAssessment, key: string) =>
  m.action_plan.find((a) => a.key === key);

describe("scoreMulti — one plan, two frameworks", () => {
  const multi = multiRun([SDAIA, PDPL]);

  test("regroups 101 open controls into 23 units of work", () => {
    // The headline of §7.3: a client reading 101 rows does nothing; the same
    // client reading 23 documents-and-fixes does. Exact counts are pinned so a
    // pack edit that breaks grouping shows up here rather than in a report.
    const controls = multi.frameworks.reduce((s, f) => s + f.gap_plan.length, 0);
    expect(controls).toBe(101);
    expect(multi.action_plan.length).toBe(23);
    const regrouped = multi.action_plan.reduce(
      (s, a) => s + Object.values(a.controls).flat().length,
      0,
    );
    expect(regrouped).toBe(controls);
  });

  test("the work unit is a partition: every open control appears exactly once", () => {
    for (const framework of multi.frameworks) {
      const planned = multi.action_plan.flatMap((a) => a.controls[framework.pack] ?? []);
      expect(new Set(planned).size).toBe(planned.length);
      expect(planned.sort()).toEqual(framework.gap_plan.map((g) => g.control).sort());
    }
  });

  test("per-framework points still reconcile to 100 − raw_score", () => {
    for (const framework of multi.frameworks) {
      const awarded = multi.action_plan.reduce((s, a) => s + (a.points[framework.pack] ?? 0), 0);
      expect(awarded).toBeCloseTo(100 - framework.raw_score, 6);
      expect(awarded).toBeCloseTo(
        framework.gap_plan.reduce((s, g) => s + g.points, 0),
        6,
      );
    }
  });

  test("a document both frameworks need is ONE action, not two rows", () => {
    const impact = byKey(multi, "impact-assessment")!;
    expect(impact.kind).toBe("artifact");
    // 21 SDAIA controls and 1 PDPL control are evidenced by the same document.
    expect(impact.controls[packId(SDAIA)]?.length).toBe(21);
    expect(impact.controls[packId(PDPL)]?.length).toBe(1);
    expect(impact.points[packId(SDAIA)]).toBeGreaterThan(0);
    expect(impact.points[packId(PDPL)]).toBeGreaterThan(0);
  });

  test("effort is charged once, not once per framework", () => {
    const impact = byKey(multi, "impact-assessment")!;
    const efforts = Object.entries(impact.controls).flatMap(([id, controls]) => {
      const pack = id === packId(SDAIA) ? SDAIA : PDPL;
      return controls.map((control) => pack.controls.find((c) => c.id === control)!.effort_days);
    });
    expect(impact.effort_days).toBe(Math.max(...efforts));
    // The failure mode this pins: summing 22 rows would bill ~22× for one doc.
    expect(impact.effort_days).toBeLessThan(efforts.reduce((s, e) => s + e, 0));
  });

  test("gates are surfaced per framework, on the action that clears them", () => {
    for (const framework of multi.frameworks) {
      const openGates = framework.capped_by_gates;
      const unlocked = multi.action_plan.flatMap((a) => a.unlocks_cap[framework.pack] ?? []);
      expect(unlocked.sort()).toEqual([...openGates].sort());
    }
    // And they sit on the unit the pack says evidences them.
    expect(byKey(multi, "impact-assessment")!.unlocks_cap[packId(SDAIA)]).toContain("SDAIA-PD-14");
    expect(byKey(multi, "ai-governance-policy")!.unlocks_cap[packId(SDAIA)]).toContain("SDAIA-PD-03");
    expect(byKey(multi, "data-residency-signal")!.unlocks_cap[packId(PDPL)]).toContain("PDPL-ART-29");
  });

  test("a shared code finding merges across frameworks", () => {
    const residency = byKey(multi, "data-residency-signal")!;
    expect(residency.kind).toBe("code");
    expect(Object.keys(residency.points).sort()).toEqual([packId(PDPL), packId(SDAIA)].sort());
  });

  test("gates rank first in the cross-framework plan", () => {
    expect(multi.action_plan[0]!.unlocks_cap).not.toEqual({});
    expect(multi.action_plan[1]!.unlocks_cap).not.toEqual({});
  });

  test("is deterministic", () => {
    expect(multiRun([SDAIA, PDPL])).toEqual(multi);
  });

  test("organizational steps never merge with one another", () => {
    for (const action of multi.action_plan.filter((a) => a.kind === "process"))
      expect(Object.values(action.controls).flat()).toHaveLength(1);
  });
});

describe("scoreMulti — same engine, so no new scoring rules", () => {
  test("a single framework scores exactly what score() scores", () => {
    const one = multiRun([SDAIA]).frameworks[0]!;
    const single = score({
      client: "acme-fintech",
      assessed_at: ASSESSED_AT,
      pack: SDAIA,
      profile: PROFILE,
      evidence: allFired(SDAIA),
    });
    expect(one.score).toBe(single.score);
    expect(one.zone).toBe(single.zone);
    expect(one.raw_score).toBe(single.raw_score);
    expect(one.pillars).toEqual(single.pillars);
  });

  test("a satisfied control disappears from the plan, and only that one", () => {
    const evidence = allFired(SDAIA);
    evidence.detector_findings = Object.fromEntries(
      Object.keys(evidence.detector_findings).map((d) => [d, false]),
    );
    evidence.documents["impact-assessment"] = "satisfied";
    const m = scoreMulti({
      client: "acme-fintech",
      assessed_at: ASSESSED_AT,
      profile: PROFILE,
      frameworks: [{ pack: SDAIA, evidence }],
    });
    expect(byKey(m, "impact-assessment")).toBeUndefined();
    expect(m.action_plan.length).toBeLessThan(multiRun([SDAIA]).action_plan.length);
    // Nothing else lost: the partition still holds.
    const planned = m.action_plan.flatMap((a) => a.controls[packId(SDAIA)] ?? []);
    expect(planned.sort()).toEqual(m.frameworks[0]!.gap_plan.map((g) => g.control).sort());
  });

  test("throws rather than inventing a plan for zero frameworks", () => {
    expect(() =>
      scoreMulti({ client: "acme", assessed_at: ASSESSED_AT, profile: PROFILE, frameworks: [] }),
    ).toThrow(/at least one framework/);
  });
});

describe("actionUnitFor — the grouping assumption", () => {
  test("every shipped control names at most one artifact, so [0] is unambiguous", () => {
    for (const pack of [SDAIA, PDPL])
      for (const control of pack.controls)
        expect(control.satisfied_by.artifact_types.length).toBeLessThanOrEqual(1);
  });

  test("code remediation with a detector groups under the detector", () => {
    const codeControl = PDPL.controls.find((c) => c.id === "PDPL-ART-29")!;
    expect(actionUnitFor(codeControl)).toEqual({ kind: "code", key: "data-residency-signal" });
  });

  test("a process control evidenced by a document groups under the document", () => {
    // PDPL-ART-05 is a GATE and a "process" remediation, but the pack says the
    // record evidences it. The artifact-first model (§0.5.2) is exactly that
    // claim, so the plan says "write the record" — one row covering the 12
    // PDPL controls that record evidences — not a vague process step per control.
    const control = PDPL.controls.find((c) => c.id === "PDPL-ART-05")!;
    expect(control.remediation_type).toBe("process");
    expect(control.gate).toBe(true);
    expect(actionUnitFor(control)).toEqual({ kind: "artifact", key: "data-protection-record" });
  });
});
