/** Pinned local models for `complyloop docs --local-model`.
 *
 * Each entry pins a Hugging Face GGUF file, its SHA-256, and its licence. The
 * CLI downloads it once, verifies the hash, caches it under ~/.cache/complyloop,
 * and records the hash in every judgement log (§8.3). No weights are bundled
 * in the npm package; the binary itself stays small. */

export interface PinnedModel {
  id: string;
  name: string;
  repo: string;
  file: string;
  sha256: string;
  size: number;
  license: string;
  quant: string;
}

export const DEFAULT_LOCAL_MODEL = "qwen3-4b-instruct-q4_k_m";

/** A lighter, faster option for low-RAM laptops. It is about half the size of
 * the default 4B model and produces noticeably weaker document judgements, so
 * it is opt-in rather than the default. Use it when the 4B model is too slow
 * for the machine; the deterministic no-model path is unaffected either way. */
export const LITE_LOCAL_MODEL = "qwen3-1.7b-instruct-q4_k_m";

export const PINNED_MODELS: Record<string, PinnedModel> = {
  [DEFAULT_LOCAL_MODEL]: {
    id: DEFAULT_LOCAL_MODEL,
    name: "Qwen3 4B Instruct 2507 Q4_K_M",
    repo: "unsloth/Qwen3-4B-Instruct-2507-GGUF",
    file: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    sha256: "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
    size: 2_497_281_120,
    license: "apache-2.0",
    quant: "Q4_K_M",
  },
  [LITE_LOCAL_MODEL]: {
    id: LITE_LOCAL_MODEL,
    name: "Qwen3 1.7B Instruct Q4_K_M (lite)",
    repo: "lm-kit/qwen-3-1.7b-instruct-gguf",
    file: "Qwen3-1.7B-Q4_K_M.gguf",
    sha256: "b047d6617eba56dcfa3357566b06807f54b15816faf6182aabd12d7e2378e537",
    size: 1_282_439_360,
    license: "apache-2.0",
    quant: "Q4_K_M",
  },
};

export function isPinnedModelAlias(alias: string): alias is keyof typeof PINNED_MODELS {
  return alias in PINNED_MODELS;
}

export function listPinnedModelAliases(): string[] {
  return Object.keys(PINNED_MODELS);
}
