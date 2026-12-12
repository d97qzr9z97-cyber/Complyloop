/** `complyloop model <status|install|remove|path>`
 *
 * Thin: argv in, the modules beside this one do the work. Readline lives here
 * rather than in `install.ts`/`remove.ts` so those stay testable without a
 * terminal, matching how `intake-runner.ts` wraps the pure walkers. */

import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import {
  DEFAULT_LOCAL_MODEL,
  isPinnedModelAlias,
  listPinnedModelAliases,
  PINNED_MODELS,
} from "./registry.js";
import { probeModel } from "./probe.js";
import { describeModelState } from "./status.js";
import { installModel, InstallAbortedError } from "./install.js";
import { removeModel } from "./remove.js";

export interface ModelCommandOptions {
  argv: string[];
  out?: (message: string) => void;
  /** Injected in tests; omitted means "no prompt", as `--yes` does. */
  confirm?: (question: string) => Promise<boolean>;
}

const SUBCOMMANDS = ["status", "install", "remove", "path"] as const;
const FLAGS = new Set(["--yes", "-y", "--runtime"]);

function aliases(): string {
  return listPinnedModelAliases()
    .map((alias) => `  ${alias} — ${PINNED_MODELS[alias]!.name}`)
    .join("\n");
}

function usage(): string {
  return [
    "complyloop model <command> [alias] [--yes]",
    "",
    "  status [alias]            what is installed, what it costs, what it unlocks",
    "  install [alias] [--yes]   download the inference runtime and the pinned weights",
    "  remove [alias] [--yes] [--runtime]   delete the weights (and optionally the runtime)",
    "  path [alias]              print the resolved weights path, for scripting",
    "",
    "Aliases:",
    aliases(),
    "",
    `Default alias: ${DEFAULT_LOCAL_MODEL}`,
    "The lite alias is about half the size and faster, with lower document accuracy.",
  ].join("\n");
}

export async function runModelCommand(opts: ModelCommandOptions): Promise<void> {
  const out = opts.out ?? ((m: string) => console.log(m));
  const [sub, ...rest] = opts.argv;

  if (sub === undefined || !(SUBCOMMANDS as readonly string[]).includes(sub)) {
    if (sub !== undefined) out(`unknown: complyloop model ${sub}\n`);
    out(usage());
    return;
  }

  const aliasArg = rest.find((arg) => !FLAGS.has(arg) && !arg.startsWith("-"));
  const alias = aliasArg ?? DEFAULT_LOCAL_MODEL;
  if (!isPinnedModelAlias(alias)) {
    out(`unknown model alias: ${alias}\n`);
    out(usage());
    process.exitCode = 1;
    return;
  }

  const yes = rest.includes("--yes") || rest.includes("-y");
  // A confirm of `undefined` is what `--yes` means to install/remove: no prompt.
  const askUser = async (question: string): Promise<boolean> => {
    if (opts.confirm !== undefined) return opts.confirm(question);
    const rl = readline.createInterface({ input, output });
    try {
      const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
      return answer === "y" || answer === "yes";
    } finally {
      rl.close();
    }
  };
  const confirm = yes ? undefined : askUser;

  if (sub === "status") {
    out(describeModelState(await probeModel(alias)).join("\n"));
    return;
  }

  if (sub === "path") {
    const state = await probeModel(alias);
    if (state.weights_path === undefined) {
      out(`no weights installed for ${alias} — run \`complyloop model install ${alias}\``);
      process.exitCode = 1;
      return;
    }
    out(state.weights_path);
    return;
  }

  if (sub === "install") {
    try {
      await installModel({ alias, notify: out, ...(confirm !== undefined && { confirm }) });
    } catch (err) {
      if (err instanceof InstallAbortedError) {
        out(err.message);
        return;
      }
      throw err;
    }
    return;
  }

  await removeModel({
    alias,
    notify: out,
    includeRuntime: rest.includes("--runtime"),
    ...(confirm !== undefined && { confirm }),
  });
}

export { DEFAULT_LOCAL_MODEL };
