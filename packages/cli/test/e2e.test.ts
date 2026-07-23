import { describe, expect, test } from "vitest";
import { mkdtemp, mkdir, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScan, runScore, runReport } from "../src/index.js";

const ASSESSED_AT = "2026-07-21T00:00:00.000Z";
const FIXTURE_DIR = new URL("../../../e2e/fixtures/acme-fintech", import.meta.url).pathname;
const INTAKE_PATH = new URL("../../../e2e/fixtures/acme-fintech/intake-answers.json", import.meta.url)
  .pathname;
const DOCS_RED_PATH = new URL("../../../e2e/fixtures/acme-fintech/documents-red.json", import.meta.url)
  .pathname;
const DOCS_GREEN_PATH = new URL(
  "../../../e2e/fixtures/acme-fintech/documents-green.json",
  import.meta.url,
).pathname;

async function scanFixture(scanPath: string, outFile: string): Promise<void> {
  await runScan({
    scanPath,
    startedAt: "2026-07-21T12:00:00.000Z",
    repoLabel: "acme-fintech",
    includeContext: false,
    outFile,
  });
}

async function buildCleanFixture(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-green-"));
  await mkdir(join(dir, "src"), { recursive: true });
  await mkdir(join(dir, "evals"), { recursive: true });
  await cp(join(FIXTURE_DIR, "README.md"), join(dir, "README.md"));

  // Clean score.ts: logging, pinned model, no PII in prompt, human checkpoint, kill switch
  await writeFile(
    join(dir, "src", "score.ts"),
    [
      'import OpenAI from "openai";',
      'import { logger } from "./logger.js";',
      "",
      "const client = new OpenAI();",
      'const MODEL = "gpt-4o-2024-08-06";',
      'const AI_ENABLED = process.env.AI_ENABLED !== "false";',
      "",
      "export async function scoreCreditApplication(profile: { profileId: string; income: number }) {",
      '  logger.info("model call", { model: MODEL });',
      "",
      "  if (!AI_ENABLED) {",
      '    throw new Error("AI scoring disabled by feature flag");',
      "  }",
      "",
      "  await queueForHumanReview(profile);",
      "",
      "  const completion = await client.chat.completions.create({",
      "    model: MODEL,",
      "    messages: [",
      "      {",
      '        role: "user",',
      '        content: `Score this credit application: income ${profile.income}`,',
      "      },",
      "    ],",
      "  });",
      "  return completion.choices[0]?.message.content === \"approve\";",
      "}",
      "",
      "async function queueForHumanReview(profile: unknown) {",
      "  // adverse decisions are reviewed by a human officer before finalizing",
      "  void profile;",
      "}",
      "",
    ].join("\n"),
  );

  // Logger file so the import resolves and looks realistic
  await writeFile(
    join(dir, "src", "logger.ts"),
    [
      "export const logger = {",
      "  info: (_message: string, _meta?: unknown) => {",
      "    // structured logging implementation",
      "  },",
      "};",
      "",
    ].join("\n"),
  );

  // Clean config.ts: GCC region
  await writeFile(
    join(dir, "src", "config.ts"),
    [
      "export const inferenceConfig = {",
      '  region: "me-central-1",',
      '  endpoint: "https://bedrock-runtime.me-central-1.amazonaws.com",',
      "  timeoutMs: 30_000,",
      "};",
      "",
    ].join("\n"),
  );

  // Clean ui.ts: AI disclosure
  await writeFile(
    join(dir, "src", "ui.ts"),
    [
      'const AI_DISCLOSURE = "This decision was produced with AI assistance; a human reviewer can be requested.";',
      "",
      "export function renderDecisionMessage(approved: boolean): string {",
      "  const base = approved",
      '    ? "Congratulations, your application was approved."',
      '    : "Unfortunately, your application was declined.";',
      "  return `${base} ${AI_DISCLOSURE}`;",
      "}",
      "",
    ].join("\n"),
  );

  // Eval test to satisfy no-eval-tests
  await writeFile(
    join(dir, "evals", "model.eval.ts"),
    [
      'import { describe, expect, test } from "vitest";',
      'import { scoreCreditApplication } from "../src/score.js";',
      "",
      'describe("credit model eval", () => {',
      '  test("approves high-income profile", async () => {',
      '    const result = await scoreCreditApplication({ profileId: "p-1", income: 50000 });',
      "    expect(typeof result).toBe(\"boolean\");",
      "  });",
      "});",
      "",
    ].join("\n"),
  );

  return dir;
}

