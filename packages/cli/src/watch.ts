import type { FSWatcher } from "node:fs";

export interface WatchLoopDependencies {
  watch: (path: string, options: { recursive: boolean }, listener: () => void) => FSWatcher;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  runOnce: (resume: boolean) => Promise<void>;
}

export interface WatchLoopHandle {
  stop(): void;
}

/** Run an initial assist pass, then debounce repository changes into resumes. */
export async function startWatchLoop(
  scanPath: string,
  deps: WatchLoopDependencies,
): Promise<WatchLoopHandle> {
  await deps.runOnce(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watcher = deps.watch(scanPath, { recursive: true }, () => {
    if (timer !== undefined) deps.clearTimeout(timer);
    timer = deps.setTimeout(() => {
      timer = undefined;
      void deps.runOnce(true);
    }, 800);
  });

  return {
    stop() {
      watcher.close();
      if (timer !== undefined) deps.clearTimeout(timer);
    },
  };
}
