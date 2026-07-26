import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { GATE_CAP } from "@complyloop/shared";
import { runReport, runScan, runScore } from "../src/index.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine, fakeScanResult } from "./helpers.js";

const ASSESSED_AT = "2026-07-19T13:00:00.000Z";

async function fixtureFindingsPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
  const findingsPath = join(dir, "findings.json");
  await runScan({
    scanPath: FIXTURE_DIR,
    startedAt: "2026-07-19T12:00:00.000Z",
    repoLabel: "acme-fintech",
    includeContext: false,
    engine: fakeEngine([fakeDetection()]),
    outFile: findingsPath,
  });
  return findingsPath;
}

describe("runScore — the §5 1.6 teaser on the SDAIA checklist pack", () => {
  test("scan-only evidence lands red, gate-capped, with a top-3 gap list", async () => {
    const { assessment, teaser } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      assessedAt: ASSESSED_AT,
    });

    // gates (document controls, no documents yet) cap at GATE_CAP
    expect(assessment.score).toBeLessThanOrEqual(GATE_CAP);
    expect(assessment.zone).toBe("red");
    expect(assessment.capped_by_gates.sort()).toEqual(["SDAIA-PD-03", "SDAIA-PD-14"]);

    // the seeded violations opened their controls
    const state = (id: string) => assessment.controls.find((c) => c.id === id)!.state;
    expect(state("SDAIA-PD-18")).toBe("open"); // unlogged-model-call fired
    expect(state("SDAIA-BV-11")).toBe("open"); // unpinned-model fired
    expect(state("SDAIA-PID-03")).toBe("open"); // pii-in-prompt fired
    expect(state("SDAIA-BV-01")).toBe("open"); // no-eval-tests fired

    // teaser: headline + zone + top 3 only (the paywall boundary)
    expect(teaser).toContain(`Score ${assessment.score}/100 — RED · not tender-ready`);
    expect(teaser).toContain("Capped by open gates: SDAIA-PD-03, SDAIA-PD-14");
    expect(teaser).toContain("methodology DRAFT");
    expect(teaser).toContain(`Top 3 of ${assessment.gap_plan.length} gaps:`);
    expect(teaser.split("\n").filter((l) => /^\s+\d\./.test(l))).toHaveLength(3);
    // gates rank first in the teaser
    expect(teaser).toMatch(/1\.\s+\+\d+(\.\d+)? pts — SDAIA-PD-(03|14)/);
  });

  test("a clean repo's scan flips scan controls satisfied and lifts the teaser", async () => {
    // a detected AI system whose code is clean: logged call, pinned model,
    // no PII, eval tests present → no detector fires
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const { mkdir, writeFile: wf } = await import("node:fs/promises");
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "evals"), { recursive: true });
    await wf(
      join(dir, "src", "model.ts"),
      [
        'import OpenAI from "openai";',
        'import { logger } from "./logger.js";',
        "const client = new OpenAI();",
        "export async function summarize(doc: string) {",
        '  logger.info("model call", { model: "gpt-4o-2024-08-06" });',
        "  const r = await client.chat.completions.create({",
        '    model: "gpt-4o-2024-08-06",',
        '    messages: [{ role: "user", content: `Summarize: ${doc}` }],',
        "  });",
        "  return r.choices[0]?.message.content;",
        "}",
      ].join("\n"),
    );
    await wf(join(dir, "evals", "model.eval.ts"), 'test("model summarizes", () => {});\n');
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: dir,
      startedAt: "2026-07-19T12:00:00.000Z",
      repoLabel: "clean-repo",
      includeContext: false,
      engine: {
        scan: async () => fakeScanResult([fakeDetection({ filePath: "src/model.ts", lineNumber: 6 })]),
        walk: async () => ["src/model.ts", "evals/model.eval.ts"],
      },
      outFile: findingsPath,
    });

    const dirty = await runScore({ findingsPath: await fixtureFindingsPath(), assessedAt: ASSESSED_AT });
    const clean = await runScore({ findingsPath, assessedAt: ASSESSED_AT });
    const state = (a: typeof clean.assessment, id: string) =>
      a.controls.find((c) => c.id === id)!.state;
    expect(state(clean.assessment, "SDAIA-PD-18")).toBe("satisfied");
    expect(state(dirty.assessment, "SDAIA-PD-18")).toBe("open");
    expect(clean.assessment.gap_plan.length).toBeLessThan(dirty.assessment.gap_plan.length);
  });

  test("intake answers flow through --intake and move intake-sourced controls", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const intakePath = join(dir, "answers.json");
    await writeFile(
      intakePath,
      JSON.stringify({
        intake: "sdaia-intake",
        intake_version: "2025.1",
        client: "acme-fintech",
        answered_at: ASSESSED_AT,
        answers: { "Q-PD-01": "yes", "Q-PD-05": "yes" },
      }),
    );
    const { assessment } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      intakePath,
      assessedAt: ASSESSED_AT,
    });
    const state = (id: string) => assessment.controls.find((c) => c.id === id)!.state;
    expect(state("SDAIA-PD-01")).toBe("satisfied");
    expect(state("SDAIA-PD-05")).toBe("satisfied");
  });

  test("an unanswered intake question reads open_reason 'unassessed', not 'confirmed_gap'", async () => {
    // Regression: resolveAnswers() returns a full map over every question the
    // DEFINITION declares (defaulting an unanswered one to "open" — correct
    // for scoring). loadIntake used to forward that default as-is, which made
    // every unanswered intake control look ANSWERED to open_reason's
    // key-presence check — every intake gap in a report would read as a
    // confirmed failure instead of "you haven't told us yet". The score must
    // be identical either way; only open_reason should change.
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const intakePath = join(dir, "answers.json");
    await writeFile(
      intakePath,
      JSON.stringify({
        intake: "sdaia-intake",
        intake_version: "2025.1",
        client: "acme-fintech",
        answered_at: ASSESSED_AT,
        answers: { "Q-PD-01": "no" }, // answered "no" — a real, confirmed gap
      }),
    );
    const { assessment } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      intakePath,
      assessedAt: ASSESSED_AT,
    });
    const control = (id: string) => assessment.controls.find((c) => c.id === id)!;
    expect(control("SDAIA-PD-01").state).toBe("open");
    expect(control("SDAIA-PD-01").open_reason).toBe("confirmed_gap");
    // SDAIA-PD-05 was never in the answers file — unanswered, not failed
    expect(control("SDAIA-PD-05").state).toBe("open");
    expect(control("SDAIA-PD-05").open_reason).toBe("unassessed");
  });
});

