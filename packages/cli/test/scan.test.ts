import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { FindingsFile, MAX_CONTEXT_CHARS } from "@complyloop/shared";
import { runScan, type ScanCommandOptions, type ScanProgress } from "../src/index.js";
import { systimaEngine } from "../src/engine.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine, fakeScanResult } from "./helpers.js";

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
      detectors_run: [
        "unlogged-model-call",
        "pii-in-prompt",
        "unpinned-model",
        "no-eval-tests",
        "no-human-checkpoint",
        "data-residency-signal",
        "missing-disclosure",
        "no-kill-switch",
      ],
    });
    // sys-1 = the SDK-imported system; sys-2 = the Bedrock endpoint in config.ts
    expect(file.systems).toHaveLength(2);
    expect(file.systems[0]).toMatchObject({ id: "sys-1", kind: "llm_api" });
    expect(file.systems[1]).toMatchObject({ id: "sys-2", frameworks_detected: ["http-ai-endpoint"] });

    // §4.1: findings are attributed to the system whose entry points contain
    // them. The residency signal lands on sys-2 because the Bedrock endpoint in
    // config.ts IS that system — exactly the attribution a report needs.
    // `system` stays optional: repo-level findings (missing-disclosure on
    // src/ui.ts) belong to no single system.
    const systemOf = (detector: string) =>
      file.findings.find((f) => f.detector === detector)?.system;
    expect(systemOf("unlogged-model-call")).toBe("sys-1");
    expect(systemOf("pii-in-prompt")).toBe("sys-1");
    expect(systemOf("data-residency-signal")).toBe("sys-2");
    expect(systemOf("missing-disclosure")).toBeUndefined();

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

  test("no engine detections still surfaces AI reached over HTTP", async () => {
    // The fixture's config.ts points at a Bedrock endpoint. Even with the
    // engine finding nothing (no SDK import), that must not scan as clean —
    // a false all-clear is worse than a false positive (PLAN §0).
    const { file } = await runScan(baseOpts({ engine: fakeEngine([]) }));
    expect(file.systems).toHaveLength(1);
    expect(file.systems[0]).toMatchObject({
      kind: "other",
      frameworks_detected: ["http-ai-endpoint"],
      entry_points: ["src/config.ts"],
    });
  });

  test("a repo with genuinely no AI yields no systems", async () => {
    const { file } = await runScan(
      baseOpts({ engine: { scan: async () => fakeScanResult([]), walk: async () => ["src/ui.ts"] } }),
    );
    expect(file.systems).toEqual([]);
    expect(file.findings.every((f) => f.system === undefined)).toBe(true);
  });
});

describe("runScan — onProgress event stream (§0 UX)", () => {
  test("emits walk → translate → detect(×N) → write in order with stable fields", async () => {
    const events: ScanProgress[] = [];
    const eventsPathOrder: ScanProgress["phase"][] = [];
    const tmp = await mkdtemp(join(tmpdir(), "complyloop-progress-"));
    const out = join(tmp, "findings.json");
    await runScan(
      baseOpts({
        outFile: out,
        onProgress: (e) => {
          events.push(e);
          eventsPathOrder.push(e.phase);
        },
      }),
    );

    // Stage 1: the phase order must be walk → translate → (detect × DETECTORS) → write.
    // We assert the order strictly by checking sorted unique phases preserve walk < translate < any detect < write.
    const phases = eventsPathOrder;
    const lastWalk = phases.lastIndexOf("walk");
    const lastTranslate = phases.lastIndexOf("translate");
    const firstDetect = phases.indexOf("detect");
    const firstWrite = phases.indexOf("write");
    expect(lastWalk).toBeGreaterThanOrEqual(0);
    expect(lastTranslate).toBeGreaterThan(lastWalk);
    expect(firstDetect).toBeGreaterThan(lastTranslate);
    expect(firstWrite).toBeGreaterThan(firstDetect);

    // Stage 2: there are exactly 8 detector events (one per DETECTOR).
    const detectEvents = events.filter((e): e is Extract<ScanProgress, { phase: "detect" }> => e.phase === "detect");
    expect(detectEvents).toHaveLength(8);
    // each detector id appears once
    const ids = new Set(detectEvents.map((e) => e.detector));
    expect(ids.size).toBe(8);
    expect(detectEvents.map((e) => e.detector)).toEqual([
      "unlogged-model-call",
      "pii-in-prompt",
      "unpinned-model",
      "no-eval-tests",
      "no-human-checkpoint",
      "data-residency-signal",
      "missing-disclosure",
      "no-kill-switch",
    ]);

    // Stage 3: walk event carries the file count; write event carries the out path.
    const walkEvent = events.find((e): e is Extract<ScanProgress, { phase: "walk" }> => e.phase === "walk")!;
    expect(walkEvent.files).toBeGreaterThan(0);
    const writeEvent = events.find((e): e is Extract<ScanProgress, { phase: "write" }> => e.phase === "write")!;
    expect(writeEvent.out).toBe(out);

    // Stage 4: a `--no-context` style run still emits the same phases — UX must
    // never depend on context-stripped flag shape; only events of the same
    // structure are emitted. Re-run with includeContext:false to prove stability.
    const events2: ScanProgress[] = [];
    const out2 = join(tmp, "findings2.json");
    await runScan(
      baseOpts({
        outFile: out2,
        includeContext: false,
        onProgress: (e) => events2.push(e),
      }),
    );
    expect(events2.map((e) => e.phase)).toEqual(events.map((e) => e.phase));
  });
});

