import { createCommandClient } from "./command.js";
import { createOpenAiCompatibleClient } from "./openai.js";
import {
  MODEL_ENV,
  type ResolvedProvider,
  type UnresolvedProvider,
} from "./types.js";

/** Turn the environment into a client, or explain why there is none.
 *
 * Precedence: an explicit command wins over HTTP, because a user who configured
 * both is telling us the harness is the intended route. Neither is enabled by
 * default and no endpoint is hardcoded except the conventional OpenAI base,
 * which still requires a key and a model name.
 *
 * This function is pure with respect to I/O: it reads the env map it is given
 * and constructs a client. Nothing here performs a request. */

export interface ResolveProviderOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  spawnImpl?: typeof import("node:child_process").spawn;
  timeoutMs?: number;
}

export function resolveModelProvider(
  opts: ResolveProviderOptions = {},
): ResolvedProvider | UnresolvedProvider {
  const env = opts.env ?? process.env;

  const command = env[MODEL_ENV.command]?.trim();
  if (command) {
    const args = env[MODEL_ENV.commandArgs]?.trim();
    const { client, info } = createCommandClient({
      command,
      ...(args ? { args: args.split(/\s+/) } : {}),
      ...(opts.spawnImpl !== undefined && { spawnImpl: opts.spawnImpl }),
      ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
    });
    return { client, info };
  }

  const apiKey = env[MODEL_ENV.key]?.trim();
  const model = env[MODEL_ENV.name]?.trim();
  if (apiKey && model) {
    const baseUrl = env[MODEL_ENV.base]?.trim() || "https://api.openai.com/v1";
    const { client, info } = createOpenAiCompatibleClient({
      baseUrl,
      apiKey,
      model,
      ...(opts.fetchImpl !== undefined && { fetchImpl: opts.fetchImpl }),
      ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
    });
    return { client, info };
  }

  const missing: string[] = [];
  if (!apiKey) missing.push(MODEL_ENV.key);
  if (!model) missing.push(MODEL_ENV.name);
  return {
    client: undefined,
    reason:
      `no model configured — set ${MODEL_ENV.command} to an executable that reads stdin and writes stdout, ` +
      `or set ${missing.join(" and ")} (and optionally ${MODEL_ENV.base}) for an OpenAI-compatible endpoint`,
  };
}
