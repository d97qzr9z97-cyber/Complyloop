import { describe, expect, test } from "vitest";
import {
  noEvalTests,
  piiInPrompt,
  unloggedModelCall,
  unpinnedModel,
  type ScanContext,
} from "../src/index.js";

const UNLOGGED_SRC = [
  "import OpenAI from 'openai';",
  "const client = new OpenAI();",
  "export async function decide(input) {",
  "  const r = await client.chat.completions.create({",
  "    model: 'gpt-4o',",
  "    messages: [{ role: 'user', content: input }],",
  "  });",
  "  return r.choices[0].message.content;",
  "}",
].join("\n");

const LOGGED_SRC = UNLOGGED_SRC.replace(
  "return r.choices[0].message.content;",
  "logger.info('model call', { model: 'gpt-4o' });\n  return r.choices[0].message.content;",
);

const ctx = (files: Record<string, string>, callSites: ScanContext["callSites"]): ScanContext => ({
  files: Object.entries(files).map(([path, content]) => ({ path, content })),
  callSites,
});

const SITE = { path: "src/a.ts", line: 4, frameworkId: "openai", matchedText: "client.chat.completions.create" };

describe("unlogged-model-call", () => {
  test("flags a call with no logging nearby", () => {
    const out = unloggedModelCall.run(ctx({ "src/a.ts": UNLOGGED_SRC }, [SITE]));
    expect(out).toHaveLength(1);
    expect(out[0]!.severity).toBe("high");
    expect(out[0]!.locations[0]).toEqual({ path: "src/a.ts", line: 4 });
  });

  test("negative: logging in the window suppresses the finding", () => {
    expect(unloggedModelCall.run(ctx({ "src/a.ts": LOGGED_SRC }, [SITE]))).toHaveLength(0);
  });

  test("negative: no call sites, no findings", () => {
    expect(unloggedModelCall.run(ctx({ "src/a.ts": UNLOGGED_SRC }, []))).toHaveLength(0);
  });
});

describe("pii-in-prompt", () => {
  const PII_SRC = UNLOGGED_SRC.replace(
    "content: input",
    "content: `Score ${applicant.nationalId} ${applicant.dateOfBirth}`",
  );

  test("flags PII identifiers near prompt construction", () => {
    const out = piiInPrompt.run(ctx({ "src/a.ts": PII_SRC }, [SITE]));
    expect(out).toHaveLength(1);
    expect(out[0]!.data!["identifiers"]).toEqual(["dateOfBirth", "nationalId"]);
  });

  test("negative: prompt without PII-shaped identifiers", () => {
    const CLEAN = UNLOGGED_SRC.replace("content: input", "content: `Summarize ${document.text}`");
    expect(piiInPrompt.run(ctx({ "src/a.ts": CLEAN }, [SITE]))).toHaveLength(0);
  });

  test("negative: PII token in file but far from any call site window", () => {
    const FAR = ["const nationalId = load();", ...Array(40).fill("// filler"), UNLOGGED_SRC].join("\n");
    const site = { ...SITE, line: 45 };
    expect(piiInPrompt.run(ctx({ "src/a.ts": FAR }, [site]))).toHaveLength(0);
  });
});

describe("unpinned-model", () => {
  test("flags unpinned family ids, passes pinned ones", () => {
    const src = [
      "const a = { model: 'gpt-4o' };",
      "const b = { model: 'gpt-4o-2024-08-06' };",
      "const c = { model: 'claude-3-5-sonnet-20241022' };",
      "const d = { model: 'claude-sonnet-4-5' };",
    ].join("\n");
    const out = unpinnedModel.run(ctx({ "src/m.ts": src }, []));
    expect(out).toHaveLength(1);
    expect(out[0]!.data!["models"]).toEqual(["gpt-4o", "claude-sonnet-4-5"]);
    expect(out[0]!.locations.map((l) => l.line)).toEqual([1, 4]);
  });

  test("negative: non-AI 'model' strings are ignored", () => {
    const src = "const cfg = { model: 'linear-regression-v2' };";
    expect(unpinnedModel.run(ctx({ "src/m.ts": src }, []))).toHaveLength(0);
  });
});

describe("no-eval-tests", () => {
  test("flags AI usage with no eval tests", () => {
    const out = noEvalTests.run(ctx({ "src/a.ts": UNLOGGED_SRC }, [SITE]));
    expect(out).toHaveLength(1);
    expect(out[0]!.locations).toEqual([{ path: "src/a.ts" }]);
  });

  test("negative: an eval test file suppresses the finding", () => {
    const files = {
      "src/a.ts": UNLOGGED_SRC,
      "test/model.eval.test.ts": "test('model output accuracy', () => {})",
    };
    expect(noEvalTests.run(ctx(files, [SITE]))).toHaveLength(0);
  });

  test("negative: unrelated test files do not count as eval tests", () => {
    const files = {
      "src/a.ts": UNLOGGED_SRC,
      "test/date-utils.test.ts": "test('formats dates', () => {})",
    };
    expect(noEvalTests.run(ctx(files, [SITE]))).toHaveLength(1);
  });

  test("negative: no AI usage, no finding", () => {
    expect(noEvalTests.run(ctx({ "src/a.ts": "export const x = 1;" }, []))).toHaveLength(0);
  });
});
