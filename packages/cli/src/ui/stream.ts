import { ARTIFACT_TYPES } from "@complyloop/shared";
import { ai, bold, highlight, zone } from "./theme.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Word-by-word cadence (ms). Deliberately a touch slow so the user can read
 *  along with the agent instead of a wall of text landing at once. */
const STEP_MS = 30;

const ARTIFACT_SET = new Set(ARTIFACT_TYPES.map((a) => a.toLowerCase()));
const ZONE_RE = /^(initial|developing|emerging|established)\b/i;
const SCORE_RE = /\b\d{1,3}\/\d{1,3}\b/;

/** Recolor a single word so the *important* bits stand out inside the purple
 *  prose — the readiness score, the maturity zone, and any document/artifact
 *  name — without recoloring the whole message. Everything else stays purple. */
function paintWord(tok: string): string {
  // Maturity zone → its own color, bold.
  const zm = ZONE_RE.exec(tok);
  if (zm) {
    const word = zm[0];
    const rest = tok.slice(word.length);
    const fn = /established/i.test(word) ? zone.green : /developing|emerging/i.test(word) ? zone.yellow : zone.red;
    return fn(bold(word)) + ai(rest);
  }
  // Readiness score (e.g. 51/100) → bold cyan.
  if (SCORE_RE.test(tok)) return bold(highlight(tok));
  // An artifact/document name (strip trailing punctuation before matching).
  const bare = tok.toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (ARTIFACT_SET.has(bare)) return bold(highlight(tok));
  return ai(tok);
}

/** Render AI prose with a typewriter effect (word by word) so the user sees the
 *  agent "working" instead of a wall of text appearing at once. Key facts inside
 *  the text (score / zone / artifact) are highlighted in bold + cyan. Newlines in
 *  the source are preserved as line breaks, and continuation lines stay in the
 *  same two-space gutter. `large` adds breathing room before each message for
 *  readability. Non-TTY runs (CI, tests, pipes) skip the effect and emit the
 *  whole string through `out` so output stays deterministic. */
export async function streamAI(
  text: string,
  opts: { tty: boolean; out: (s: string) => void; large?: boolean },
): Promise<void> {
  const trimmed = cleanAssistantText(text).trim();
  if (!trimmed) return;
  if (!opts.tty) {
    opts.out(ai(trimmed));
    return;
  }
  process.stdout.write(opts.large ? "\n  " : "  ");
  for (const tok of trimmed.split(/(\s+)/)) {
    if (tok === "") continue;
    if (/^\s+$/.test(tok)) {
      process.stdout.write(tok.includes("\n") ? "\n  " : " ");
    } else {
      process.stdout.write(paintWord(tok));
      await sleep(STEP_MS);
    }
  }
  process.stdout.write("\n");
}

/** Remove model protocol fragments that are useful to the runtime but not to
 * the person using the assessment. Small local models sometimes echo the tool
 * envelope (`<tool_call>`, JSON arguments) before node-llama-cpp consumes it. */
export function cleanAssistantText(text: string): string {
  return text
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
    .replace(/^\s*\{\s*["']name["']\s*:\s*[\s\S]*?\}\s*$/gim, "")
    .replace(/^\s*<\/?tool_call>\s*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
