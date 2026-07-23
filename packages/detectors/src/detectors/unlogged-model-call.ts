import type { Detector, RawFinding } from "../types.js";
import { governedCallSites } from "../classify.js";
import { clipContext, fileByPath, lineAt, windowAround } from "../lib.js";

const WINDOW_RADIUS = 25;
const LOGGING_TOKENS =
  /\b(logger|logging|audit[_A-Z]?|winston|pino|structlog|console\.(log|info|warn|error))\b/i;

/** Model call sites with no logging in the surrounding window.
 * Precision-first: any plausible logging nearby suppresses the finding. */
export const unloggedModelCall: Detector = {
  id: "unlogged-model-call",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; context: string }[]>();
    for (const site of governedCallSites(ctx)) {
      const file = fileByPath(ctx.files, site.path);
      if (!file) continue;
      if (LOGGING_TOKENS.test(windowAround(file, site.line, WINDOW_RADIUS))) continue;
      const list = perFile.get(site.path) ?? [];
      list.push({ line: site.line, context: clipContext(lineAt(file, site.line)) });
      perFile.set(site.path, list);
    }
    return [...perFile.entries()].map(([path, hits]) => ({
      detector: "unlogged-model-call",
      severity: "high",
      locations: hits.map((h) => ({ path, line: h.line })),
      count: hits.length,
      context: hits[0]?.context ?? "",
      data: {},
    }));
  },
};
