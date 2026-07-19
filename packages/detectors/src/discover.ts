import type { AiCallSite, ScannedFile } from "./types.js";
import { clipContext } from "./lib.js";

/** Engine-independent discovery of AI usage over plain HTTP.
 *
 * The scan engine detects SDK imports and package dependencies. A codebase
 * that calls models through a gateway (OpenRouter, Helicone, Azure OpenAI
 * REST, Bedrock REST, an in-house proxy) imports no vendor SDK and is
 * therefore invisible to it — a real product running 12 video models scanned
 * as "0 AI detections, 0 findings" (PLAN §0). A false clean bill of health is
 * worse than a false positive: the client is told they have nothing to fix.
 *
 * GCC buyers disproportionately use gateways precisely for the data-residency
 * and cost reasons this product sells against, so this path is not an edge case.
 */

/** Hosts that are unambiguously model-serving APIs or AI gateways. */
const AI_HOST =
  /\b(openrouter\.ai|[a-z0-9-]+\.helicone\.ai|gateway\.ai\.cloudflare\.com|api\.openai\.com|[a-z0-9-]+\.openai\.azure\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|[a-z0-9-]*aiplatform\.googleapis\.com|bedrock-runtime\.[a-z0-9-]+\.amazonaws\.com|api\.replicate\.com|(?:queue\.)?fal\.run|api\.together\.xyz|api\.groq\.com|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api\.deepseek\.com|api\.x\.ai|api\.perplexity\.ai|api\.stability\.ai|api\.elevenlabs\.io|api\.runwayml\.com|api\.lumalabs\.ai|api\.minimax\.chat)\b/i;

/** Model-API route shapes, for self-hosted or proxied endpoints with no
 * recognizable host. Requires an accompanying HTTP call to count. */
const AI_API_PATH =
  /\/(?:v1\/)?(?:chat\/completions|completions|messages|embeddings|images\/generations|audio\/(?:transcriptions|speech)|responses|predictions)\b|:generateContent|:streamGenerateContent/;

/** HTTP invocation tokens across JS/TS and Python. */
const HTTP_CALL =
  /\b(?:fetch|axios|httpx|requests|got|ky|\$fetch|HttpClient|urlopen)\s*[.(]|\.\s*(?:post|get|put|request)\s*\(/;

export interface HttpAiUsage {
  /** files with any evidence of model-serving HTTP usage */
  aiFiles: string[];
  /** lines that both reference an AI endpoint AND perform an HTTP call */
  callSites: AiCallSite[];
}

/** Precision rule (mirrors §5 1.2): a call site needs endpoint evidence AND an
 * HTTP call on the same line. A file that merely defines a base URL is recorded
 * in `aiFiles` — enough for repo-level detectors and the system inventory —
 * but yields no call site, so window-anchored detectors stay silent rather than
 * anchoring on a config constant. */
export function discoverHttpAiUsage(files: ScannedFile[]): HttpAiUsage {
  const aiFiles = new Set<string>();
  const callSites: AiCallSite[] = [];

  for (const file of files) {
    file.content.split("\n").forEach((text, i) => {
      const host = AI_HOST.test(text);
      const path = AI_API_PATH.test(text);
      const call = HTTP_CALL.test(text);

      if (host || (path && call)) aiFiles.add(file.path);
      if ((host || path) && call) {
        callSites.push({
          path: file.path,
          line: i + 1,
          frameworkId: "http-ai-endpoint",
          matchedText: clipContext(text),
        });
      }
    });
  }

  return { aiFiles: [...aiFiles].sort(), callSites };
}
