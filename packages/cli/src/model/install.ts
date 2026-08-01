/** Acquiring the local model, deliberately and in two halves.
 *
 * This is the one place ComplyLoop reaches the network for something other than
 * the client's own choosing, so it states the full cost BEFORE spending any of
 * it — runtime megabytes and weight gigabytes together, not one and then a
 * surprise. Declining leaves a fully working tool: the built-in judge needs no
 * model, and every other command is unaffected.
 *
 * WE OWN AN `npm install` HERE, and that is a real liability worth naming:
 * corporate proxies, missing compilers, an unsupported CPU. Three mitigations,
 * in order — preflight the platform against the list node-llama-cpp publishes
 * prebuilt binaries for, print the exact command before running it so a blocked
 * user can hand it to whoever manages their machine, and on failure print that
 * command again rather than pretending the tool is broken. */

import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { DEFAULT_LOCAL_MODEL, PINNED_MODELS } from "./registry.js";
import { defaultCacheDir, resolveLocalModel } from "./resolve.js";
import { RUNTIME_PACKAGE, RUNTIME_VERSION_RANGE, runtimeDir } from "./runtime.js";
import { humanBytes, probeModel, type ModelState } from "./probe.js";

/** Test seam. Real implementation shells out to npm. */
export type SpawnInstall = (
  command: string,
  args: string[],
) => { status: number | null; stderr: string };

const realSpawn: SpawnInstall = (command, args) => {
  const r = spawnSync(command, args, { encoding: "utf-8", stdio: ["ignore", "inherit", "pipe"] });
  return { status: r.status, stderr: r.stderr ?? "" };
};

/** Platform/arch combinations node-llama-cpp ships prebuilt binaries for.
 *  Anything else has to build from source, which needs a toolchain most SMEs
 *  do not have — better to say so up front than to fail three minutes in. */
const PREBUILT: Record<string, string[]> = {
  darwin: ["arm64", "x64"],
  linux: ["x64", "arm64", "arm", "riscv64"],
  win32: ["x64", "arm64"],
};

export function isPrebuiltPlatform(platform: string, arch: string): boolean {
  return PREBUILT[platform]?.includes(arch) ?? false;
}

export interface InstallModelOptions {
  alias?: string;
  cacheDir?: string;
  notify: (message: string) => void;
  /** Omit to skip the prompt (`--yes`). Returning false aborts cleanly. */
  confirm?: (question: string) => Promise<boolean>;
  spawn?: SpawnInstall;
  /** Test seam. In this workspace `node-llama-cpp` is a devDependency, so the
   *  real probe always reports it present and the runtime-install branch is
   *  otherwise unreachable from a test. */
  isRuntimePresent?: () => boolean;
  /** Test seam, and a safety rail: without it a test that reaches this line
   *  starts a real 2.5 GB download. Defaults to the verifying resolver. */
  resolveWeights?: (alias: string, cacheDir: string, notify: (m: string) => void) => Promise<void>;
}

export class InstallAbortedError extends Error {
  constructor() {
    super("install cancelled — nothing was downloaded");
    this.name = "InstallAbortedError";
  }
}

export async function installModel(opts: InstallModelOptions): Promise<ModelState> {
  const alias = opts.alias ?? DEFAULT_LOCAL_MODEL;
  const cacheDir = opts.cacheDir ?? defaultCacheDir();
  const model = PINNED_MODELS[alias];
  if (model === undefined) throw new Error(`unknown pinned model: ${alias}`);

  const before = await probeModel(alias, cacheDir);
  if (before.ready) {
    opts.notify("Local model is already installed. Nothing to do.");
    return before;
  }

  if (!isPrebuiltPlatform(process.platform, process.arch)) {
    throw new Error(
      `no prebuilt inference binary for ${process.platform}/${process.arch}.\n` +
        `  ${RUNTIME_PACKAGE} would have to build from source, which needs a C++ toolchain.\n` +
        `  Everything else in ComplyLoop works without a model.`,
    );
  }

  // State the WHOLE cost before spending any of it.
  const needRuntime =
    opts.isRuntimePresent !== undefined ? !opts.isRuntimePresent() : before.runtime === "absent";
  const needWeights = before.weights === "absent";
  opts.notify(
    [
      "This will download:",
      ...(needRuntime ? [`  · the inference runtime (${RUNTIME_PACKAGE}, ~51 MB)`] : []),
      ...(needWeights
        ? [
            `  · ${model.name} — ${humanBytes(model.size)}, ${model.license}`,
            `    from huggingface.co/${model.repo}`,
          ]
        : []),
      `  to ${runtimeDir()} and ${cacheDir}`,
      "",
      "Your code and documents are NOT sent anywhere. The weights come down;",
      "every judgement afterwards runs on this machine.",
      "",
    ].join("\n"),
  );

  if (opts.confirm !== undefined && !(await opts.confirm("Download now?"))) {
    throw new InstallAbortedError();
  }

  if (needRuntime) {
    const dir = runtimeDir();
    await mkdir(dir, { recursive: true });
    const args = ["install", "--prefix", dir, `${RUNTIME_PACKAGE}@${RUNTIME_VERSION_RANGE}`];
    // Printed so a proxy-blocked user can hand it to whoever runs their machine.
    opts.notify(`Running: npm ${args.join(" ")}\n`);
    const result = (opts.spawn ?? realSpawn)("npm", args);
    if (result.status !== 0) {
      throw new Error(
        `installing ${RUNTIME_PACKAGE} failed (npm exit ${result.status ?? "unknown"}).\n` +
          (result.stderr.trim() ? `  ${result.stderr.trim().split("\n").slice(-3).join("\n  ")}\n` : "") +
          `  Try it yourself: npm ${args.join(" ")}\n` +
          `  ComplyLoop still works without a model.`,
      );
    }
  }

  // resolveLocalModel announces, downloads and verifies the SHA-256 against the
  // pin. A mismatch throws rather than handing unverified weights to inference.
  const fetchWeights =
    opts.resolveWeights ??
    (async (a: string, c: string, n: (m: string) => void) => {
      await resolveLocalModel(a, c, n);
    });
  if (needWeights) await fetchWeights(alias, cacheDir, opts.notify);

  const after = await probeModel(alias, cacheDir);
  opts.notify(
    after.ready
      ? "\nLocal model ready. `complyloop docs <file> --local-model` will now read your documents."
      : "\nInstall finished but the model is still not usable — run `complyloop model status`.",
  );
  return after;
}
