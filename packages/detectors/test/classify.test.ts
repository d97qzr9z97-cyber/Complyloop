import { describe, expect, test } from "vitest";
import {
  dataResidencySignal,
  governedCallSites,
  isInferenceCall,
  isProductionSite,
  missingDisclosure,
  noHumanCheckpoint,
  noKillSwitch,
  unloggedModelCall,
  type AiCallSite,
  type ScanContext,
} from "../src/index.js";

/** Track 2 precision: governance detectors (oversight, kill-switch, logging)
 * must anchor only on PRODUCTION INFERENCE call sites — not metadata/control-
 * plane GETs, and not benchmark/eval/test scripts. */

const site = (over: Partial<AiCallSite>): AiCallSite => ({
  path: "server/index.js",
  line: 1,
  frameworkId: "http-ai-endpoint",
  matchedText: "await axios.post(`${BASE}/chat/completions`, {",
  ...over,
});

const ctx = (files: Record<string, string>, callSites: AiCallSite[]): ScanContext => ({
  files: Object.entries(files).map(([path, content]) => ({ path, content })),
  callSites,
});

describe("call-site classification", () => {
  test("inference vs metadata by endpoint shape", () => {
    expect(isInferenceCall(site({ matchedText: "axios.post(`${BASE}/chat/completions`" }))).toBe(true);
    expect(isInferenceCall(site({ matchedText: "fetch('https://openrouter.ai/api/v1/models')" }))).toBe(false);
    expect(isInferenceCall(site({ matchedText: "axios.get(`.../v1/videos/${id}/content`" }))).toBe(false);
    expect(isInferenceCall(site({ matchedText: "model:generateContent" }))).toBe(true);
    // an SDK create() with no URL shape defaults to inference
    expect(isInferenceCall(site({ matchedText: "client.chat.completions.create" }))).toBe(true);
  });

  test("prod vs dev by path", () => {
    expect(isProductionSite(site({ path: "server/index.js" }))).toBe(true);
    expect(isProductionSite(site({ path: "scripts/model-benchmark.js" }))).toBe(false);
    expect(isProductionSite(site({ path: "evals/run-cases.js" }))).toBe(false);
    expect(isProductionSite(site({ path: "packages/app/test/x.test.ts" }))).toBe(false);
  });

  test("governedCallSites keeps only production inference sites", () => {
    const sites: AiCallSite[] = [
      site({ path: "server/index.js", line: 10, matchedText: "axios.post(`${B}/chat/completions`" }),
      site({ path: "server/index.js", line: 20, matchedText: "axios.get('https://openrouter.ai/api/v1/models')" }),
      site({ path: "scripts/bench.js", line: 5, matchedText: "fetch('https://openrouter.ai/api/v1/chat/completions')" }),
    ];
    const kept = governedCallSites(ctx({}, sites));
    expect(kept).toHaveLength(1);
    expect(kept[0]!.line).toBe(10);
  });
});

describe("governance detectors ignore metadata + dev sites", () => {
  const AI_SRC = [
    "export async function decide(input) {",
    "  const r = await axios.post(`${BASE}/chat/completions`, { messages: input });",
    "  return r.data.choices[0].message.content === 'approve';",
    "}",
  ].join("\n");
  const files = { "server/index.js": AI_SRC, "scripts/bench.js": AI_SRC };

  test("no-human-checkpoint fires on the prod inference site only", () => {
    const sites: AiCallSite[] = [
      site({ path: "server/index.js", line: 2 }),
      site({ path: "server/index.js", line: 2, matchedText: "axios.get('https://openrouter.ai/api/v1/models')" }),
      site({ path: "scripts/bench.js", line: 2 }),
    ];
    const out = noHumanCheckpoint.run(ctx(files, sites));
    expect(out).toHaveLength(1);
    expect(out[0]!.locations).toEqual([{ path: "server/index.js", line: 2 }]);
  });

  test("no-kill-switch and unlogged-model-call skip metadata + dev sites", () => {
    const sites: AiCallSite[] = [
      site({ path: "scripts/bench.js", line: 2 }),
      site({ path: "server/index.js", line: 2, matchedText: "axios.get('https://openrouter.ai/api/v1/models')" }),
    ];
    expect(noKillSwitch.run(ctx(files, sites))).toHaveLength(0);
    expect(unloggedModelCall.run(ctx(files, sites))).toHaveLength(0);
  });
});

describe("data-residency: global gateway signal", () => {
  test("flags a global AI gateway when no in-GCC region is asserted", () => {
    const src = "const BASE = 'https://openrouter.ai/api/v1';";
    const out = dataResidencySignal.run(ctx({ "server/index.js": src }, []));
    expect(out).toHaveLength(1);
    expect(out[0]!.data!["basis"]).toBe("foreign_gateway");
    expect(out[0]!.data!["host"]).toBe("openrouter.ai");
  });

  test("negative: an in-GCC region assertion clears the gateway signal", () => {
    const files = {
      "server/index.js": "const BASE = 'https://openrouter.ai/api/v1';",
      "server/config.js": "const region = 'me-central-1';",
    };
    expect(dataResidencySignal.run(ctx(files, []))).toHaveLength(0);
  });

  test("a confirmed foreign region takes precedence over the gateway basis", () => {
    const files = {
      "server/index.js": "const BASE = 'https://openrouter.ai/api/v1';",
      "server/config.js": "const region = 'us-east-1';",
    };
    const out = dataResidencySignal.run(ctx(files, []));
    expect(out).toHaveLength(1);
    expect(out[0]!.data!["basis"]).toBe("foreign_region");
  });
});

describe("missing-disclosure: prompt files do not suppress", () => {
  const UI = "export function renderMessage() { return 'Approved.'; }";
  const site2: AiCallSite = site({ path: "server/index.js", line: 1, matchedText: "client.chat.completions.create" });

  test("a disclosure only inside a prompt file still leaves the surface undisclosed", () => {
    const files = {
      "src/ui.ts": UI,
      "shared/agent/prompts.js": "export const SYSTEM = 'You are an artificial intelligence assistant.';",
    };
    const out = missingDisclosure.run(ctx(files, [site2]));
    expect(out).toHaveLength(1);
    expect(out[0]!.data!["surfaces"]).toEqual(["src/ui.ts"]);
  });

  test("negative: a disclosure in an i18n/locale file (not a prompt) still suppresses", () => {
    const files = {
      "src/ui.ts": UI,
      "src/i18n/ar.ts": "export const ar = { notice: 'تم إنشاؤه بواسطة الذكاء الاصطناعي' };",
    };
    expect(missingDisclosure.run(ctx(files, [site2]))).toHaveLength(0);
  });
});
