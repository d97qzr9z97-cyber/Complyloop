import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { DocumentsFile } from "@complyloop/shared";
import { PINNED_MODELS, createLocalModelClient, resolveLocalModel } from "../src/model/index.js";
import { createLocalChatClient } from "../src/model/chat.js";
import { LOCAL_MODEL_MAX_STATE, runDocs } from "../src/docs.js";

/** node-llama-cpp is mocked so every test that builds a client uses a tiny
 *  fake session instead of loading a multi-gigabyte GGUF. */
vi.mock("node-llama-cpp", () => ({
  getLlama: vi.fn(),
  resolveModelFile: vi.fn(),
  LlamaChatSession: vi.fn(),
  QwenChatWrapper: vi.fn(),
}));

const tmp = async () => mkdtemp(join(tmpdir(), "complyloop-model-"));

async function tmpFile(content: string): Promise<string> {
  const dir = await tmp();
  const path = join(dir, "model.gguf");
  await writeFile(path, content, "utf-8");
  return path;
}

describe("resolveLocalModel", () => {
  test("resolves an existing file path and returns its SHA-256", async () => {
    const content = randomBytes(64).toString("hex");
    const path = await tmpFile(content);
    const resolved = await resolveLocalModel(path);
    expect(resolved.path).toBe(path);
    expect(resolved.sha256).toBe(createHash("sha256").update(content).digest("hex"));
    expect(resolved.pinned).toBeUndefined();
  });

  test("rejects a missing path with the pinned alias list", async () => {
    await expect(resolveLocalModel("/tmp/does-not-exist.gguf")).rejects.toThrow(
      /qwen3-4b-instruct-q4_k_m/,
    );
  });

  test("announces size, licence and source before pulling 2.5 GB from a third party", async () => {
    // A tool that promises "nothing leaves your machine unless you choose it"
    // does not quietly fetch gigabytes. The registry has carried `size` and
    // `license` from the start; this is where they earn their place.
    const said: string[] = [];
    const { resolveModelFile } = await import("node-llama-cpp");
    const fake = await tmpFile("not-really-weights");
    vi.mocked(resolveModelFile).mockResolvedValue(fake);

    const emptyCache = await tmp();
    await expect(
      resolveLocalModel("qwen3-4b-instruct-q4_k_m", emptyCache, (m) => said.push(m)),
    ).rejects.toThrow(/hash mismatch/); // the fake file is not the pinned weights

    const notice = said.join("\n");
    expect(notice).toContain("2.50 GB");
    expect(notice).toContain("apache-2.0");
    expect(notice).toContain("huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF");
    expect(notice).toMatch(/documents are NOT sent/i);
  });

  test("stays quiet when the weights are already cached", async () => {
    const said: string[] = [];
    const cache = await tmp();
    await writeFile(join(cache, "hf_x.QWEN3-4B-INSTRUCT-2507-Q4_K_M.GGUF.gguf"), "cached", "utf-8");
    const { resolveModelFile } = await import("node-llama-cpp");
    vi.mocked(resolveModelFile).mockResolvedValue(await tmpFile("still-not-the-weights"));

    await expect(
      resolveLocalModel("qwen3-4b-instruct-q4_k_m", cache, (m) => said.push(m)),
    ).rejects.toThrow(/hash mismatch/);
    expect(said).toEqual([]);
  });
});

describe("createLocalModelClient", () => {
  test("builds a ModelClient that returns the model reply", async () => {
    const expected = JSON.stringify({ criteria: [{ id: "IA-01", met: true, quote: "q" }] });

    const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
    vi.mocked(getLlama).mockResolvedValue({
      loadModel: vi.fn().mockResolvedValue({
        createContext: vi.fn().mockResolvedValue({
          getSequence: vi.fn().mockReturnValue({}),
          contextSize: 1024,
          dispose: vi.fn().mockResolvedValue(undefined),
        }),
      }),
      createGrammarForJsonSchema: vi.fn().mockResolvedValue({} as unknown as never),
    } as unknown as never);
    // Vitest 4 no longer lets an arrow function stand in for a constructor:
    // `new LlamaChatSession(...)` requires a real `function`/`class`.
    vi.mocked(LlamaChatSession).mockImplementation(function () {
      return {
        prompt: vi.fn().mockResolvedValue(expected),
      } as unknown as never;
    });

    const client = await createLocalModelClient({ modelPath: "/fake/model.gguf" });
    const reply = await client("judge this");
    expect(reply).toBe(expected);
  });
});

