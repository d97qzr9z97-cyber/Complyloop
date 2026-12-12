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
  /** Detector IDs that actually executed during this scan. Absence means an
   * older findings file whose detector coverage is unknown, so scoring fails
   * closed rather than treating silence as a clean pass. */
  detectors_run: z.array(z.string().regex(/^[a-z0-9-]+$/)).default([]),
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
  data: z.record(z.string(), z.unknown()).default({}),
});
export type Finding = z.infer<typeof Finding>;

/** §4.1 `discovered` — SCOPE evidence, deliberately separate from `findings`.
 *
 * A finding is a gap that costs points. These are neither: they are inputs to
 * the question "what even applies to you, and what do you already have?", which
 * a human answers. Nothing here reaches `score()` — it reaches a prompt. Keeping
 * them out of `findings[]` is what stops a filename from ever being mistaken
 * for a satisfied control. */

export const PersonalDataCategory = z.enum([
  "identifiers",
  "contact_data",
  "authentication",
  "financial_data",
  "health_data",
  "special_category",
  "user_records",
  "third_party_processor",
]);
export type PersonalDataCategory = z.infer<typeof PersonalDataCategory>;

export const PersonalDataSignal = z.object({
  category: PersonalDataCategory,
  path: z.string().min(1),
  line: z.number().int().positive(),
  match: z.string().min(1),
  context: z.string().max(MAX_CONTEXT_CHARS).optional(),
});
export type PersonalDataSignal = z.infer<typeof PersonalDataSignal>;

export const DocumentCandidate = z.object({
  path: z.string().min(1),
  /** kept as a plain string rather than importing ArtifactType, so
   * `packages/shared`'s findings contract has no dependency direction problem */
  artifact_type: z.string().min(1),
  confidence: z.enum(["high", "medium"]),
  matched_on: z.enum(["filename", "heading"]),
  match: z.string().min(1),
});
export type DocumentCandidate = z.infer<typeof DocumentCandidate>;

/** An application endpoint discovered from source. SCOPE evidence only: it
 *  never reaches score(). `ai_related` and `personal_data_related` are set only
 *  from other evidence in the same file, never from the route's name. The
 *  auth/rate-limit flags are nearby-text hints that say "review this", not
 *  "this endpoint is unprotected". */
export const EndpointFramework = z.enum([
  "express",
  "nextjs-app",
  "nextjs-pages",
  "fastapi",
  "flask",
  "django",
  "spring",
  "aspnet",
  "go",
  "rust",
  "rails",
  "laravel",
  "swift",
]);
export type EndpointFramework = z.infer<typeof EndpointFramework>;

export const DiscoveredEndpoint = z.object({
  method: z.string().regex(/^[A-Z]+$/),
  route: z.string().min(1),
  framework: EndpointFramework,
  path: z.string().min(1),
  line: z.number().int().positive(),
  ai_related: z.boolean().default(false),
  personal_data_related: z.boolean().default(false),
  auth_signal: z.boolean().default(false),
  rate_limit_signal: z.boolean().default(false),
});
export type DiscoveredEndpoint = z.infer<typeof DiscoveredEndpoint>;

export const Discovered = z.object({
  /** Evidence that personal data is processed. An EMPTY array is not evidence
   * of absence — PDPL applicability defaults to "applies" regardless (PDPL
   * Art. 2; see discover-personal-data.ts for the cost asymmetry). */
  personal_data: z.array(PersonalDataSignal).default([]),
  /** Documents of the right SHAPE. Says nothing about whether they are
   * adequate — that judgement is Phase 2 docanalysis (§6 2.1). */
  documents: z.array(DocumentCandidate).default([]),
  /** Application endpoints (API routes/handlers). Scope evidence for the
   * rotation plan: which surfaces are public, which touch AI or personal data.
   * Optional so findings files written before endpoint discovery still parse. */
  endpoints: z.array(DiscoveredEndpoint).default([]).optional(),
});
export type Discovered = z.infer<typeof Discovered>;

export const FindingsFile = z
  .object({
    complyloop_findings: z.literal(FINDINGS_FORMAT_VERSION),
    scan: ScanMeta,
    systems: z.array(DetectedSystem),
    findings: z.array(Finding),
    /** Optional so every findings file written before this existed still parses. */
    discovered: Discovered.optional(),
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
    // --no-context strips EVERY source excerpt, not just the ones in findings.
    // A personal-data signal quotes a source line too, so it is bound by the
    // same trust boundary (§1.3).
    file.discovered?.personal_data.forEach((s, i) => {
      if (!file.scan.context_included && s.context !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["discovered", "personal_data", i, "context"],
          message: "context present but scan.context_included is false",
        });
      }
    });
  });
export type FindingsFile = z.infer<typeof FindingsFile>;
