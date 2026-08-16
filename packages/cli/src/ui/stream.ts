import { ai } from "./theme.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Render AI prose with a typewriter effect (word by word) so the user sees the
 *  agent "working" instead of a wall of text appearing at once. Newlines in the
 *  source are preserved as line breaks, and continuation lines stay in the same
 *  two-space gutter as the rest of the conversation. Non-TTY runs (CI, tests,
 *  pipes) skip the effect and emit the whole string through `out` so output
 *  stays deterministic and fully captured. */
export async function streamAI(
  text: string,
  opts: { tty: boolean; out: (s: string) => void },
): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (!opts.tty) {
    opts.out(ai(trimmed));
    return;
  }
  process.stdout.write("  ");
  for (const tok of trimmed.split(/(\s+)/)) {
    if (tok === "") continue;
    if (/^\s+$/.test(tok)) {
      process.stdout.write(tok.includes("\n") ? "\n  " : " ");
    } else {
      process.stdout.write(ai(tok));
      await sleep(14);
    }
  }
  process.stdout.write("\n");
}