describe("createLocalChatClient", () => {
  test("uses node-llama-cpp's name-keyed functions contract", async () => {
    const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
    vi.mocked(getLlama).mockResolvedValue({
      loadModel: vi.fn().mockResolvedValue({
        createContext: vi.fn().mockResolvedValue({
          getSequence: vi.fn().mockReturnValue({}),
          dispose: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    } as unknown as never);
    const prompt = vi.fn().mockResolvedValue("done");
    vi.mocked(LlamaChatSession).mockImplementation(function () {
      return { prompt } as unknown as never;
    });
    const callTool = vi.fn().mockResolvedValue("scanned");
    const onToolEvent = vi.fn();
    const client = createLocalChatClient({
      modelPath: "/fake/model.gguf",
      state: { finished: false, phase: "awaiting_scan" },
      callTool,
      onToolEvent,
    });

    await client.chat({
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: "start" },
      ],
      tools: [
        {
          name: "scan_source",
          description: "Scan locally",
          parameters: { type: "object", properties: {} },
        },
      ],
    });

    const options = prompt.mock.calls[0]?.[1] as {
      functions: Record<string, { handler: (args: Record<string, unknown>) => Promise<string> }>;
      maxTokens: number;
      maxParallelFunctionCalls: number;
      budgets: { thoughtTokens: number };
    };
    expect(options.maxTokens).toBe(64);
    expect(options.maxParallelFunctionCalls).toBe(1);
    expect(options.budgets.thoughtTokens).toBe(0);
    const scan = options.functions.scan_source;
    expect(scan).toBeDefined();
    expect(scan!.handler).toBeTypeOf("function");
    await scan!.handler({});
    expect(callTool).toHaveBeenCalledWith({ id: "", name: "scan_source", arguments: {} });
    expect(onToolEvent).toHaveBeenCalledWith(
      { id: "", name: "scan_source", arguments: {} },
      "scanned",
    );
  });
});

describe("runDocs with --local-model", () => {
  const FIXTURES = fileURLToPath(
    new URL("../../../e2e/fixtures/acme-fintech/docs/", import.meta.url),
  );
  const STRONG = join(FIXTURES, "impact-assessment.final.md");
  const AT = "2026-07-29T00:00:00.000Z";

  test("the shipped local model is capped at partial even when it says everything is met", async () => {
    const dir = await tmp();
    const documentsPath = join(dir, "documents.json");

    const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
    vi.mocked(getLlama).mockResolvedValue({
      loadModel: vi.fn().mockResolvedValue({
        createContext: vi.fn().mockResolvedValue({
          getSequence: vi.fn().mockReturnValue({}),
          contextSize: 1024,
          dispose: vi.fn().mockResolvedValue(undefined),
        }),
      }),
      createGrammarForJsonSchema: vi.fn().mockResolvedValue({} as unknown as never),
    } as unknown as never);

    const strongDoc = await import("node:fs/promises").then((fs) => fs.readFile(STRONG, "utf-8"));
    // Reply that every criterion is met — small models degrade toward
    // under-crediting, but a mocked client lets us verify the wiring.
    vi.mocked(LlamaChatSession).mockImplementation(function () {
      return {
        prompt: vi.fn().mockImplementation(async (prompt: string) => {
          const document = prompt.split("<<<DOCUMENT_START>>>\n")[1]?.split("\n<<<DOCUMENT_END>>>")[0] ?? "";
          const quote = document.split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
          return JSON.stringify({
            criteria: Array.from({ length: 11 }, (_, i) => ({
              id: `IA-${String(i + 1).padStart(2, "0")}`,
              met: true,
              quote,
            })),
          });
        }),
      } as unknown as never;
    });

    const modelPath = await tmpFile("fake-gguf-for-test");
    const result = await runDocs({
      paths: [STRONG],
      documentsPath,
      client: "acme",
      analyzedAt: AT,
      localModel: modelPath,
    });

    expect(result.analyses).toHaveLength(1);
    const analysis = result.analyses[0]!;
    expect(analysis.judge.analyzer).toMatch(/^local-gguf@sha256:[a-f0-9]{64}$/);
    expect(analysis.judge.prompt_version).toBe("rubric-judge-2026.2");
    // The model returned `met` for all eleven criteria — 100% coverage, nothing
    // missing. It still lands at `partial`, because `LOCAL_MODEL_MAX_STATE`
    // caps it: benchmarked at 21/30 with 4 false positives, a 4B judge does not
    // get to certify a document as meeting a regulatory requirement. This is
    // the anti-gaming assertion for the model path — the equivalent of the
    // e2e's "a partial impact-assessment keeps PD-14 capped".
    expect(analysis.state).toBe("partial");
    expect(analysis.judge.coverage).toBe(1);
    expect(analysis.judge.missing_required).toEqual([]);
    expect(LOCAL_MODEL_MAX_STATE).toBe("partial");

    const onDisk = DocumentsFile.parse(JSON.parse(await import("node:fs/promises").then((fs) => fs.readFile(documentsPath, "utf-8"))));
    const entry = onDisk.documents["impact-assessment"]!;
    expect(entry.provenance).toBe("analyzed");
    expect(entry.judgement?.analyzer).toMatch(/^local-gguf@sha256:[a-f0-9]{64}$/);
  });
});

describe("PINNED_MODELS registry", () => {
  test("the default pinned model has a SHA-256 and an Apache-2.0 licence", () => {
    const model = PINNED_MODELS["qwen3-4b-instruct-q4_k_m"];
    expect(model).toBeDefined();
    expect(model!.license).toBe("apache-2.0");
    expect(model!.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
