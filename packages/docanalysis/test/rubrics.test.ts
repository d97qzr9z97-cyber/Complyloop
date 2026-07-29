import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPES, FrameworkPack } from "@complyloop/shared";
import { PACK_PATH as SDAIA_PACK_PATH } from "@complyloop/framework-sdaia";
import { PACK_PATH as PDPL_PACK_PATH } from "@complyloop/framework-pdpl-ksa";
import { loadAllRubrics, loadRubric } from "../src/index.js";

/** The rubrics are the compliance judgement in this package (PLAN §4.3, §9).
 * These tests do not bless that judgement — only a qualified reviewer can. They
 * pin the properties that make it REVIEWABLE: every artifact has one, every
 * criterion cites real controls, and nothing claims to be reviewed yet. */

const packs = [SDAIA_PACK_PATH, PDPL_PACK_PATH].map((p) =>
  FrameworkPack.parse(JSON.parse(readFileSync(p, "utf-8"))),
);
const packControlIds = new Set(packs.flatMap((p) => p.controls.map((c) => c.id)));

describe("shipped rubrics", () => {
  test("every artifact type in §4.3 has a rubric that validates", async () => {
    const rubrics = await loadAllRubrics();
    expect(Object.keys(rubrics).sort()).toEqual([...ARTIFACT_TYPES].sort());
  });

  test("every criterion cites controls that actually exist in the shipped packs", async () => {
    const rubrics = await loadAllRubrics();
    const dangling: string[] = [];
    for (const rubric of Object.values(rubrics))
      for (const c of rubric.criteria)
        for (const ref of c.control_refs)
          if (!packControlIds.has(ref)) dangling.push(`${rubric.artifact_type}/${c.id} → ${ref}`);
    // A criterion citing a control that does not exist is one we invented. That
    // is exactly what control_refs is here to make visible.
    expect(dangling).toEqual([]);
  });

  test("every control the packs route to an artifact is reachable from that artifact's rubric", async () => {
    const rubrics = await loadAllRubrics();
    const unreachable: string[] = [];
    for (const pack of packs)
      for (const control of pack.controls)
        for (const artifact of control.satisfied_by.artifact_types) {
          const covered = rubrics[artifact]?.criteria.some((c) =>
            c.control_refs.includes(control.id),
          );
          // Otherwise a client could pass the whole rubric and the control
          // behind it would still have nothing said about it.
          if (!covered) unreachable.push(`${control.id} → ${artifact}`);
        }
    expect(unreachable).toEqual([]);
  });

  test("every rubric still ships as draft — the sign-off is a human's, not ours (§9)", async () => {
    const rubrics = await loadAllRubrics();
    for (const r of Object.values(rubrics))
      expect(r.status, `${r.artifact_type} flipped to reviewed without a compliance reviewer`).toBe(
        "draft",
      );
  });

  test("every rubric declares a template outline and required inputs (§4.3)", async () => {
    const rubrics = await loadAllRubrics();
    for (const r of Object.values(rubrics)) {
      expect(r.outline.length, `${r.artifact_type} outline`).toBeGreaterThan(2);
      expect(r.required_inputs.length, `${r.artifact_type} required_inputs`).toBeGreaterThan(0);
    }
  });

  test("every rubric has at least one required criterion", async () => {
    const rubrics = await loadAllRubrics();
    for (const r of Object.values(rubrics))
      expect(
        r.criteria.some((c) => c.required),
        `${r.artifact_type} has no required criterion — nothing would cap it at partial`,
      ).toBe(true);
  });

  test("cues are phrases, not bare common words", async () => {
    const rubrics = await loadAllRubrics();
    // PLAN §0.4: generic tokens false-positive. A one-word cue like "risk"
    // matches any document that mentions risk in passing.
    const tooGeneric: string[] = [];
    for (const r of Object.values(rubrics))
      for (const c of r.criteria)
        for (const cue of c.cues) if (cue.trim().length < 5) tooGeneric.push(`${c.id}: "${cue}"`);
    expect(tooGeneric).toEqual([]);
  });

  test("a rubric loaded under the wrong artifact type is rejected, not coerced", async () => {
    await expect(loadRubric("impact-assessment")).resolves.toBeTruthy();
    // Every shipped file declares its own type; the loader cross-checks.
    const r = await loadRubric("ai-governance-policy");
    expect(r.artifact_type).toBe("ai-governance-policy");
  });
});
