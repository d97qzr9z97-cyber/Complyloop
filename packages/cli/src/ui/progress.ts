/** §0 UX — progress bars with phase summaries that survive even on tiny
 * repos. The previous version flashed too fast on a 4-file scan because
 * `clearOnComplete: true` wiped the bar the instant it hit 100%. Now the bar
 * remains at 100% and we emit a ✓ summary line per phase so the user always
 * sees what just happened. Suppressed entirely when not a TTY. */

import cliProgress from "cli-progress";
import { bold, color, dim, supportsColor } from "./theme.js";
import type { ScanProgress } from "../scan.js";
import type { ReportProgress } from "../report.js";

export type { ReportProgress };

export interface ReporterOptions {
  tty?: boolean;
}

function isTTY(opts: ReporterOptions): boolean {
  return (opts.tty ?? supportsColor) && !!process.stdout.isTTY;
}

interface ScanSummary {
  files: number;
  callSites: number;
  aiFiles: number;
  detectors: { id: string; fired: number }[];
  out: string;
}

/** Scan reporter: one `SingleBar` walking the phases (walk → translate →
 * detect ×8 → write). We retain the bar at 100% (no clearOnComplete) and
 * print ✓ summary lines when the scan ends. */
export function createScanReporter(opts: ReporterOptions = {}): (e: ScanProgress) => void {
  if (!isTTY(opts)) return () => {};
  const bar = new cliProgress.SingleBar(
    {
      format: `${bold("scan")} {bar} {percentage}% · {phase}${dim(" ({detectors}/{totalDetectors})")}`,
      hideCursor: true,
      clearOnComplete: false,
      forceRedraw: true,
      barCompleteChar: "█",
      barIncompleteChar: "░",
    },
    cliProgress.Presets.shades_classic,
  );
  const TOTAL_DETECTORS = 8;
  const TOTAL_STEPS = 1 + 1 + TOTAL_DETECTORS + 1;
  let step = 0;
  let started = false;
  const summary: ScanSummary = { files: 0, callSites: 0, aiFiles: 0, detectors: [], out: "" };

  return (e) => {
    if (!started) {
      bar.start(TOTAL_STEPS, 0, { phase: "starting…", detectors: 0, totalDetectors: TOTAL_DETECTORS });
      started = true;
    }
    switch (e.phase) {
      case "walk":
        step = 1;
        summary.files = e.files;
        bar.update(step, { phase: `walk ${e.files} files` });
        break;
      case "translate":
        step = 2;
        summary.callSites = e.callSites;
        summary.aiFiles = e.aiFiles;
        bar.update(step, {
          phase: `translate ${e.callSites} call sites · ${e.aiFiles} AI files`,
        });
        break;
      case "detect":
        step += 1;
        summary.detectors.push({ id: e.detector, fired: e.fired });
        bar.update(step, {
          phase: `${e.detector}: ${e.fired} fired`,
          detectors: summary.detectors.length,
        });
        break;
      case "write":
        step = TOTAL_STEPS;
        summary.out = e.out;
        bar.update(step, { phase: `writing ${e.out.split("/").pop() ?? e.out}`, detectors: summary.detectors.length });
        bar.stop();
        // Per-phase ✓ summary so the user sees what just happened, even on a
        // 50ms scan where the bar was barely visible.
        printSummary([
          `${color.green("✓")} walk ${summary.files} source files`,
          `${color.green("✓")} translate ${summary.callSites} AI call sites, ${summary.aiFiles} AI files`,
          ...summary.detectors.map((d) => `${color.green("✓")} ${d.id}: ${d.fired} fired`),
          `${color.green("✓")} wrote ${summary.out}`,
        ]);
        break;
    }
  };
}

/** Report reporter: thin one-line bar for score → render → write/pdf. Same
 *  pattern: keep final state, print ✓ summary. */
export function createReportReporter(opts: ReporterOptions = {}): (e: ReportProgress) => void {
  if (!isTTY(opts)) return () => {};
  const bar = new cliProgress.SingleBar(
    {
      format: `${bold("report")} {bar} {percentage}% · {phase}`,
      hideCursor: true,
      clearOnComplete: false,
      forceRedraw: true,
      barCompleteChar: "█",
      barIncompleteChar: "░",
    },
    cliProgress.Presets.shades_classic,
  );
  const TOTAL = 3;
  let started = false;

  return (e: ReportProgress) => {
    if (!started) {
      bar.start(TOTAL, 0, { phase: "starting…" });
      started = true;
    }
    switch (e.phase) {
      case "score":
        bar.update(1, { phase: "scoring…" });
        break;
      case "render":
        bar.update(2, { phase: `rendering HTML (${e.locale})` });
        break;
      case "write":
        bar.update(3, { phase: `writing ${e.path.split("/").pop() ?? e.path}` });
        bar.stop();
        printSummary([`${color.green("✓")} wrote ${e.path}`]);
        break;
      case "pdf":
        bar.update(3, { phase: "printing PDF…" });
        bar.stop();
        printSummary([`${color.green("✓")} wrote ${e.path}`]);
        break;
    }
  };
}

function printSummary(lines: string[]): void {
  // Move to a new line after the cli-progress bar before printing summary.
  process.stdout.write("\n");
  for (const line of lines) {
    process.stdout.write(`${line}\n`);
  }
}
