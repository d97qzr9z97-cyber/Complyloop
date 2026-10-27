/** Giving the disk back.
 *
 * 2.5 GB with no documented way to remove it is user-hostile, and on a tool
 * that asks to be trusted about what it puts on someone's machine it is also
 * inconsistent. `model remove` is therefore not a convenience — it is the other
 * half of `model install`.
 *
 * It reports what it reclaimed, and it never removes anything the client did
 * not get from us: only the managed runtime directory and the pinned weights in
 * our own cache. A `--local-model /some/path.gguf` the client supplied
 * themselves is theirs, and is left alone. */

import { rm } from "node:fs/promises";
import { statSync } from "node:fs";
import { DEFAULT_LOCAL_MODEL, PINNED_MODELS } from "./registry.js";
import { defaultCacheDir } from "./resolve.js";
import { runtimeDir } from "./runtime.js";
import { humanBytes, probeModel } from "./probe.js";

export interface RemoveModelOptions {
  alias?: string;
  cacheDir?: string;
  notify: (message: string) => void;
  /** Omit to skip the prompt (`--yes`). Returning false aborts. */
  confirm?: (question: string) => Promise<boolean>;
  /** Also delete the inference runtime, not just the weights. */
  includeRuntime?: boolean;
}

export interface RemoveModelResult {
  removed: string[];
  bytes_reclaimed: number;
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

export async function removeModel(opts: RemoveModelOptions): Promise<RemoveModelResult> {
  const alias = opts.alias ?? DEFAULT_LOCAL_MODEL;
  const cacheDir = opts.cacheDir ?? defaultCacheDir();
  if (PINNED_MODELS[alias] === undefined) throw new Error(`unknown pinned model: ${alias}`);

  const state = await probeModel(alias, cacheDir);
  const targets: string[] = [];
  let bytes = 0;

  if (state.weights_path !== undefined) {
    targets.push(state.weights_path);
    bytes += state.weights_bytes ?? sizeOf(state.weights_path);
  }
  if (opts.includeRuntime === true && state.runtime === "present") targets.push(runtimeDir());

  if (targets.length === 0) {
    opts.notify("Nothing to remove — no managed weights or runtime found.");
    return { removed: [], bytes_reclaimed: 0 };
  }

  opts.notify(["This will delete:", ...targets.map((t) => `  · ${t}`), ""].join("\n"));
  if (opts.confirm !== undefined && !(await opts.confirm("Delete them?"))) {
    opts.notify("Cancelled — nothing was deleted.");
    return { removed: [], bytes_reclaimed: 0 };
  }

  for (const t of targets) await rm(t, { recursive: true, force: true });

  opts.notify(
    `Removed ${targets.length} item(s)` +
      (bytes > 0 ? `, reclaiming ${humanBytes(bytes)}.` : ".") +
      "\nReinstall any time with `complyloop model install`.",
  );
  return { removed: targets, bytes_reclaimed: bytes };
}
