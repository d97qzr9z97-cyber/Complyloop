/** `complyloop model <status|install|remove|path>`
 *
 * Thin: argv in, the modules beside this one do the work. Readline lives here
 * rather than in `install.ts`/`remove.ts` so those stay testable without a
 * terminal, matching how `intake-runner.ts` wraps the pure walkers. */

import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { DEFAULT_LOCAL_MODEL } from "./registry.js";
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

function usage(): string {
  return [
    "complyloop model <command>",
    "",
    "  status            what is installed, what it costs, what it unlocks",
    "  install [--yes]   download the inference runtime and the pinned weights",
    "  remove [--yes] [--runtime]   delete the weights (and optionally the runtime)",
    "  path              print the resolved weights path, for scripting",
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
    out(describeModelState(await probeModel()).join("\n"));
    return;
  }

  if (sub === "path") {
    const state = await probeModel();
    if (state.weights_path === undefined) {
      out("no weights installed — run `complyloop model install`");
      process.exitCode = 1;
      return;
    }
    out(state.weights_path);
    return;
  }

  if (sub === "install") {
    try {
      await installModel({ notify: out, ...(confirm !== undefined && { confirm }) });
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
    notify: out,
    includeRuntime: rest.includes("--runtime"),
    ...(confirm !== undefined && { confirm }),
  });
}

export { DEFAULT_LOCAL_MODEL };
