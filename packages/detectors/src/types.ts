import type { Finding, Severity } from "@complyloop/shared";

/** Input contract for all detectors. Engine-agnostic on purpose (PLAN.md 1.1
 * consequence 5): the CLI translates @systima/comply's ScanResult into this
 * shape; detectors never import the engine. */

export interface ScannedFile {
  /** repo-relative path */
  path: string;
  content: string;
}

/** One AI model invocation site, as reported by the scan engine. */
export interface AiCallSite {
  path: string;
  line: number;
  frameworkId: string;
  /** the matched source text at the call site (single line) */
  matchedText: string;
}

export interface ScanContext {
  files: ScannedFile[];
  callSites: AiCallSite[];
}

/** A detector emits raw findings; ids and file-format assembly happen in the CLI. */
export interface RawFinding {
  detector: string;
  severity: Severity;
  locations: { path: string; line?: number }[];
  count: number;
  context?: string;
  data?: Record<string, unknown>;
}

export interface Detector {
  id: string;
  run(ctx: ScanContext): RawFinding[];
}

export type { Finding };
