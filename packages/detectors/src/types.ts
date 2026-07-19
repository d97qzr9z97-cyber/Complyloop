import type { Finding, Severity } from "@complyloop/shared";

/** Input contract for all detectors. Engine-agnostic on purpose (PLAN.md 1.1
 * consequence 5): the CLI translates @systima/comply's ScanResult into this
 * shape; detectors never import the engine. */

export interface ScannedFile {
  /** repo-relative path */
  path: string;
  content: string;
}

/** One AI model INVOCATION site — the line where the model is actually called.
 * Never an import line: the scan engine reports imports, and anchoring windows
 * there produced false positives on large files (PLAN §0). The CLI resolves
 * real invocation lines before building a ScanContext. */
export interface AiCallSite {
  path: string;
  line: number;
  frameworkId: string;
  /** the matched source text at the call site (single line) */
  matchedText: string;
}

export interface ScanContext {
  files: ScannedFile[];
  /** real invocation sites; window-anchored detectors use these */
  callSites: AiCallSite[];
  /** files where an AI framework is used at all (import-level evidence).
   * Repo-level detectors use this so they still fire when a call pattern is
   * unrecognized. Defaults to the call sites' files when omitted. */
  aiFiles?: string[];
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