describe("runScan — scan path validation (fail fast, §3 boundaries)", () => {
  // Regression: both the engine and the walker return empty for a path that
  // does not exist, so a typo'd (or wrongly-relative) target used to render as
  // a clean "scanned 0 files, 0 findings" — a false all-clear from a
  // compliance scanner. It must throw instead.
  test("throws on a path that does not exist", async () => {
    await expect(
      runScan(baseOpts({ scanPath: join(FIXTURE_DIR, "does-not-exist-xyz") })),
    ).rejects.toThrow(/scan path does not exist/);
  });

  test("throws when the path is a file rather than a directory", async () => {
    await expect(
      runScan(baseOpts({ scanPath: join(FIXTURE_DIR, "README.md") })),
    ).rejects.toThrow(/not a directory/);
  });

  test("accepts the fixture directory", async () => {
    const { file } = await runScan(baseOpts());
    expect(file.scan.file_count).toBeGreaterThan(0);
  });

  test("does not read a source file through a symlink escaping the scan root", async () => {
    const root = await mkdtemp(join(tmpdir(), "complyloop-symlink-root-"));
    const outside = await mkdtemp(join(tmpdir(), "complyloop-symlink-outside-"));
    await mkdir(join(root, "src"));
    await writeFile(join(outside, "secret.ts"), "const secret = true;\n", "utf-8");
    await symlink(join(outside, "secret.ts"), join(root, "src", "secret.ts"));

    await expect(
      runScan(
        baseOpts({
          scanPath: root,
          engine: fakeEngine([], ["src/secret.ts"]),
        }),
      ),
    ).rejects.toThrow(/symlink|outside scan root/i);
  });

  test("walks a project with protected-style directories without exposing them", async () => {
    const root = await mkdtemp(join(tmpdir(), "complyloop-protected-root-"));
    await mkdir(join(root, ".Trash"));
    await writeFile(join(root, ".Trash", "private.ts"), "const privateValue = true;\n");
    await writeFile(join(root, "app.ts"), "export const app = true;\n");

    const walked = await systimaEngine.walk(root);

    expect(walked).not.toContain(".Trash/private.ts");
    expect(walked).toContain("app.ts");
  });
});

describe("runScan — application endpoint inventory", () => {
  test("records routes with AI and personal-data flags from the same files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-endpoints-"));
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(
      join(dir, "src", "server.ts"),
      [
        "import OpenAI from 'openai';",
        "const client = new OpenAI();",
        "app.post('/api/chat', requireAuth, async (req, res) => {",
        "  const r = await client.chat.completions.create({ model: 'gpt-4o-2024-08-06' });",
        "  res.json(r);",
        "});",
        "app.get('/api/users/:id', (req, res) => res.json({ email: req.query.email }));",
      ].join("\n"),
    );
    const { file } = await runScan({
      scanPath: dir,
      startedAt: STARTED_AT,
      repoLabel: "endpoint-fixture",
      includeContext: true,
      engine: fakeEngine([fakeDetection({ filePath: "src/server.ts" })], ["src/server.ts"]),
    });
    const endpoints = file.discovered?.endpoints ?? [];
    expect(endpoints.map((e) => `${e.method} ${e.route}`)).toEqual([
      "POST /api/chat",
      "GET /api/users/:id",
    ]);
    expect(endpoints[0]).toMatchObject({
      framework: "express",
      ai_related: true,
      personal_data_related: true,
      auth_signal: true,
      rate_limit_signal: false,
    });
    expect(endpoints[0]?.line).toBe(3);
    expect(endpoints[1]).toMatchObject({
      framework: "express",
      ai_related: true,
      personal_data_related: true,
    });
  });
});
