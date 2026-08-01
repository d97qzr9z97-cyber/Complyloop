import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import {
  PINNED_MODELS,
  isPinnedModelAlias,
  listPinnedModelAliases,
  type PinnedModel,
} from "./registry.js";
import { loadLlamaRuntime } from "./runtime.js";

export interface ResolvedModel {
  /** absolute path to the verified GGUF file */
  path: string;
  /** SHA-256 of the file contents */
  sha256: string;
  /** set when the file came from a pinned entry */
  pinned?: PinnedModel;
}

/** Cross-platform cache directory for downloaded weights. */
export function defaultCacheDir(): string {
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, "complyloop", "cache", "models");
  }
  return join(homedir(), ".cache", "complyloop", "models");
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  const stream = createReadStream(path);
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Has this model already been fetched?
 *
 * Matched on the GGUF filename rather than an exact path: node-llama-cpp owns
 * the cache-naming scheme and mangles the repo into it, so hardcoding its
 * format here would silently stop matching the day it changes — and a wrong
 * answer only costs a redundant notice, never a wrong download. Deliberately
 * not a hash check: that would read 2.5 GB to decide whether to print a line. */
export async function findCachedWeights(
  model: PinnedModel,
  cacheDir: string,
): Promise<string | undefined> {
  const stem = model.file.replace(/\.gguf$/i, "").toLowerCase();
  try {
    const hit = (await readdir(cacheDir)).find((e) => e.toLowerCase().includes(stem));
    return hit === undefined ? undefined : join(cacheDir, hit);
  } catch {
    return undefined; // no cache dir yet — nothing is cached
  }
}

async function isProbablyCached(model: PinnedModel, cacheDir: string): Promise<boolean> {
  return (await findCachedWeights(model, cacheDir)) !== undefined;
}

/** Bytes → "2.50 GB", so a size is legible before it is committed to. */
function humanSize(bytes: number): string {
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

/** Announce a download before starting it.
 *
 * A tool whose entire posture is "nothing leaves your machine unless you choose
 * it" must not quietly pull 2.5 GB from a third party. The registry has carried
 * `size` and `license` since it was written; this is where they earn their
 * place. Printed rather than prompted: the client already opted in by passing
 * `--local-model`, so this states what that opt-in means and where the bytes
 * come from, without stalling a scripted run on a TTY question. */
function announceDownload(model: PinnedModel, cacheDir: string, notify: (m: string) => void): void {
  notify(
    [
      `Downloading model weights (first run only):`,
      `  ${model.name} · ${model.quant} · ${humanSize(model.size)} · ${model.license}`,
      `  from huggingface.co/${model.repo}`,
      `  to   ${cacheDir}`,
      `  Verified against a pinned SHA-256. Your documents are NOT sent anywhere —`,
      `  the weights come down, and every judgement runs on this machine.`,
      ``,
    ].join("\n"),
  );
}

async function resolvePinnedModel(
  model: PinnedModel,
  cacheDir: string,
  notify: (m: string) => void,
): Promise<ResolvedModel> {
  await mkdir(cacheDir, { recursive: true });
  if (!(await isProbablyCached(model, cacheDir))) announceDownload(model, cacheDir, notify);
  // node-llama-cpp handles HuggingFace downloads and caching by filename. It is
  // not shipped with the CLI — see ./runtime.ts for why and where it is found.
  const { resolveModelFile } = await loadLlamaRuntime();
  const uri = `hf:${model.repo}:${model.file}`;
  const path = await resolveModelFile(uri, cacheDir);
  const sha256 = await sha256File(path);
  if (sha256 !== model.sha256) {
    throw new Error(
      `model hash mismatch for ${model.id}: expected ${model.sha256}, got ${sha256}. ` +
        `Delete ${path} and run again.`,
    );
  }
  return { path, sha256, pinned: model };
}

/** Resolve a local-model spec to a verified GGUF path.
 *
 * - If `spec` is a pinned alias, download (or reuse) the pinned weights from
 *   HuggingFace and verify the SHA-256.
 * - If `spec` is an existing file path, compute and return its SHA-256.
 * - Otherwise error with the alias list. */
export async function resolveLocalModel(
  spec: string,
  cacheDir: string = defaultCacheDir(),
  /** where the download notice goes; injected so tests can capture it */
  notify: (message: string) => void = (m) => console.log(m),
): Promise<ResolvedModel> {
  if (isPinnedModelAlias(spec)) {
    return resolvePinnedModel(PINNED_MODELS[spec]!, cacheDir, notify);
  }

  const absolute = resolve(spec);
  if (!existsSync(absolute)) {
    const aliases = listPinnedModelAliases().join(", ");
    throw new Error(
      `local model not found: ${spec}. Pass a path to a .gguf file or one of the pinned aliases: ${aliases}`,
    );
  }

  const sha256 = await sha256File(absolute);
  return { path: absolute, sha256 };
}
