import type { FindingsFile, Finding, PersonalDataSignal } from "@complyloop/shared";

/** Plain-text summary of what a `.complyloop/findings.json` file contains and
 * what it does not, printed after a scan and before any step where the file
 * might be shared.
 *
 * Deliberately unstyled — like `scope.ts`, this lives outside `src/ui/` and
 * sticks to structure so it does not become a visual-surface change. */

export interface FindingsSummaryCounts {
  repo_label: string;
  file_count: number;
  systems: number;
  findings: number;
  findings_by_severity: Record<string, number>;
  personal_data_signals: number;
  document_candidates: number;
  endpoints: number;
  ai_endpoints: number;
  personal_data_endpoints: number;
  context_lines: number;
  context_included: boolean;
}

export function summarizeFindings(file: FindingsFile): FindingsSummaryCounts {
  const findings_by_severity = file.findings.reduce<Record<string, number>>(
    (acc, f) => ({ ...acc, [f.severity]: (acc[f.severity] ?? 0) + 1 }),
    {},
  );

  const findingContexts = file.findings.filter((f) => f.context !== undefined).length;
  const personalDataContexts = (file.discovered?.personal_data ?? []).filter(
    (s) => s.context !== undefined,
  ).length;
  const endpoints = file.discovered?.endpoints ?? [];

  return {
    repo_label: file.scan.repo_label,
    file_count: file.scan.file_count,
    systems: file.systems.length,
    findings: file.findings.length,
    findings_by_severity,
    personal_data_signals: file.discovered?.personal_data.length ?? 0,
    document_candidates: file.discovered?.documents.length ?? 0,
    endpoints: endpoints.length,
    ai_endpoints: endpoints.filter((e) => e.ai_related).length,
    personal_data_endpoints: endpoints.filter((e) => e.personal_data_related).length,
    context_lines: file.scan.context_included ? findingContexts + personalDataContexts : 0,
    context_included: file.scan.context_included,
  };
}

function severityPhrase(counts: FindingsSummaryCounts): string {
  const order = ["high", "medium", "low", "info"] as const;
  const parts = order
    .map((s) => ({ s, n: counts.findings_by_severity[s] ?? 0 }))
    .filter((p) => p.n > 0)
    .map((p) => `${p.n} ${p.s}`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

function contextPhrase(counts: FindingsSummaryCounts): string {
  if (!counts.context_included) {
    return "No source context is included (--no-context).";
  }
  return `Source context: ${counts.context_lines} line(s), each ≤120 characters.`;
}

/** Render a multi-line summary suitable for terminal output. */
export function renderFindingsSummary(counts: FindingsSummaryCounts): string {
  const lines: string[] = [
    "What we found",
    `  Project reviewed: ${counts.repo_label} — ${counts.file_count} file(s), ${counts.systems} AI-enabled area(s)`,
    `  ${counts.findings} potential issue(s) linked to assessment requirements${severityPhrase(counts)}`,
    `  ${counts.personal_data_signals} possible personal-information signal(s)`,
    `  ${counts.document_candidates} possible governance document(s) found`,
    `  ${counts.endpoints} application endpoint(s) discovered (${counts.ai_endpoints} AI-related, ${counts.personal_data_endpoints} personal-data-related)`,
    `  ${contextPhrase(counts)}`,
    "",
    "What stays private",
    "  Source code beyond the optional context lines above.",
    "  Full files, credentials, or business logic.",
    "  Any upload, telemetry, or analytics payload.",
  ];
  return lines.join("\n");
}

/** Convenience: derive and render in one call. */
export function findingsSummary(file: FindingsFile): string {
  return renderFindingsSummary(summarizeFindings(file));
}

/** Stable labels used by tests and callers that need counts without parsing
 *  the rendered text. */
export {
  type Finding,
  type PersonalDataSignal,
};