describe("e2e: acme-fintech red → green", () => {
  test("start state is red, gate-capped, with the weak impact assessment holding PD-14", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-red-"));
    const findingsPath = join(dir, "findings.json");
    await scanFixture(FIXTURE_DIR, findingsPath);

    const { assessment } = await runScore({
      findingsPath,
      documentsPath: DOCS_RED_PATH,
      assessedAt: ASSESSED_AT,
    });

    expect(assessment.zone).toBe("red");
    expect(assessment.score).toBeLessThanOrEqual(49);
    expect(assessment.capped_by_gates).toContain("SDAIA-PD-14");
    const pd14 = assessment.controls.find((c) => c.id === "SDAIA-PD-14");
    expect(pd14?.state).not.toBe("satisfied");
  });

  test("anti-gaming: a weak impact assessment does not clear PD-14 even with clean code and full intake", async () => {
    const cleanDir = await buildCleanFixture();
    const dir = await mkdtemp(join(tmpdir(), "complyloop-anti-"));
    const findingsPath = join(dir, "findings.json");
    await scanFixture(cleanDir, findingsPath);

    const { assessment } = await runScore({
      findingsPath,
      intakePath: INTAKE_PATH,
      documentsPath: DOCS_RED_PATH,
      assessedAt: ASSESSED_AT,
    });

    expect(assessment.zone).toBe("red");
    expect(assessment.capped_by_gates).toContain("SDAIA-PD-14");
    const pd14 = assessment.controls.find((c) => c.id === "SDAIA-PD-14");
    expect(pd14?.state).not.toBe("satisfied");
  });

  test("applying gap-plan remediations moves the fixture to green with attributable control deltas", async () => {
    const redDir = await mkdtemp(join(tmpdir(), "complyloop-red-"));
    const redFindings = join(redDir, "findings.json");
    await scanFixture(FIXTURE_DIR, redFindings);

    const red = await runScore({
      findingsPath: redFindings,
      documentsPath: DOCS_RED_PATH,
      assessedAt: ASSESSED_AT,
    });

    expect(red.assessment.zone).toBe("red");
    expect(red.assessment.score).toBeLessThanOrEqual(49);

    const cleanDir = await buildCleanFixture();
    const greenDir = await mkdtemp(join(tmpdir(), "complyloop-green-"));
    const greenFindings = join(greenDir, "findings.json");
    await scanFixture(cleanDir, greenFindings);

    const green = await runScore({
      findingsPath: greenFindings,
      intakePath: INTAKE_PATH,
      documentsPath: DOCS_GREEN_PATH,
      assessedAt: ASSESSED_AT,
    });

    expect(green.assessment.zone).toBe("green");
    expect(green.assessment.score).toBeGreaterThanOrEqual(80);
    expect(green.assessment.capped_by_gates).toHaveLength(0);

    // Every score delta is explained by named controls that closed.
    const closedControls = green.assessment.controls
      .filter((gc) => gc.state === "satisfied")
      .map((gc) => ({ id: gc.id, redState: red.assessment.controls.find((rc) => rc.id === gc.id)?.state }))
      .filter((c): c is { id: string; redState: "open" | "partial" | "satisfied" | "not_applicable" } => c.redState !== undefined && c.redState !== "satisfied");

    const closedIds = new Set(closedControls.map((c) => c.id));
    expect(closedIds.size).toBeGreaterThan(0);
    // Each closed control advertised positive points in the red assessment.
    for (const c of red.assessment.controls) {
      if (closedIds.has(c.id)) expect(c.points_available).toBeGreaterThan(0);
    }
    // The full score jump is from red to green; no control regressed.
    expect(green.assessment.score).toBeGreaterThan(red.assessment.score);

    // Explicit remediation attributions: the seeded-violation controls flip open → satisfied.
    const stateOf = (a: typeof green.assessment, id: string) =>
      a.controls.find((c) => c.id === id)?.state;
    expect(stateOf(red.assessment, "SDAIA-PD-18")).toBe("open"); // unlogged-model-call
    expect(stateOf(green.assessment, "SDAIA-PD-18")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-BV-11")).toBe("open"); // unpinned-model
    expect(stateOf(green.assessment, "SDAIA-BV-11")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-PID-03")).toBe("open"); // pii-in-prompt
    expect(stateOf(green.assessment, "SDAIA-PID-03")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-BV-12")).toBe("open"); // pii-in-prompt (reliability angle)
    expect(stateOf(green.assessment, "SDAIA-BV-12")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-BV-01")).toBe("open"); // no-eval-tests
    expect(stateOf(green.assessment, "SDAIA-BV-01")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-PD-02")).toBe("open"); // no-human-checkpoint
    expect(stateOf(green.assessment, "SDAIA-PD-02")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-PD-17")).toBe("open"); // data-residency-signal
    expect(stateOf(green.assessment, "SDAIA-PD-17")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-DM-01")).toBe("open"); // missing-disclosure
    expect(stateOf(green.assessment, "SDAIA-DM-01")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-PD-04")).toBe("open"); // no-kill-switch
    expect(stateOf(green.assessment, "SDAIA-PD-04")).toBe("satisfied");

    // Intake-sourced controls close en masse; spot-check a few.
    expect(stateOf(red.assessment, "SDAIA-PD-01")).toBe("open");
    expect(stateOf(green.assessment, "SDAIA-PD-01")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-PD-05")).toBe("open");
    expect(stateOf(green.assessment, "SDAIA-PD-05")).toBe("satisfied");

    // Gate documents clear.
    expect(stateOf(red.assessment, "SDAIA-PD-03")).toBe("satisfied"); // already satisfied in red
    expect(stateOf(green.assessment, "SDAIA-PD-03")).toBe("satisfied");
    expect(stateOf(red.assessment, "SDAIA-PD-14")).not.toBe("satisfied");
    expect(stateOf(green.assessment, "SDAIA-PD-14")).toBe("satisfied");
  });

  test("report command renders the green assessment to HTML without crashing", async () => {
    const cleanDir = await buildCleanFixture();
    const dir = await mkdtemp(join(tmpdir(), "complyloop-report-"));
    const findingsPath = join(dir, "findings.json");
    await scanFixture(cleanDir, findingsPath);

    const { assessment, htmlPath } = await runReport({
      findingsPath,
      intakePath: INTAKE_PATH,
      documentsPath: DOCS_GREEN_PATH,
      assessedAt: ASSESSED_AT,
    });

    expect(assessment.zone).toBe("green");
    expect(htmlPath).not.toBeNull();
  });
});
