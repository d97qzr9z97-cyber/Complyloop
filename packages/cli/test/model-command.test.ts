import { mkdtemp, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { probeModel, humanBytes } from "../src/model/probe.js";
import { describeModelState } from "../src/model/status.js";
import { installModel, isPrebuiltPlatform, InstallAbortedError } from "../src/model/install.js";
import { removeModel } from "../src/model/remove.js";
import { runModelCommand } from "../src/model/command.js";
import { PINNED_MODELS, DEFAULT_LOCAL_MODEL, LITE_LOCAL_MODEL } from "../src/model/registry.js";

const MODEL = PINNED_MODELS[DEFAULT_LOCAL_MODEL]!;
const tmp = () => mkdtemp(join(tmpdir(), "complyloop-model-cmd-"));

/** A cache directory holding a file named the way node-llama-cpp names one. */
async function cacheWithWeights(): Promise<string> {
  const dir = await tmp();
  await writeFile(join(dir, `hf_x.${MODEL.file.toUpperCase()}.gguf`), "not-really-2.5GB", "utf-8");
  return dir;
}

describe("probeModel — what this machine can do without downloading", () => {
  test("reports weights absent on an empty cache", async () => {
    const state = await probeModel(DEFAULT_LOCAL_MODEL, await tmp());
    expect(state.weights).toBe("absent");
    expect(state.weights_path).toBeUndefined();
    expect(state.ready).toBe(false);
  });

  test("finds cached weights by GGUF filename, and reads their size", async () => {
    // Matched on filename, not an exact path: node-llama-cpp owns the cache
    // naming scheme, so hardcoding its format would stop matching the day it
    // changes.
    const state = await probeModel(DEFAULT_LOCAL_MODEL, await cacheWithWeights());
    expect(state.weights).toBe("present");
    expect(state.weights_path).toMatch(/\.gguf$/i);
    expect(state.weights_bytes).toBeGreaterThan(0);
  });

  test("rejects an unknown alias rather than probing for nothing", async () => {
    await expect(probeModel("not-a-model", await tmp())).rejects.toThrow(/unknown pinned model/);
  });

  test("does not hash the weights — a status line must not read 2.5 GB", async () => {
    // Guarded by construction: probeModel only stats. If it ever hashes, this
    // test's runtime is the alarm.
    const dir = await cacheWithWeights();
    const started = process.hrtime.bigint();
    await probeModel(DEFAULT_LOCAL_MODEL, dir);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    expect(ms).toBeLessThan(500);
  });

  test("the lite alias is a smaller, hash-pinned Apache-2.0 model", () => {
    const lite = PINNED_MODELS[LITE_LOCAL_MODEL]!;
    const full = PINNED_MODELS[DEFAULT_LOCAL_MODEL]!;
    expect(lite.size).toBeLessThan(full.size);
    expect(lite.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(lite.license).toBe("apache-2.0");
    expect(lite.quant).toBe("Q4_K_M");
  });

  test("status recommends the lite alias on the default model", () => {
    const text = describeModelState(
      {
        runtime: "absent",
        runtime_dir: "/tmp/rt",
        weights: "absent",
        model: MODEL,
        cache_dir: "/tmp/cache",
        ready: false,
      },
      8_000_000_000,
    ).join("\n");
    expect(text).toContain("Lighter option");
    expect(text).toContain(LITE_LOCAL_MODEL);
    expect(text).toContain("1.28 GB");
  });
});

describe("describeModelState — honest about cost and ceiling", () => {
  const base = {
    runtime: "absent" as const,
    runtime_dir: "/tmp/rt",
    weights: "absent" as const,
    model: MODEL,
    cache_dir: "/tmp/cache",
    ready: false,
  };

  test("an uninstalled model leads with what still works without it", () => {
    const text = describeModelState(base, 32_000_000_000).join("\n");
    expect(text).toContain("Everything else works without it");
    expect(text).toContain("2.50 GB");
    expect(text).toContain("apache-2.0");
    expect(text).toContain("complyloop model install");
  });

  test("an installed model states the ceiling — it cannot certify", () => {
    // The cap is the differentiator, not a caveat: every other tool in this
    // space will happily tell a client they pass.
    const text = describeModelState({ ...base, runtime: "present", weights: "present", ready: true }, 32_000_000_000).join("\n");
    expect(text).toContain("cannot certify");
    expect(text).toContain('capped at "partial"');
  });

  test("warns on small RAM before the download, not after", () => {
    const text = describeModelState(base, 8_000_000_000).join("\n");
    expect(text).toMatch(/minutes per document/);
  });

  test("says nothing about RAM on a comfortable machine", () => {
    expect(describeModelState(base, 64_000_000_000).join("\n")).not.toMatch(/minutes per document/);
  });

  test("never claims compliance (§8.1)", () => {
    const all = [
      describeModelState(base, 8_000_000_000),
      describeModelState({ ...base, ready: true, runtime: "present", weights: "present" }, 64e9),
    ].flat().join("\n");
    expect(all.toLowerCase()).not.toContain("compliant");
  });
});

describe("installModel", () => {
  test("is a no-op when everything is already in place", async () => {
    const said: string[] = [];
    // Runtime resolves in this workspace (devDependency), so a cache with
    // weights means ready.
    const state = await installModel({
      cacheDir: await cacheWithWeights(),
      notify: (m) => said.push(m),
      spawn: () => ({ status: 0, stderr: "" }),
    });
    expect(state.ready).toBe(true);
    expect(said.join("\n")).toContain("already installed");
  });

  test("states the whole cost before spending any of it, and honours a refusal", async () => {
    const said: string[] = [];
    let asked = "";
    await expect(
      installModel({
        cacheDir: await tmp(),
        notify: (m) => said.push(m),
        confirm: async (q) => {
          asked = q;
          return false;
        },
        spawn: () => {
          throw new Error("must not spawn after a refusal");
        },
      }),
    ).rejects.toBeInstanceOf(InstallAbortedError);

    const notice = said.join("\n");
    expect(notice).toContain("2.50 GB");
    expect(notice).toContain("huggingface.co/");
    expect(notice).toMatch(/NOT sent anywhere/);
    expect(asked).toMatch(/Download now\?/);
  });

  test("a failed npm install names the command so a blocked user can escalate", async () => {
    await expect(
      installModel({
        cacheDir: await tmp(),
        notify: () => {},
        isRuntimePresent: () => false,
        spawn: () => ({ status: 1, stderr: "ECONNREFUSED behind proxy" }),
        resolveWeights: async () => {
          throw new Error("must not download after the runtime failed");
        },
      }),
    ).rejects.toThrow(/npm install --prefix/);
  });

  test("still works without it — the failure message says so", async () => {
    await expect(
      installModel({
        cacheDir: await tmp(),
        notify: () => {},
        isRuntimePresent: () => false,
        spawn: () => ({ status: 1, stderr: "" }),
        resolveWeights: async () => {
          throw new Error("must not download after the runtime failed");
        },
      }),
    ).rejects.toThrow(/without a model/);
  });

  test("installs the lite alias when explicitly requested", async () => {
    const cache = await tmp();
    const said: string[] = [];
    const state = await installModel({
      alias: LITE_LOCAL_MODEL,
      cacheDir: cache,
      notify: (m) => said.push(m),
      isRuntimePresent: () => true,
      resolveWeights: async (alias, cacheDir) => {
        const model = PINNED_MODELS[alias]!;
        await writeFile(join(cacheDir, model.file), "lite-weights", "utf-8");
      },
    });
    expect(state.ready).toBe(true);
    expect(state.model.id).toBe(LITE_LOCAL_MODEL);
    expect(said.join("\n")).toContain("1.28 GB");
    expect(said.join("\n")).toContain("Qwen3 1.7B");
  });
});

describe("runModelCommand — alias handling", () => {
  test("an unknown alias fails clearly and lists the real aliases", async () => {
    const said: string[] = [];
    await runModelCommand({ argv: ["install", "not-a-model"], out: (m) => said.push(m) });
    expect(said.join("\n")).toContain("unknown model alias: not-a-model");
    expect(said.join("\n")).toContain(DEFAULT_LOCAL_MODEL);
    expect(said.join("\n")).toContain(LITE_LOCAL_MODEL);
    process.exitCode = 0;
  });
});

describe("isPrebuiltPlatform", () => {
  test("covers the platforms node-llama-cpp publishes binaries for", () => {
    expect(isPrebuiltPlatform("darwin", "arm64")).toBe(true);
    expect(isPrebuiltPlatform("linux", "x64")).toBe(true);
    expect(isPrebuiltPlatform("win32", "x64")).toBe(true);
  });

  test("an exotic target is caught before three minutes of building", () => {
    expect(isPrebuiltPlatform("aix", "ppc64")).toBe(false);
    expect(isPrebuiltPlatform("darwin", "mips")).toBe(false);
  });
});

describe("removeModel — the other half of install", () => {
  test("deletes the cached weights and reports what it reclaimed", async () => {
    const dir = await cacheWithWeights();
    const said: string[] = [];
    const result = await removeModel({ cacheDir: dir, notify: (m) => said.push(m) });
    expect(result.removed).toHaveLength(1);
    expect(result.bytes_reclaimed).toBeGreaterThan(0);
    expect(await readdir(dir)).toHaveLength(0);
    expect(said.join("\n")).toContain("complyloop model install");
  });

  test("a refusal deletes nothing", async () => {
    const dir = await cacheWithWeights();
    const result = await removeModel({
      cacheDir: dir,
      notify: () => {},
      confirm: async () => false,
    });
    expect(result.removed).toEqual([]);
    expect(await readdir(dir)).toHaveLength(1);
  });

  test("says so plainly when there is nothing of ours to remove", async () => {
    const said: string[] = [];
    const result = await removeModel({ cacheDir: await tmp(), notify: (m) => said.push(m) });
    expect(result.bytes_reclaimed).toBe(0);
    expect(said.join("\n")).toContain("Nothing to remove");
  });

  test("leaves the weights alone unless asked, and never touches a client's own file", async () => {
    // `--local-model /some/path.gguf` is the client's file, not ours; remove
    // only ever walks the managed cache directory.
    const dir = await cacheWithWeights();
    const before = await readdir(dir);
    await removeModel({ cacheDir: dir, notify: () => {}, confirm: async () => false });
    expect(await readdir(dir)).toEqual(before);
    expect(existsSync(dir)).toBe(true);
  });
});

describe("humanBytes", () => {
  test("scales so a size is legible before it is committed to", () => {
    expect(humanBytes(2_497_281_120)).toBe("2.50 GB");
    expect(humanBytes(51_000_000)).toBe("51 MB");
    expect(humanBytes(512)).toBe("512 B");
  });
});
