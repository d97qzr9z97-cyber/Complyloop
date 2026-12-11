import { createHash } from "node:crypto";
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

    // The teaser withholds the number, because scan-only coverage is 12.6% and
    // §0 decided a score below SCOREABLE_MIN_COVERAGE is not published.
    //
    // This assertion previously read `Score 0/100 — RED · not tender-ready` and
    // it was WRONG: it pinned the non-TTY path emitting exactly the number the
    // gauge panel already withheld, so a piped or CI run told a first-time user
    // their codebase scored zero when nobody had asked them anything yet. The
    // engine was right all along — `assessment.coverage.scoreable` is false
    // here — only this renderer ignored it.
    expect(assessment.coverage!.scoreable).toBe(false);
    expect(teaser).not.toContain("Score 0/100");
    expect(teaser).not.toContain("not tender-ready");
    expect(teaser).toMatch(/Not yet scoreable — \d+% of controls assessed/);
    // A cap only binds a number that exists; claiming one beside a withheld
    // score reads as "you scored 0 because of these gates".
    expect(teaser).not.toContain("Capped by open gates");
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

  test("declared documents flow through --documents and move their whole control cluster", async () => {
    // Artifact-first (PLAN §0.5): one document answer moves every control that
    // names it. SDAIA's 58 per-control questions are gone; this is the channel
    // that replaced them.
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const documentsPath = join(dir, "documents.json");
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "acme-fintech",
        assessed_at: ASSESSED_AT,
        documents: { "human-oversight-procedure": "satisfied", "training-record": "satisfied" },
      }),
    );
    const { assessment } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      documentsPath,
      assessedAt: ASSESSED_AT,
    });
    const state = (id: string) => assessment.controls.find((c) => c.id === id)!.state;
    expect(state("SDAIA-PD-01")).toBe("satisfied"); // human-oversight-procedure
    expect(state("SDAIA-PD-07")).toBe("satisfied"); // training-record
    expect(state("SDAIA-DM-05")).toBe("satisfied"); // training-record, other end of the cluster
  });

  test("a self-declared document is partial, never satisfied", async () => {
    // The free tier cannot read the document, so it must not claim to have.
    // Only a human or Phase 2 doc analysis writes `satisfied` (§6 2.1).
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const documentsPath = join(dir, "documents.json");
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "acme-fintech",
        assessed_at: ASSESSED_AT,
        documents: { "human-oversight-procedure": "partial" },
      }),
    );
    const { assessment } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      documentsPath,
      assessedAt: ASSESSED_AT,
    });
    expect(assessment.controls.find((c) => c.id === "SDAIA-PD-01")!.state).toBe("partial");
  });

  test("an artifact nobody was asked about reads 'unassessed', one answered 'no' reads 'confirmed_gap'", async () => {
    // The distinction that keeps the report honest: "you have not told us yet"
    // is not "we checked and it falls short". Both earn zero; only the client
    // action differs.
    const dir = await mkdtemp(join(tmpdir(), "complyloop-"));
    const documentsPath = join(dir, "documents.json");
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "acme-fintech",
        assessed_at: ASSESSED_AT,
        // answered "we do not have one" — a real, confirmed gap
        documents: { "human-oversight-procedure": "open" },
      }),
    );
    const { assessment } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      documentsPath,
      assessedAt: ASSESSED_AT,
    });
    const control = (id: string) => assessment.controls.find((c) => c.id === id)!;
    expect(control("SDAIA-PD-01").state).toBe("open");
    expect(control("SDAIA-PD-01").open_reason).toBe("confirmed_gap");
    // training-record was never answered — unanswered, not failed
    expect(control("SDAIA-PD-07").state).toBe("open");
    expect(control("SDAIA-PD-07").open_reason).toBe("unassessed");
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

describe("runScore — the inputs are reproducible", () => {
  const documentsFile = (state: "partial" | "satisfied") =>
    JSON.stringify({
      client: "acme-fintech",
      assessed_at: ASSESSED_AT,
      documents: { "impact-assessment": state },
    });

  test("a documents file is recorded by path AND by content hash", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-inputs-"));
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: FIXTURE_DIR,
      startedAt: "2026-07-19T12:00:00.000Z",
      repoLabel: "acme-fintech",
      includeContext: false,
      engine: fakeEngine([fakeDetection()]),
      outFile: findingsPath,
    });
    const documentsPath = join(dir, "documents.json");
    await writeFile(documentsPath, documentsFile("partial"));
    const expected = `sha256:${createHash("sha256").update(await readFile(documentsPath, "utf-8")).digest("hex")}`;

    const { assessment } = await runScore({ findingsPath, documentsPath, assessedAt: ASSESSED_AT });
    // The path says where it came from; the hash says what was read (§8.6).
    expect(assessment.inputs.documents).toEqual([documentsPath]);
    expect(assessment.inputs.documents_hash).toBe(expected);

    // Editing the file is a different input even though the path is unchanged —
    // without the hash the two assessments would be indistinguishable.
    await writeFile(documentsPath, documentsFile("satisfied"));
    const edited = await runScore({ findingsPath, documentsPath, assessedAt: ASSESSED_AT });
    expect(edited.assessment.inputs.documents_hash).not.toBe(expected);
  });

  test("no documents file means no hash, and still a valid assessment", async () => {
    const { assessment } = await runScore({
      findingsPath: await fixtureFindingsPath(),
      assessedAt: ASSESSED_AT,
    });
    expect(assessment.inputs.documents).toEqual([]);
    expect(assessment.inputs.documents_hash).toBeUndefined();
  });
});
