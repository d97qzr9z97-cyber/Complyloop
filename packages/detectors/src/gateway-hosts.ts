/** Shared host matcher used by AI discovery and residency detection. Keep this
 * list centralized: adding a provider must update both behaviors together. */
export const GLOBAL_AI_GATEWAY =
  /\b(openrouter\.ai|[a-z0-9-]+\.helicone\.ai|gateway\.ai\.cloudflare\.com|api\.openai\.com|[a-z0-9-]+\.openai\.azure\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|[a-z0-9-]*aiplatform\.googleapis\.com|bedrock-runtime\.[a-z0-9-]+\.amazonaws\.com|api\.replicate\.com|(?:queue\.)?fal\.run|api\.together\.xyz|api\.groq\.com|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api\.deepseek\.com|api\.x\.ai|api\.perplexity\.ai|api\.stability\.ai|api\.elevenlabs\.io|api\.runwayml\.com|api\.lumalabs\.ai|api\.minimax\.chat)\b/i;
