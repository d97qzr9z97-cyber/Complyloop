/** A tiny TTY spinner shown while the model is "thinking" (inference or a tool
 *  call). Returns `null` when not attached to a TTY, so non-interactive runs and
 *  tests stay silent and line-oriented. */

export interface Spinner {
  setText(text: string): void;
  stop(): void;
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function startSpinner(initial = "thinking"): Spinner | null {
  if (!process.stdout.isTTY) return null;
  let frame = 0;
  let text = initial;
  const timer = setInterval(() => {
    process.stdout.write(`\r${FRAMES[frame = (frame + 1) % FRAMES.length]} ${text}`);
  }, 90);
  return {
    setText(t: string) {
      text = t;
    },
    stop() {
      clearInterval(timer);
      // Clear the spinner line so the next printed line starts clean.
      process.stdout.write("\r\u001b[K");
    },
  };
}
