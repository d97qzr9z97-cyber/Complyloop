import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { FindingsFile, MAX_CONTEXT_CHARS } from "@complyloop/shared";
import { runScan, type ScanCommandOptions } from "../src/index.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine } from "./helpers.js";

const STARTED_AT = "2026-07-19T12:00:00.000Z";

const baseOpts = (over: Partial<ScanCommandOptions> = {}): ScanCommandOptions => ({
  scanPath: FIXTURE_DIR,
  startedAt: STARTED_AT,
  repoLabel: "acme-fintech",
  includeContext: true,
  engine: fakeEngine([fakeDetection()]),
  ...over,
});

describe("runScan on the seeded fixture (fake engine → real detectors)", () => {
  test("emits a schema-valid findings file with the seeded violations", async () => {
    const { file, detectionCount } = await runScan(baseOpts());
    expect(detectionCount).toBe(1);

    const detectors = file.findings.map((f) => f.detector).sort();
    expect(detectors).toEqual(
      [
        "data-residency-signal",
        "missing-disclosure",
        "no-eval-tests",
        "no-human-checkpoint",
        "no-kill-switch",
        "pii-in-prompt",
        "unlogged-model-call",
        "unpinned-model",
      ].sort(),
    );

    // §4.1 contract: ids, system attachment, meta
    expect(file.findings.map((f) => f.id)).toEqual(
      ["f-001", "f-002", "f-003", "f-004", "f-005", "f-006", "f-007", "f-008"],
    );
    expect(file.scan).toMatchObject({
      tool_version: "0.3.1",
      started_at: STARTED_AT,
      repo_label: "acme-fintech",
      context_included: true,
    });
    expect(file.systems).toHaveLength(1);
    expect(file.systems[0]).toMatchObject({ id: "sys-1", kind: "llm_api" });

    // §4.1: `system` is optional. Findings inside a detected system's files are
    // attributed to it; findings elsewhere (e.g. residency signals in config,
    // repo-level findings) legitimately carry none.
    const systemOf = (detector: string) =>
      file.findings.find((f) => f.detector === detector)?.system;
    expect(systemOf("unlogged-model-call")).toBe("sys-1");
    expect(systemOf("pii-in-prompt")).toBe("sys-1");
    expect(systemOf("data-residency-signal")).toBeUndefined();

    // output validates standalone (platform boundary)
    expect(() => FindingsFile.parse(JSON.parse(JSON.stringify(file)))).not.toThrow();
  });

  test("context lines are capped at 120 chars", async () => {
    const { file } = await runScan(baseOpts());
    for (const f of file.findings)
      if (f.context !== undefined) expect(f.context.length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS);
  });

  test("--no-context strips every context line", async () => {
    const { file } = await runScan(baseOpts({ includeContext: false }));
    expect(file.scan.context_included).toBe(false);
    expect(file.findings.every((f) => f.context === undefined)).toBe(true);
  });

  test("writes the findings file to disk when outFile is given", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const outFile = join(dir, "findings.json");
    await runScan(baseOpts({ outFile }));
    const written = FindingsFile.parse(JSON.parse(await readFile(outFile, "utf-8")));
    expect(written.complyloop_findings).toBe("1.0");
    expect(written.findings.length).toBeGreaterThan(0);
  });

  test("a repo with no AI detections yields empty systems and findings", async () => {
    const { file } = await runScan(baseOpts({ engine: fakeEngine([]) }));
    // detectors still run (no-eval-tests fires on any repo without eval tests)
    expect(file.systems).toEqual([]);
    expect(file.findings.every((f) => f.system === undefined)).toBe(true);
  });
});
