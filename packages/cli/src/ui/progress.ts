/** §0 UX — progress bars for the scan + report commands. Uses cli-progress's
 * single-line bar with a stable payload schema. Suppressed entirely when
 * not a TTY (so argv tests capture clean stdout), and behind `--plain`. */

import cliProgress from "cli-progress";
import { supportsColor, bold, dim } from "./theme.js";
import type { ScanProgress } from "../scan.js";
import type { ReportProgress } from "../report.js";

export interface ReporterOptions {
  tty?: boolean;
}

function isTTY(opts: ReporterOptions): boolean {
  return (opts.tty ?? supportsColor) && !!process.stdout.isTTY;
}

/** Scan reporter: walks the phases (walk → translate → detect → write) and
 *  renders a single multi-bar accumulator. We keep one bar with the running
 *  total of detector passes and update its label per phase. */
export function createScanReporter(opts: ReporterOptions = {}): (e: ScanProgress) => void {
  if (!isTTY(opts)) return () => {};
  const bar = new cliProgress.SingleBar(
    {
      format: `${bold("scan")} {bar} {percentage}% · {phase}${dim(" ({detectors}/{totalDetectors} detectors)")}`,
      hideCursor: true,
      clearOnComplete: true,
      forceRedraw: true,
      barCompleteChar: "█",
      barIncompleteChar: "░",
    },
    cliProgress.Presets.shades_classic,
  );
  const TOTAL_DETECTORS = 8;
  // start with the walk phase (1 step) + translate (1 step) + 8 detectors + write (1) = 11 total steps
  const TOTAL_STEPS = 1 + 1 + TOTAL_DETECTORS + 1;
  let step = 0;
  let detectorsDone = 0;
  let started = false;

  return (e) => {
    if (!started) {
      bar.start(TOTAL_STEPS, 0, { phase: "starting…", detectors: 0, totalDetectors: TOTAL_DETECTORS });
      started = true;
    }
    switch (e.phase) {
      case "walk":
        step += 1;
        bar.update(step, { phase: `walk ${e.files} files` });
        break;
      case "translate":
        step += 1;
        bar.update(step, { phase: `translate ${e.callSites} call sites · ${e.aiFiles} AI files` });
        break;
      case "detect":
        step += 1;
        detectorsDone += 1;
        bar.update(step, {
          phase: `${e.detector}: ${e.fired} fired`,
          detectors: detectorsDone,
        });
        break;
      case "write":
        step += 1;
        bar.update(step, { phase: `writing ${e.out.split("/").pop() ?? e.out}`, detectors: detectorsDone });
        bar.update(TOTAL_STEPS);
        bar.stop();
        break;
    }
  };
}

/** Report reporter: thin spinner-like single bar for score → render → write/pdf. */
export function createReportReporter(opts: ReporterOptions = {}): (e: ReportProgress) => void {
  if (!isTTY(opts)) return () => {};
  const bar = new cliProgress.SingleBar(
    {
      format: `${bold("report")} {bar} {percentage}% · {phase}`,
      hideCursor: true,
      clearOnComplete: true,
      forceRedraw: true,
      barCompleteChar: "█",
      barIncompleteChar: "░",
    },
    cliProgress.Presets.shades_classic,
  );
  const TOTAL = 3;
  let step = 0;
  let started = false;

  return (e) => {
    if (!started) {
      bar.start(TOTAL, 0, { phase: "starting…" });
      started = true;
    }
    switch (e.phase) {
      case "score":
        step = 1;
        bar.update(step, { phase: "scoring…" });
        break;
      case "render":
        step = 2;
        bar.update(step, { phase: `rendering HTML (${e.locale})` });
        break;
      case "write":
        step = 3;
        bar.update(step, { phase: `writing ${e.path.split("/").pop() ?? e.path}` });
        break;
      case "pdf":
        step = 3;
        bar.update(step, { phase: "printing PDF…" });
        break;
    }
    if ((e as ReportProgress).phase === "pdf" || (e as ReportProgress).phase === "write") bar.stop();
  };
}