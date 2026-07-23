/** PDF tests are opt-in: Playwright pulls ~300MB and adds browser-download
 * flakiness to CI. The default `pnpm test` skips this file. Enable with
 * `RUN_PDF_TESTS=1 pnpm --filter @complyloop/report test`. See README. */

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { describe, expect, test } from "vitest";
import { FrameworkPack, type AssessmentResult } from "@complyloop/shared";
import { renderHtml, renderPdf } from "../src/index.js";

const RUN = process.env.RUN_PDF_TESTS === "1";
const describePdf = RUN ? describe : describe.skip;

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../frameworks/sdaia/controls/sdaia-ethics.json",
);

describePdf("renderPdf — Playwright print-to-PDF (opt-in)", () => {
  test("rounds-trips an HTML report to a non-empty PDF with a %PDF magic", async () => {
    const sdaiaPack = FrameworkPack.parse(JSON.parse(await readFile(packPath, "utf-8")));
    const assessment: AssessmentResult = {
      client: "acme-fintech",
      pack: "sdaia-ethics@2025.2",
      assessed_at: "2026-07-19T12:00:00.000Z",
      inputs: { documents: [] },
      score: 19,
      raw_score: 50,
      zone: "red",
      capped_by_gates: ["SDAIA-PD-03", "SDAIA-PD-14"],
      pillars: sdaiaPack.pillars.map((p) => ({ pillar: p, score: 10, max: 100 as const })),
      controls: sdaiaPack.controls.slice(0, 5).map((c) => ({ id: c.id, state: "open" as const, open_reason: "confirmed_gap" as const, points_available: 10, evidence: [] })),
      gap_plan: sdaiaPack.controls.slice(0, 5).map((c, i) => ({
        control: c.id,
        points: 10,
        effort_days: c.effort_days,
        remediation_type: c.remediation_type,
        unlocks_cap: c.gate,
        rank: i + 1,
      })),
    } as AssessmentResult;
    const html = await renderHtml({ assessment, pack: sdaiaPack, locale: "en" });

    const dir = await mkdtemp(join(tmpdir(), "complyloop-pdf-"));
    const htmlPath = join(dir, "report.html");
    const pdfPath = join(dir, "report.pdf");
    await writeFile(htmlPath, html, "utf-8");
    await renderPdf({ htmlPath, outPath: pdfPath });

    const bytes = await readFile(pdfPath);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.subarray(0, 4)).toEqual(Buffer.from("%PDF"));
  }, 60000);
});