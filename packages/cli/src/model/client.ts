/** In-process local model inference for the document judge.
 *
 * Uses node-llama-cpp with a pinned GGUF file. The prompt is formatted by the
 * model's own chat wrapper, and a JSON-schema grammar forces the reply into the
 * shape `modelJudge` expects. Temperature is pinned to 0 and a fixed seed makes
 * output reproducible on the same hardware and build (same model, same binary).
 * Reproducibility across different machines, GPU backends, or node-llama-cpp
 * versions is not guaranteed — that is why every verdict records an output hash
 * (§8.3) rather than relying on deterministic inference. */

import type { ModelClient } from "@complyloop/docanalysis";

export interface LocalModelClientOptions {
  modelPath: string;
  temperature?: number;
  seed?: number;
  contextSize?: number;
}

const REPLY_SCHEMA = {
  type: "object" as const,
  properties: {
    criteria: {
      type: "array" as const,
      items: {
        type: "object" as const,
        properties: {
          id: { type: "string" as const },
          met: { type: "boolean" as const },
          quote: { type: "string" as const },
        },
        required: ["id", "met"] as const,
      },
    },
  },
  required: ["criteria"] as const,
};

async function importNodeLlamaCpp() {
  try {
    return await import("node-llama-cpp");
  } catch {
    throw new Error(
      "node-llama-cpp is not installed. Install it with `npm install node-llama-cpp` " +
        "or `pnpm add node-llama-cpp` (optional peer dependency) to use --local-model.",
    );
  }
}

export async function createLocalModelClient(opts: LocalModelClientOptions): Promise<ModelClient> {
  const nodeLlamaCpp = await importNodeLlamaCpp();
  const llama = await nodeLlamaCpp.getLlama();
  const model = await llama.loadModel({ modelPath: opts.modelPath });
  const grammar = await llama.createGrammarForJsonSchema(REPLY_SCHEMA);

  const temperature = opts.temperature ?? 0;
  const seed = opts.seed ?? 1;
  const contextSize = opts.contextSize ?? 16384;

  return async (prompt) => {
    const context = await model.createContext({ contextSize });
    try {
      const session = new nodeLlamaCpp.LlamaChatSession({
        contextSequence: context.getSequence(),
      });
      return await session.prompt(prompt, {
        grammar,
        temperature,
        seed,
        maxTokens: 2048,
      });
    } finally {
      await context.dispose();
    }
  };
}
