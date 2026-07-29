import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { GATE_CAP } from "@complyloop/shared";
import { runScan, runScore, runReport } from "../src/index.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine } from "./helpers.js";

/** Proves the pdpl-ksa pack (PLAN.md §0 next-milestone) works end-to-end
 * through the existing pack-agnostic CLI plumbing (`--pack`/`--intake-def`) —
 * no CLI code changes were needed to add a second framework. Reuses the same
 * acme-fintech fixture as the SDAIA e2e test: `src/config.ts` seeds a
 * foreign region (`us-east-1`), so PDPL-ART-29 (cross-border transfer) and
 * SDAIA-PD-17 fire from the SAME scan evidence via the same detector, proving
 * Article 29 is now reachable on its own citation rather than only via the
 * ethics checklist. */

const ASSESSED_AT = "2026-07-21T00:00:00.000Z";
const PDPL_PACK_PATH = new URL(
  "../../frameworks/pdpl-ksa/controls/pdpl-ksa.json",
  import.meta.url,
).pathname;
const PDPL_INTAKE_DEF_PATH = new URL(
  "../../intake/definitions/pdpl-ksa-intake.json",
  import.meta.url,
).pathname;

async function scanFixture(scanPath: string, outFile: string): Promise<void> {
  await runScan({
    scanPath,
    startedAt: "2026-07-21T12:00:00.000Z",
    repoLabel: "acme-fintech",
    includeContext: false,
    engine: fakeEngine([fakeDetection()]),
    outFile,
  });
}

describe("pdpl-ksa pack — scores through the existing pack-agnostic CLI", () => {
  test("scan-only evidence: ART-29 (cross-border transfer) fires from the same signal as SDAIA-PD-17", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-pdpl-"));
    const findingsPath = join(dir, "findings.json");
    await scanFixture(FIXTURE_DIR, findingsPath);

    const { assessment } = await runScore({
      findingsPath,
      packPath: PDPL_PACK_PATH,
      assessedAt: ASSESSED_AT,
    });

    expect(assessment.pack).toBe("pdpl-ksa@2023.1");
    const art29 = assessment.controls.find((c) => c.id === "PDPL-ART-29")!;
    expect(art29.state).toBe("open");
    expect(art29.open_reason).toBe("confirmed_gap");
    // it is a gate, so an open ART-29 caps the headline
    expect(assessment.capped_by_gates).toContain("PDPL-ART-29");
    expect(assessment.score).toBeLessThanOrEqual(GATE_CAP);
  });

  test("fixing the residency signal clears ART-29, same as it clears SDAIA-PD-17", async () => {
    const cleanDir = await mkdtemp(join(tmpdir(), "complyloop-pdpl-clean-"));
    await writeFile(
      join(cleanDir, "config.js"),
      [
        "export const inferenceConfig = {",
        '  region: "me-central-1",',
        '  endpoint: "https://bedrock-runtime.me-central-1.amazonaws.com",',
        "};",
      ].join("\n"),
    );
    const findingsPath = join(cleanDir, "findings.json");
    await runScan({
      scanPath: cleanDir,
      startedAt: "2026-07-21T12:00:00.000Z",
      repoLabel: "clean-region",
      includeContext: false,
      outFile: findingsPath,
    });

    // ART-29 is a hybrid: a clean detector clears the CODE half, but Article
    // 29(2) also demands a recorded adequacy assessment and a minimum-necessary
    // justification that no scanner can see — so the control stays open, and
    // honestly labelled "unassessed", until the client answers.
    const scanOnly = await runScore({
      findingsPath,
      packPath: PDPL_PACK_PATH,
      assessedAt: ASSESSED_AT,
    });
    const scanOnly29 = scanOnly.assessment.controls.find((c) => c.id === "PDPL-ART-29")!;
    expect(scanOnly29.state).toBe("open");
    expect(scanOnly29.open_reason).toBe("unassessed");

    // Declaring the data-protection record is a CLAIM, not evidence: it moves
    // ART-29 to partial, and a gate that is only partial still caps.
    const documentsPath = join(cleanDir, "documents.json");
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "clean-region",
        assessed_at: ASSESSED_AT,
        documents: { "data-protection-record": "partial" },
      }),
    );
    const declared = await runScore({
      findingsPath,
      packPath: PDPL_PACK_PATH,
      documentsPath,
      assessedAt: ASSESSED_AT,
    });
    expect(declared.assessment.controls.find((c) => c.id === "PDPL-ART-29")!.state).toBe("partial");

    // A reviewed record closes it — the upgrade path a declaration cannot take.
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "clean-region",
        assessed_at: ASSESSED_AT,
        documents: { "data-protection-record": "satisfied" },
      }),
    );
    const { assessment } = await runScore({
      findingsPath,
      packPath: PDPL_PACK_PATH,
      documentsPath,
      assessedAt: ASSESSED_AT,
    });
    const art29 = assessment.controls.find((c) => c.id === "PDPL-ART-29")!;
    expect(art29.state).toBe("satisfied");
    expect(assessment.capped_by_gates).not.toContain("PDPL-ART-29");
  });

  test("the activity questions move the five conditional articles, using the pdpl-ksa-intake definition", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-pdpl-intake-"));
    const findingsPath = join(dir, "findings.json");
    await scanFixture(FIXTURE_DIR, findingsPath);

    const intakePath = join(dir, "pdpl-answers.json");
    await writeFile(
      intakePath,
      JSON.stringify({
        intake: "pdpl-ksa-intake",
        intake_version: "2023.1",
        client: "acme-fintech",
        answered_at: ASSESSED_AT,
        // Only the activity-gated articles still ask a question — everything
        // else in this pack is artifact-evidenced (PLAN §0.5).
        answers: { "Q-ART-23": "na", "Q-ART-24": "na", "Q-ART-25": "yes" },
      }),
    );

    const { assessment } = await runScore({
      findingsPath,
      packPath: PDPL_PACK_PATH,
      intakePath,
      intakeDefPath: PDPL_INTAKE_DEF_PATH,
      assessedAt: ASSESSED_AT,
    });
    const state = (id: string) => assessment.controls.find((c) => c.id === id)?.state;
    // "not applicable" (health/credit data not processed) is a scoping FACT
    // with nothing left to verify, so it resolves clean.
    expect(state("PDPL-ART-23")).toBe("satisfied");
    expect(state("PDPL-ART-24")).toBe("satisfied");
    // But claiming the practice IS in place is a self-declaration — partial,
    // exactly like a self-declared document.
    expect(state("PDPL-ART-25")).toBe("partial");
    // unanswered PDPL questions stay open and unassessed, never silently satisfied
    expect(state("PDPL-ART-09")).toBe("open");
    expect(assessment.controls.find((c) => c.id === "PDPL-ART-09")?.open_reason).toBe("unassessed");
  });

  test("report renders for the pdpl-ksa pack without crashing, watermarked draft", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-pdpl-report-"));
    const findingsPath = join(dir, "findings.json");
    await scanFixture(FIXTURE_DIR, findingsPath);

    const { assessment, packStatus, htmlPath } = await runReport({
      findingsPath,
      packPath: PDPL_PACK_PATH,
      assessedAt: ASSESSED_AT,
    });
    expect(packStatus).toBe("draft");
    expect(htmlPath).not.toBeNull();
    expect(assessment.pack).toBe("pdpl-ksa@2023.1");
  });
});
