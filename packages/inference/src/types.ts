/** `@complyloop/inference` — provider-agnostic model transport, PLAN §6 2.2.
 *
 * The package exists for one reason: the evidence generator's revise loop needs
 * a model, and the client should be able to choose HOW that model is reached
 * without the rest of the tool knowing. Two transports ship:
 *
 *  - `http`    — any OpenAI-compatible chat-completions endpoint, with the key
 *                and model supplied by the user through environment variables.
 *  - `command` — a local command (a coding-agent harness the user already runs,
 *                or any CLI) that reads the prompt on stdin and writes the
 *                answer to stdout.
 *
 * What does NOT ship: a default endpoint, a bundled key, a subscription client,
 * or any code that calls home on its own. With nothing configured, the
 * resolver returns no client and the caller keeps its deterministic behaviour —
 * exactly like `docanalysis`, which contains no endpoint either. */

export type ModelClient = (prompt: string) => Promise<string>;

export type ModelTransport = "http" | "command";

export interface ProviderInfo {
  transport: ModelTransport;
  /** endpoint URL (http) or the executable (command) — never a secret */
  target: string;
  /** model identifier for `http`; absent for `command` */
  model?: string;
}

export interface ResolvedProvider {
  client: ModelClient;
  info: ProviderInfo;
}

export interface UnresolvedProvider {
  client: undefined;
  reason: string;
}

export const MODEL_ENV = {
  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1 */
  base: "COMPLYLOOP_MODEL_BASE",
  /** bearer token, read here and never logged or written to a draft */
  key: "COMPLYLOOP_MODEL_API_KEY",
  /** model identifier; required, deliberately no default */
  name: "COMPLYLOOP_MODEL_NAME",
  /** alternative transport: executable that reads stdin and writes stdout */
  command: "COMPLYLOOP_MODEL_CMD",
  /** optional args for the command, space-separated */
  commandArgs: "COMPLYLOOP_MODEL_CMD_ARGS",
} as const;
