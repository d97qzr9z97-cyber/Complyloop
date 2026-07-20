/** Generate packages/report/sample/sdaia-report.html from the SDAIA pack
 * using worst-evidence (every detector fired, no intake, no documents) so
 * the sample shows every layout region: red zone, gate banner, all 7 pillar
 * cards, a long grouped gap plan, third-party binding view, draft watermark.
 *
 * Usage: pnpm --filter @complyloop/report sample
 *
 * Determinism (§8.6): `assessed_at` is hardcoded; no `new Date()`. */

import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FrameworkPack } from "@complyloop/shared";
import { score, type EvidenceInput } from "@complyloop/scoring";
import { renderHtml } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const packPath = join(here, "../../frameworks/sdaia/controls/sdaia-ethics.json");
const outPath = join(here, "../sample/sdaia-report.html");

async function main(): Promise<void> {
  const pack = FrameworkPack.parse(JSON.parse(await readFile(packPath, "utf-8")));
  const evidence: EvidenceInput = {
    detector_findings: {
      "unlogged-model-call": true,
      "pii-in-prompt": true,
      "unpinned-model": true,
      "no-eval-tests": true,
      "no-human-checkpoint": true,
      "missing-disclosure": true,
      "data-residency-signal": true,
      "no-kill-switch": true,
    },
    intake: {},
    documents: {},
  };
  const assessment = score({
    client: "acme-fintech",
    assessed_at: "2026-07-19T12:00:00.000Z",
    pack,
    profile: { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] },
    evidence,
  });
  const html = await renderHtml({ assessment, pack, locale: "en" });
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html, "utf-8");
  // eslint-disable-next-line no-console
  console.log(`wrote ${outPath} (${html.length} bytes) — score ${assessment.score}/100, ${assessment.gap_plan.length} gaps`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});