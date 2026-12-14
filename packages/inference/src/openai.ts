import type { ModelClient, ProviderInfo } from "./types.js";

/** OpenAI-compatible chat-completions client.
 *
 * Deliberately minimal: one POST, temperature 0, no retries, no streaming, no
 * tool calling. The tool uses a model to DRAFT documents, so a single
 * completion per request is the whole surface. Retries live with the caller so
 * a failed call cannot silently double what left the machine.
 *
 * The request body carries only the prompt the caller built. The key is sent in
 * the Authorization header and never appears in an error message. */

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** injectable for tests; defaults to global fetch */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface OpenAiClientResult {
  client: ModelClient;
  info: ProviderInfo;
}

interface ChatCompletionResponse {
  choices?: { message?: { content?: string | null } }[];
}

const DEFAULT_TIMEOUT_MS = 120_000;

export function createOpenAiCompatibleClient(opts: OpenAiCompatibleOptions): OpenAiClientResult {
  const endpoint = `${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const client: ModelClient = async (prompt) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await doFetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${opts.apiKey}`,
        },
        body: JSON.stringify({
          model: opts.model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted)
        throw new Error(`model request timed out after ${timeoutMs}ms`);
      throw new Error(`model request failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      // Body text can echo the request; keep the message to the status and a
      // bounded excerpt, and never include the Authorization header.
      const detail = (await response.text().catch(() => "")).slice(0, 200);
      throw new Error(`model endpoint returned ${response.status}${detail ? `: ${detail}` : ""}`);
    }

    const body = (await response.json()) as ChatCompletionResponse;
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim().length === 0)
      throw new Error("model endpoint returned no text");
    return content;
  };

  return { client, info: { transport: "http", target: endpoint, model: opts.model } };
}
