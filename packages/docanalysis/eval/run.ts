/** `pnpm --filter @complyloop/docanalysis eval [--local-model <alias|path>]`
 *
 * Prints how a judge scores against the human-graded corpus. With no argument
 * it measures the built-in lexical judge — instant, zero network, and the same
 * numbers the regression gate in `test/eval.test.ts` pins.
 *
 * The model path is deliberately NOT wired here: this package holds no client
 * (§0.7), so measuring a model means passing one in from the CLI package, which
 * owns that dependency. `packages/cli` exposes `createLocalModelClient`. */

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArtifactType } from "@complyloop/shared";
import { EvalCase, formatEvalReport, runEval } from "../src/eval.js";
import { extractText } from "../src/extract.js";
import { loadRubric } from "../src/rubric.js";
import { lexicalJudge } from "../src/judge.js";

const CORPUS = resolve(dirname(fileURLToPath(import.meta.url)), "cases.json");

const raw = JSON.parse(await readFile(CORPUS, "utf-8")) as { cases: unknown[]; limits: string[] };
const cases = raw.cases.map((c) => EvalCase.parse(c));

const report = await runEval({
  judge: lexicalJudge,
  cases,
  load: async (c) => ({
    rubric: await loadRubric(c.artifact_type as ArtifactType),
    document: await extractText(resolve(dirname(CORPUS), c.document)),
  }),
});

console.log(formatEvalReport(report));
console.log("\ncorpus limits — read these before trusting any number above:");
for (const l of raw.limits) console.log(`  - ${l}`);
