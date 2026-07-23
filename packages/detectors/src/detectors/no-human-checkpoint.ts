import type { Detector, RawFinding } from "../types.js";
import { governedCallSites } from "../classify.js";
import { clipContext, fileByPath, lineAt, windowAround } from "../lib.js";

const WINDOW_RADIUS = 25;

/** Human-oversight indicators must be human-SPECIFIC. A bare `approve` is not
 * enough: `result === "approve"` is the model deciding, not a person reviewing.
 * Requiring human/manual/reviewer/escalation semantics keeps precision high. */
/** No leading \b: these appear inside camelCase identifiers
 * (`queueForHumanReview`, `isManualReviewRequired`). */
const HUMAN_CHECKPOINT =
  /(human[_-]?review|manual[_-]?review|reviewer|reviewed[_-]?by|approved[_-]?by|await[_-]?approval|requires[_-]?approval|pending[_-]?review|review[_-]?queue|escalat|override|four[_-]?eyes|maker[_-]?checker)/i;

/** Model output consumed by a decision with no human checkpoint in scope. */
export const noHumanCheckpoint: Detector = {
  id: "no-human-checkpoint",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; context: string }[]>();
    for (const site of governedCallSites(ctx)) {
      const file = fileByPath(ctx.files, site.path);
      if (!file) continue;
      if (HUMAN_CHECKPOINT.test(windowAround(file, site.line, WINDOW_RADIUS))) continue;
      const list = perFile.get(site.path) ?? [];
      list.push({ line: site.line, context: clipContext(lineAt(file, site.line)) });
      perFile.set(site.path, list);
    }
    return [...perFile.entries()].map(([path, hits]) => ({
      detector: "no-human-checkpoint",
      severity: "high",
      locations: hits.map((h) => ({ path, line: h.line })),
      count: hits.length,
      context: hits[0]?.context ?? "",
      data: {},
    }));
  },
};
