import { z } from "zod";

/** PLAN.md §4.1 — findings file: CLI output → platform input. Source code never
 * appears here beyond the optional ≤120-char context line (strippable with
 * --no-context). This file is the trust boundary. */

export const FINDINGS_FORMAT_VERSION = "1.0";
export const MAX_CONTEXT_CHARS = 120;

export const SystemKind = z.enum(["ml_model", "llm_api", "agent", "other"]);
export type SystemKind = z.infer<typeof SystemKind>;

export const Severity = z.enum(["high", "medium", "low", "info"]);
export type Severity = z.infer<typeof Severity>;

export const ScanMeta = z.object({
  tool_version: z.string().min(1),
  started_at: z.string().datetime(),
  repo_label: z.string().min(1),
  commit: z.string().min(1).optional(),
  file_count: z.number().int().nonnegative(),
  context_included: z.boolean(),
});
export type ScanMeta = z.infer<typeof ScanMeta>;

export const DetectedSystem = z.object({
  id: z.string().regex(/^sys-[a-z0-9-]+$/),
  label: z.string().min(1),
  kind: SystemKind,
  frameworks_detected: z.array(z.string().min(1)),
  entry_points: z.array(z.string().min(1)),
});
export type DetectedSystem = z.infer<typeof DetectedSystem>;

export const FindingLocation = z.object({
  path: z.string().min(1),
  line: z.number().int().positive().optional(),
});
export type FindingLocation = z.infer<typeof FindingLocation>;

export const Finding = z.object({
  id: z.string().regex(/^f-[a-z0-9-]+$/),
  detector: z.string().regex(/^[a-z0-9-]+$/),
  system: z.string().regex(/^sys-[a-z0-9-]+$/).optional(),
  severity: Severity,
  locations: z.array(FindingLocation).min(1),
  count: z.number().int().positive(),
  context: z.string().max(MAX_CONTEXT_CHARS).optional(),
  data: z.record(z.unknown()).default({}),
});
export type Finding = z.infer<typeof Finding>;

export const FindingsFile = z
  .object({
    complyloop_findings: z.literal(FINDINGS_FORMAT_VERSION),
    scan: ScanMeta,
    systems: z.array(DetectedSystem),
    findings: z.array(Finding),
  })
  .superRefine((file, ctx) => {
    const systemIds = new Set(file.systems.map((s) => s.id));
    file.findings.forEach((f, i) => {
      if (f.system !== undefined && !systemIds.has(f.system)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["findings", i, "system"],
          message: `finding references unknown system "${f.system}"`,
        });
      }
      if (!file.scan.context_included && f.context !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["findings", i, "context"],
          message: "context present but scan.context_included is false",
        });
      }
    });
  });
export type FindingsFile = z.infer<typeof FindingsFile>;
