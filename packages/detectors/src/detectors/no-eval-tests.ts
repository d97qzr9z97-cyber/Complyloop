import type { Detector, RawFinding } from "../types.js";
import { aiFilesOf } from "../lib.js";

const TEST_FILE = /(^|\/)(test|tests|__tests__|spec|e2e|evals?)\//i;
const TEST_SUFFIX = /\.(test|spec|eval)\.[jt]sx?$|_test\.py$|^test_.*\.py$/i;
const EVAL_CONTENT = /\b(model|prompt|llm|completion|inference|eval)\b/i;

/** Repo-level: AI call sites exist but no test file exercises model behavior. */
export const noEvalTests: Detector = {
  id: "no-eval-tests",
  run(ctx): RawFinding[] {
    const aiFiles = aiFilesOf(ctx);
    if (aiFiles.length === 0) return [];
    const testFiles = ctx.files.filter(
      (f) => TEST_FILE.test(f.path) || TEST_SUFFIX.test(f.path.split("/").pop() ?? ""),
    );
    const hasEvalTests = testFiles.some((f) => EVAL_CONTENT.test(f.content));
    if (hasEvalTests) return [];
    return [
      {
        detector: "no-eval-tests",
        severity: "medium",
        locations: aiFiles.map((path) => ({ path })),
        count: aiFiles.length,
        data: { test_files_found: testFiles.length },
      },
    ];
  },
};
