/** What can this machine do right now, without downloading anything?
 *
 * One fs-only read that the opening brief, the wizard's offer and
 * `complyloop model status` all share. No network, no clock, no inference —
 * it must be cheap enough to run on every invocation, because the CLI's first
 * screen tells the user what is unlocked and what is not.
 *
 * The two halves are independent and both have to be true before a model can
 * judge anything: the RUNTIME (`node-llama-cpp`, ~51 MB of native bindings) and
 * the WEIGHTS (a 2.5 GB GGUF). Reporting them separately is not pedantry — a
 * failed weights download leaves the runtime behind, and "install" would
 * otherwise look like it had done nothing. */

import { statSync } from "node:fs";
import { DEFAULT_LOCAL_MODEL, PINNED_MODELS, type PinnedModel } from "./registry.js";
import { defaultCacheDir, findCachedWeights } from "./resolve.js";
import { isRuntimeInstalled, runtimeDir } from "./runtime.js";

export interface ModelState {
  /** the inference engine — installed on demand, never shipped */
  runtime: "present" | "absent";
  runtime_dir: string;
  /** the model file itself */
  weights: "present" | "absent";
  weights_path?: string;
  weights_bytes?: number;
  /** the pinned model this state is about */
  model: PinnedModel;
  cache_dir: string;
  /** true only when both halves are in place */
  ready: boolean;
}

export async function probeModel(
  alias: string = DEFAULT_LOCAL_MODEL,
  cacheDir: string = defaultCacheDir(),
): Promise<ModelState> {
  const model = PINNED_MODELS[alias];
  if (model === undefined) throw new Error(`unknown pinned model: ${alias}`);

  const runtime = isRuntimeInstalled() ? "present" : "absent";
  const cached = await findCachedWeights(model, cacheDir);

  // Size is read but NOT verified against the pin here. Hashing 2.5 GB to draw
  // a status line would make the CLI's first screen take ten seconds;
  // `resolveLocalModel` does the real SHA-256 check before any inference runs.
  let bytes: number | undefined;
  if (cached !== undefined) {
    try {
      bytes = statSync(cached).size;
    } catch {
      bytes = undefined;
    }
  }

  return {
    runtime,
    runtime_dir: runtimeDir(),
    weights: cached === undefined ? "absent" : "present",
    ...(cached !== undefined && { weights_path: cached }),
    ...(bytes !== undefined && { weights_bytes: bytes }),
    model,
    cache_dir: cacheDir,
    ready: runtime === "present" && cached !== undefined,
  };
}

/** Bytes → "2.50 GB". Shared by status and the download announcement. */
export function humanBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${bytes} B`;
}
