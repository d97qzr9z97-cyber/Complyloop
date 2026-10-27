import { describe, expect, test } from "vitest";
import { DEFAULT_LOCAL_MODEL } from "../src/model/registry.js";
import { resolveLocalModel } from "../src/model/resolve.js";
import { createLocalModelClient } from "../src/model/client.js";

const enabled = process.env.RUN_LIVE_MODEL_TESTS === "1";

describe("live local model smoke path", () => {
  test.runIf(enabled)("resolves the pinned model and returns structured output", async () => {
    const resolved = await resolveLocalModel(DEFAULT_LOCAL_MODEL);
    expect(resolved.sha256).toMatch(/^[a-f0-9]{64}$/);
    const client = await createLocalModelClient({
      modelPath: resolved.path,
      temperature: 0,
      seed: 1,
      contextSize: 2048,
    });
    const reply = await client(
      'Reply with JSON only: {"criteria":[{"id":"SMOKE-1","met":false,"quote":""}]}',
    );
    expect(reply).toContain("SMOKE-1");
  }, 300_000);
});
