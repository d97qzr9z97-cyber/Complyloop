import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { MultiAssessment } from "@complyloop/shared";
import { renderMultiTeaser, runScan, runScore, runScoreMulti } from "../src/index.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine } from "./helpers.js";

/** PLAN.md §7.3 — one scan, N scores, one work plan. Proves the CLI plumbing,
 *  not the engine rules (those live in packages/scoring/test/multi.test.ts):
 *  batching frameworks must not change any single framework's number, and the
 *  combined JSON must be a valid MultiAssessment. */

const ASSESSED_AT = "2026-07-21T00:00:00.000Z";
const packPath = (rel: string) => new URL(rel, import.meta.url).pathname;
const SDAIA_PACK = packPath("../../frameworks/sdaia/controls/sdaia-ethics.json");
const PDPL_PACK = packPath("../../frameworks/pdpl-ksa/controls/pdpl-ksa.json");
const GREEN_DOCUMENTS = join(FIXTURE_DIR, "documents-green.json");

async function scanFixture(dir: string): Promise<string> {
  const findingsPath = join(dir, "findings.json");
  await runScan({
    scanPath: FIXTURE_DIR,
    startedAt: "2026-07-21T12:00:00.000Z",
    repoLabel: "acme-fintech",
    includeContext: false,
    engine: fakeEngine([fakeDetection()]),
    outFile: findingsPath,
  });
  return findingsPath;
}

const options = (findingsPath: string) => ({
  findingsPath,
  packPaths: [SDAIA_PACK, PDPL_PACK],
  assessedAt: ASSESSED_AT,
});

describe("runScoreMulti — one scan, two frameworks", () => {
  test("writes a valid multi-assessment beside the findings file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-"));
    const findingsPath = await scanFixture(dir);

    const { multi, outPath, packs } = await runScoreMulti(options(findingsPath));
    expect(outPath).toBe(join(dirname(findingsPath), "multi-assessment.json"));
    expect(packs.map((p) => p.framework)).toEqual(["sdaia-ethics", "pdpl-ksa"]);

    const onDisk = MultiAssessment.parse(JSON.parse(await readFile(outPath, "utf-8")));
    expect(onDisk).toEqual(multi);
    expect(multi.frameworks.map((f) => f.pack)).toEqual(["sdaia-ethics@2025.2", "pdpl-ksa@2023.1"]);
  });

  test("batching does not change a framework's own score", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-same-"));
    const findingsPath = await scanFixture(dir);
    const { multi } = await runScoreMulti(options(findingsPath));

    for (const [i, path] of [SDAIA_PACK, PDPL_PACK].entries()) {
      // Same evidence, scored alone — the number a single-pack run reports.
      const alone = await runScore({ findingsPath, packPath: path, assessedAt: ASSESSED_AT });
      const batched = multi.frameworks[i]!;
      expect(batched.score).toBe(alone.assessment.score);
      expect(batched.zone).toBe(alone.assessment.zone);
      expect(batched.raw_score).toBe(alone.assessment.raw_score);
      expect(batched.capped_by_gates).toEqual(alone.assessment.capped_by_gates);
    }
  });

  test("the work plan is shorter than the control list and cuts across frameworks", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-plan-"));
    const findingsPath = await scanFixture(dir);
    const { multi } = await runScoreMulti(options(findingsPath));

    const openControls = multi.frameworks.reduce((s, f) => s + f.gap_plan.length, 0);
    expect(openControls).toBeGreaterThan(multi.action_plan.length);
    const crossCutting = multi.action_plan.filter((a) => Object.keys(a.points).length > 1);
    expect(crossCutting.length).toBeGreaterThan(0);
    // Every action names a real unit; no framework may be invented.
    for (const action of multi.action_plan)
      for (const framework of Object.keys(action.points))
        expect(multi.frameworks.map((f) => f.pack)).toContain(framework);
  });

  test("one documents file reaches both frameworks", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-docs-"));
    const findingsPath = await scanFixture(dir);

    const scanOnly = await runScoreMulti(options(findingsPath));
    const withDocs = await runScoreMulti({ ...options(findingsPath), documentsPath: GREEN_DOCUMENTS });

    // The reviewed impact assessment closes SDAIA-PD-14 in one pack and PDPL's
    // own impact-assessment control in the other, so the shared action vanishes.
    expect(scanOnly.multi.action_plan.some((a) => a.key === "impact-assessment")).toBe(true);
    expect(withDocs.multi.action_plan.some((a) => a.key === "impact-assessment")).toBe(false);
    for (const framework of withDocs.multi.frameworks)
      expect(framework.coverage?.scoreable).toBe(true);
    expect(withDocs.multi.frameworks[0]!.score).toBeGreaterThan(
      scanOnly.multi.frameworks[0]!.score,
    );
  });

  test("refuses the same framework twice with a readable error", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-dup-"));
    const findingsPath = await scanFixture(dir);
    await expect(
      runScoreMulti({ ...options(findingsPath), packPaths: [SDAIA_PACK, SDAIA_PACK] }),
    ).rejects.toThrow(/same framework twice \(sdaia-ethics@2025\.2\)/);
  });

  test("is deterministic for a fixed assessed_at", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-determinism-"));
    const findingsPath = await scanFixture(dir);
    const a = await runScoreMulti(options(findingsPath));
    const b = await runScoreMulti(options(findingsPath));
    expect(a.multi).toEqual(b.multi);
  });

  test("honours an explicit outPath", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-out-"));
    const findingsPath = await scanFixture(dir);
    const outPath = join(dir, "custom", "multi.json");
    const { outPath: written } = await runScoreMulti({ ...options(findingsPath), outPath });
    expect(written).toBe(outPath);
    expect(MultiAssessment.parse(JSON.parse(await readFile(outPath, "utf-8")))).toBeTruthy();
  });
});

describe("renderMultiTeaser — data only, no layout", () => {
  test("withholds an unscoreable number instead of printing 0/100", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-teaser-"));
    const findingsPath = await scanFixture(dir);
    const { multi, packs } = await runScoreMulti(options(findingsPath));

    const text = renderMultiTeaser(multi, packs);
    expect(text).toContain("sdaia-ethics@2025.2");
    expect(text).toContain("pdpl-ksa@2023.1");
    // A scan alone assesses too little to publish a headline (§0.1).
    expect(text).toContain("not yet scoreable");
    expect(text).not.toMatch(/\b0\/100\b/);
    expect(text).toContain("action plan:");
  });

  test("prints one labelled number per framework once documents land", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-multi-teaser-docs-"));
    const findingsPath = await scanFixture(dir);
    const { multi, packs } = await runScoreMulti({
      ...options(findingsPath),
      documentsPath: GREEN_DOCUMENTS,
    });

    const text = renderMultiTeaser(multi, packs);
    expect(text).not.toContain("not yet scoreable");
    const lines = text.split("\n").filter((l) => l.includes("/100"));
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/\d+\/100 (RED|YELLOW|GREEN)/);
  });
});
