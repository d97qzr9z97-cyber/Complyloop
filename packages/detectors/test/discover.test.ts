import { describe, expect, test } from "vitest";
import { discoverHttpAiUsage, runDetectors, type ScannedFile } from "../src/index.js";

/** Covers the blind spot that made a real AI product scan as "0 findings":
 * model calls over HTTP through a gateway, with no vendor SDK imported. */

const files = (map: Record<string, string>): ScannedFile[] =>
  Object.entries(map).map(([path, content]) => ({ path, content }));

const GATEWAY = [
  'const BASE = "https://openrouter.ai/api/v1";',
  "export async function generate(input) {",
  "  const res = await fetch(`${BASE}/chat/completions`, {",
  '    method: "POST",',
  "    body: JSON.stringify({ model: 'openai/gpt-4o', messages: [{ content: input }] }),",
  "  });",
  "  return res.json();",
  "}",
].join("\n");

describe("discoverHttpAiUsage", () => {
  test("finds gateway usage with no SDK import", () => {
    const { aiFiles, callSites } = discoverHttpAiUsage(files({ "server/gateway.js": GATEWAY }));
    expect(aiFiles).toEqual(["server/gateway.js"]);
    expect(callSites.map((s) => s.line)).toEqual([3]);
    expect(callSites[0]!.frameworkId).toBe("http-ai-endpoint");
  });

  test("recognizes the major providers and gateways", () => {
    const hosts = [
      "https://api.openai.com/v1/chat/completions",
      "https://api.anthropic.com/v1/messages",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent",
      "https://bedrock-runtime.us-east-1.amazonaws.com/model/x/invoke",
      "https://acme.openai.azure.com/openai/deployments/gpt4",
      "https://openrouter.helicone.ai/api/v1",
      "https://queue.fal.run/fal-ai/flux",
      "https://api.replicate.com/v1/predictions",
    ];
    for (const host of hosts) {
      const src = `const r = await fetch("${host}", { method: "POST" });`;
      expect(discoverHttpAiUsage(files({ "a.js": src })).aiFiles, host).toEqual(["a.js"]);
    }
  });

  test("a proxy hop to the app's OWN backend is not AI usage", () => {
    const src = [
      'const BACKEND_URL = "https://api.example-app.com";',
      "const res = await fetch(`${BACKEND_URL}/api/generate`, { method: 'POST' });",
    ].join("\n");
    expect(discoverHttpAiUsage(files({ "src/proxy.js": src })).aiFiles).toEqual([]);
  });

  test("a base-URL constant is an AI file but never a call site", () => {
    const src = 'export const endpoints = { primary: "https://openrouter.ai/api/v1" };';
    const out = discoverHttpAiUsage(files({ "server/config.js": src }));
    expect(out.aiFiles).toEqual(["server/config.js"]);
    // anchoring a detector window on a config constant is how false positives start
    expect(out.callSites).toEqual([]);
  });

  test("negative: ordinary HTTP code is untouched", () => {
    const src = [
      'const res = await fetch("https://api.stripe.com/v1/charges");',
      'await axios.get("https://example.com/health");',
    ].join("\n");
    const out = discoverHttpAiUsage(files({ "src/api.js": src }));
    expect(out.aiFiles).toEqual([]);
    expect(out.callSites).toEqual([]);
  });

  test("Python requests to a model API are found", () => {
    const src = 'r = requests.post("https://api.anthropic.com/v1/messages", json=payload)';
    expect(discoverHttpAiUsage(files({ "app.py": src })).callSites).toHaveLength(1);
  });
});

describe("gateway usage flows through the detectors", () => {
  test("a gateway-only repo produces real findings instead of silence", () => {
    const src = files({ "server/gateway.js": GATEWAY });
    const { aiFiles, callSites } = discoverHttpAiUsage(src);
    const findings = runDetectors({ files: src, callSites, aiFiles });
    const ids = new Set(findings.map((f) => f.detector));

    // before this path existed the whole repo scanned as zero findings
    expect(findings.length).toBeGreaterThan(0);
    expect(ids.has("unlogged-model-call")).toBe(true);
    expect(ids.has("no-eval-tests")).toBe(true);
  });
});
