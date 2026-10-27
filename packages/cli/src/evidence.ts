import type { FindingsFile, FrameworkPack, RiskTier, SystemKind } from "@complyloop/shared";
import type { ClientProfile, EvidenceInput } from "@complyloop/scoring";

/** Findings file → the evidence map score() consumes (§0 wiring). */

export function detectorFindings(
  findings: FindingsFile,
  pack: FrameworkPack,
): Record<string, boolean> {
  const fired = new Set(findings.findings.map((f) => f.detector));
  const executed = new Set(findings.scan.detectors_run);
  const out: Record<string, boolean> = {};
  // Only a detector recorded in scan metadata can establish a clean result.
  // Older files and incomplete scans remain unassessed instead of becoming a
  // false pass through silence.
  for (const c of pack.controls)
    for (const d of c.satisfied_by.detectors)
      if (executed.has(d)) out[d] = fired.has(d);
  for (const d of fired) out[d] = true;
  return out;
}

/** Client profile for applicability filtering. Risk tier defaults to `high`
 * (fail closed — an understated tier hides applicable controls); the founder
 * overrides with --risk-tier once the intake classifies the systems. */
export function profileFromFindings(findings: FindingsFile, riskTier?: RiskTier): ClientProfile {
  const kinds = [...new Set(findings.systems.map((s) => s.kind))];
  return {
    risk_tier: riskTier ?? "high",
    system_kinds: kinds.length > 0 ? kinds : (["other"] as SystemKind[]),
  };
}
