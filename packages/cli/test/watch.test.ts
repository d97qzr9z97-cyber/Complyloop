import { describe, expect, test, vi } from "vitest";
import type { FSWatcher } from "node:fs";
import { startWatchLoop } from "../src/watch.js";

describe("startWatchLoop", () => {
  test("runs once, debounces changes, and closes cleanly", async () => {
    vi.useFakeTimers();
    const runs: boolean[] = [];
    let onChange: (() => void) | undefined;
    const close = vi.fn();
    const handle = await startWatchLoop("/repo", {
      watch: (_path, _options, listener) => {
        onChange = listener;
        return { close } as unknown as FSWatcher;
      },
      setTimeout,
      clearTimeout,
      runOnce: async (resume) => {
        runs.push(resume);
      },
    });

    expect(runs).toEqual([false]);
    onChange!();
    onChange!();
    onChange!();
    await vi.advanceTimersByTimeAsync(799);
    expect(runs).toEqual([false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toEqual([false, true]);

    handle.stop();
    expect(close).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