describe("runReport — complyloop report emits HTML next to the findings file", () => {
  test("HTML report reflects the assessment and drafts a methodology watermark", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: FIXTURE_DIR,
      startedAt: "2026-07-19T12:00:00.000Z",
      repoLabel: "acme-fintech",
      includeContext: false,
      engine: fakeEngine([fakeDetection()]),
      outFile: findingsPath,
    });

    const { assessment, packStatus, htmlPath, pdfPath } = await runReport({
      findingsPath,
      assessedAt: ASSESSED_AT,
    });
    expect(packStatus).toBe("draft");
    expect(assessment.zone).toBe("red");
    expect(htmlPath).toBe(join(dir, "findings-report.html"));
    expect(pdfPath).toBeNull();

    const html = await readFile(htmlPath!, "utf-8");
    // A scan-only run assesses only the scan-touched controls — below the
    // coverage threshold, so the report withholds the number and says why
    // rather than printing a verdict it has not earned.
    expect(html).toContain("Not yet scoreable");
    expect(html).toContain("controls assessed");
    expect(html).not.toContain('<span class="score-number">');
    expect(html).toContain("METHODOLOGY DRAFT"); // pack is draft
    expect(html).toContain("PD.3"); // SDAIA gate named by question code
    expect(html).toContain("PD.14");
    // language discipline (§8.1) — never "compliant"
    expect(html.toLowerCase()).not.toContain("compliant");
    // determinism — the report never calls new Date(); the header carries
    // the caller-supplied assessed_at verbatim.
    expect(html).toContain(ASSESSED_AT);
  });

  test("--out redirects the HTML path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: FIXTURE_DIR,
      startedAt: "2026-07-19T12:00:00.000Z",
      repoLabel: "acme-fintech",
      includeContext: false,
      engine: fakeEngine([fakeDetection()]),
      outFile: findingsPath,
    });
    const out = join(dir, "custom.html");
    const { htmlPath, pdfPath } = await runReport({
      findingsPath,
      outPath: out,
      assessedAt: ASSESSED_AT,
    });
    expect(htmlPath).toBe(out);
    expect(pdfPath).toBeNull();
  });

  test("--locale ar renders RTL HTML", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: FIXTURE_DIR,
      startedAt: "2026-07-19T12:00:00.000Z",
      repoLabel: "acme-fintech",
      includeContext: false,
      engine: fakeEngine([fakeDetection()]),
      outFile: findingsPath,
    });
    const { htmlPath } = await runReport({
      findingsPath,
      locale: "ar",
      assessedAt: ASSESSED_AT,
    });
    const html = await readFile(htmlPath!, "utf-8");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('lang="ar"');
  });
});
