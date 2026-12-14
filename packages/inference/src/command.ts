import { spawn } from "node:child_process";
import type { ModelClient, ProviderInfo } from "./types.js";

/** Command transport — the "harness" option.
 *
 * A user who already runs a coding agent (or any program) can point ComplyLoop
 * at it: the executable receives the prompt on stdin and must write the answer
 * to stdout. ComplyLoop never learns the agent's credentials, never opens a
 * socket itself, and never scrapes a subscription session.
 *
 * `shell: false` on purpose — the command is an executable plus an argv array,
 * not a shell string, so a stray `;` in configuration cannot run a second
 * command. Output is bounded; stderr is captured for the error message. */

export interface CommandOptions {
  command: string;
  args?: string[];
  timeoutMs?: number;
  /** injectable for tests */
  spawnImpl?: typeof spawn;
}

export interface CommandClientResult {
  client: ModelClient;
  info: ProviderInfo;
}

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_BYTES = 5_000_000;

export function createCommandClient(opts: CommandOptions): CommandClientResult {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const spawnFn = opts.spawnImpl ?? spawn;

  const client: ModelClient = (prompt) =>
    new Promise<string>((resolve, reject) => {
      const child = spawnFn(opts.command, opts.args ?? [], {
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(() => reject(new Error(`model command timed out after ${timeoutMs}ms`)));
      }, timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        if (stdout.length > MAX_OUTPUT_BYTES) {
          child.kill("SIGKILL");
          finish(() => reject(new Error("model command produced more output than expected")));
          return;
        }
        stdout += chunk.toString("utf-8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderr.length < 4000) stderr += chunk.toString("utf-8");
      });
      child.on("error", (error) => finish(() => reject(new Error(`model command failed to start: ${error.message}`))));
      child.on("close", (code) => {
        if (code !== 0) {
          finish(() =>
            reject(new Error(`model command exited ${code}${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : ""}`)),
          );
          return;
        }
        const text = stdout.trim();
        if (text.length === 0) {
          finish(() => reject(new Error("model command produced no text")));
          return;
        }
        finish(() => resolve(text));
      });

      // A closed stdin surfaces as EPIPE on the child; swallow it here so the
      // close handler can report the real failure.
      child.stdin?.on("error", () => {});
      child.stdin?.end(prompt);
    });

  return { client, info: { transport: "command", target: opts.command } };
}
