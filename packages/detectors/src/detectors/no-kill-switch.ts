import type { Detector, RawFinding } from "../types.js";
import { governedCallSites } from "../classify.js";
import { clipContext, fileByPath, lineAt, windowAround } from "../lib.js";

const WINDOW_RADIUS = 30;

/** A disable path around the model call: feature flag, toggle, env kill switch,
 * or a flag-provider SDK. Any of these in scope suppresses the finding. */
const KILL_SWITCH =
  /\b(killSwitch|kill_switch|featureFlag|feature_flag|featureFlags|isEnabled|isFeatureEnabled|toggles?\b|unleash|launchdarkly|LDClient|flagsmith|configcat|split[_.]?io|AI_ENABLED|[A-Z_]+_ENABLED|[A-Z_]+_DISABLED|circuitBreaker|circuit_breaker)\b/;

/** AI call sites with no feature-flag / disable path in scope (PLAN §5 1.2). */
export const noKillSwitch: Detector = {
  id: "no-kill-switch",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; context: string }[]>();
    for (const site of governedCallSites(ctx)) {
      const file = fileByPath(ctx.files, site.path);
      if (!file) continue;
      if (KILL_SWITCH.test(windowAround(file, site.line, WINDOW_RADIUS))) continue;
      const list = perFile.get(site.path) ?? [];
      list.push({ line: site.line, context: clipContext(lineAt(file, site.line)) });
      perFile.set(site.path, list);
    }
    return [...perFile.entries()].map(([path, hits]) => ({
      detector: "no-kill-switch",
      severity: "medium",
      locations: hits.map((h) => ({ path, line: h.line })),
      count: hits.length,
      context: hits[0]?.context ?? "",
      data: {},
    }));
  },
};
