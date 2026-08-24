/** Locating the local-inference runtime, which is NOT shipped with the CLI.
 *
 * WHY IT IS NOT SHIPPED. `node-llama-cpp` was an `optionalDependency`, which
 * npm installs by default — so every `npm i -g @complyloop/cli` pulled ~51 MB
 * of native bindings and ran a postinstall script, whether or not the client
 * ever wanted a model. Measured: a clean install went from 149 MB to ~98 MB
 * once it moved out. A tool whose first promise is "this runs locally and
 * costs you nothing" should not open by downloading an inference engine.
 *
 * So the runtime is acquired deliberately, by `complyloop model install`, and
 * everything else degrades to the zero-network lexical path without it.
 *
 * WHERE IT IS LOOKED FOR, in order:
 *   1. the ordinary module graph — true in this workspace (it is a
 *      devDependency) and true for anyone who installed it themselves;
 *   2. the managed runtime directory this CLI owns.
 * Neither found means the caller gets an actionable error naming the command
 * that fixes it, never a raw MODULE_NOT_FOUND.
 *
 * The surface below is a STRUCTURAL type, not an import of the real package's
 * types. The published `.d.ts` must not reference a package the user may not
 * have installed, or `tsc` breaks for every consumer over a feature most of
 * them never enable. */

import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const RUNTIME_PACKAGE = "node-llama-cpp";
/** Kept in step with the devDependency range in this package's package.json. */
export const RUNTIME_VERSION_RANGE = "^3.19.1";

/** Only the members this CLI actually calls. Deliberately minimal: a wider
 *  surface would be a wider promise about a package we do not control. */
export interface LlamaContext {
  getSequence(): unknown;
  dispose(): Promise<void>;
}

export interface LlamaModel {
  createContext(opts: { contextSize: number }): Promise<LlamaContext>;
}

export interface Llama {
  loadModel(opts: { modelPath: string }): Promise<LlamaModel>;
  createGrammarForJsonSchema(schema: unknown): Promise<unknown>;
}

export interface LlamaOptions {
  logLevel?: "disabled" | "fatal" | "error" | "warn" | "info" | "log" | "debug";
}

export interface LlamaRuntime {
  getLlama: (options?: LlamaOptions) => Promise<Llama>;
  resolveModelFile: (uri: string, cacheDir: string) => Promise<string>;
  LlamaChatSession: new (opts: { contextSequence: unknown }) => {
    prompt: (prompt: string, opts?: Record<string, unknown>) => Promise<string>;
  };
  QwenChatWrapper?: new (opts?: { thoughts?: "auto" | "discourage" }) => unknown;
}

/** Where `complyloop model install` puts the runtime. Sibling of the model
 *  cache, so `model remove` can reason about one directory tree. */
export function runtimeDir(): string {
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, "complyloop", "runtime");
  }
  return join(homedir(), ".cache", "complyloop", "runtime");
}

/** Resolve the runtime out of the managed directory, or undefined if absent. */
function resolveFromRuntimeDir(dir: string): string | undefined {
  // createRequire needs a file path to resolve *from*; the file need not exist.
  const req = createRequire(join(dir, "__resolve__.cjs"));
  try {
    return req.resolve(RUNTIME_PACKAGE);
  } catch {
    return undefined;
  }
}

export class RuntimeMissingError extends Error {
  constructor() {
    super(
      `the local model runtime is not installed.\n` +
        `  Run: complyloop model install\n` +
        `  It fetches ${RUNTIME_PACKAGE} (~51 MB) into ${runtimeDir()}.\n` +
        `  Everything else works without it — the built-in judge needs no model.`,
    );
    this.name = "RuntimeMissingError";
  }
}

/** True when inference could run right now, without downloading anything. */
export function isRuntimeInstalled(): boolean {
  if (resolveFromRuntimeDir(runtimeDir()) !== undefined) return true;
  try {
    createRequire(import.meta.url).resolve(RUNTIME_PACKAGE);
    return true;
  } catch {
    return false;
  }
}

/** Load the runtime, or throw a RuntimeMissingError naming the fix.
 *
 *  The bare-specifier import is tried FIRST and on purpose: it is what the
 *  workspace and the test suite resolve, so `vi.mock("node-llama-cpp")` keeps
 *  intercepting exactly as before. */
export async function loadLlamaRuntime(): Promise<LlamaRuntime> {
  try {
    return (await import(RUNTIME_PACKAGE)) as unknown as LlamaRuntime;
  } catch {
    // fall through to the managed directory
  }

  const dir = runtimeDir();
  if (!existsSync(dir)) throw new RuntimeMissingError();
  const resolved = resolveFromRuntimeDir(dir);
  if (resolved === undefined) throw new RuntimeMissingError();

  return (await import(pathToFileURL(resolved).href)) as unknown as LlamaRuntime;
}
