import type {
  DocumentCandidate,
  FindingsFile,
  FrameworkPack,
  PersonalDataCategory,
} from "@complyloop/shared";

/** "What applies to me, and what do you already have?" — the scope advisor.
 *
 * The tool's job before scoring anything is to tell the client which
 * frameworks are in play, which evidence they already hold, and what is left
 * for them to produce. This module answers that from the scan alone.
 *
 * ## The rule this module exists to enforce: propose, never decide
 *
 * PDPL applicability turns on one fact — does the client process personal data
 * (Art. 2)? A scanner can find strong evidence that they DO, and never prove
 * that they do NOT: personal data can arrive through a database this scan never
 * reads, a form this scan never renders, or a partner feed with no code at all.
 *
 * So `applies` defaults to TRUE for a conditional framework whether or not the
 * scan found anything, and only a human answer can turn it off. The signals
 * exist to make that confirmation informed — "we found Stripe customer records
 * and a users collection, so PDPL applies, correct?" — not to gate the
 * framework. Silently exempting a client from a statute carrying SAR 5M fines
 * on a regex miss is the worst output this product could produce. */

export type ScopeBasis =
  /** the framework binds every AI system in scope, no condition to test */
  | "unconditional"
  /** conditional, and the scan found evidence the condition is met */
  | "evidenced"
  /** conditional, the scan looked and found nothing — still assumed to apply */
  | "no_signals_found"
  /** conditional, and nothing ever looked: the findings file carries no
   * `discovered` block (it predates discovery, or was hand-written). Distinct
   * from `no_signals_found` on purpose — telling a client "we found nothing"
   * when nothing ran is the same false-clean this module exists to prevent. */
  | "not_assessed";

export interface FrameworkScope {
  id: string;
  label: string;
  applies: boolean;
  basis: ScopeBasis;
  /** one sentence a client can act on, naming the evidence when there is any */
  reason: string;
  evidence_categories: PersonalDataCategory[];
  /** true when a human should confirm before this is treated as settled */
  needs_confirmation: boolean;
}

export interface ScopeProposal {
  frameworks: FrameworkScope[];
  documents: {
    /** artifacts of the right shape already in the repo (adequacy unjudged) */
    have: DocumentCandidate[];
    /** artifact types the in-scope packs require that nothing matched */
    need: string[];
  };
  /** intake questions across in-scope packs — the work only the client can do */
  open_questions: number;
}

/** How a framework's applicability is established. */
export type AppliesWhen =
  | "always"
  | "processes_personal_data"
  | "uses_generative_ai"
  | "handles_government_data"
  | "operates_in_uae"
  | "operates_in_eu";

export interface ScopeFrameworkInput {
  id: string;
  label: string;
  pack: FrameworkPack;
  applies_when: AppliesWhen;
  /** a prior human answer, when one exists — outranks every heuristic here */
  confirmed?: boolean;
}

const CATEGORY_LABEL: Record<PersonalDataCategory, string> = {
  identifiers: "direct identifiers",
  contact_data: "contact data",
  authentication: "user accounts / authentication",
  financial_data: "financial data",
  health_data: "health data",
  special_category: "special-category data",
  user_records: "user records",
  third_party_processor: "third-party processors of personal data",
};

function describeEvidence(categories: PersonalDataCategory[]): string {
  const named = categories.map((c) => CATEGORY_LABEL[c]);
  if (named.length === 1) return named[0]!;
  if (named.length === 2) return `${named[0]} and ${named[1]}`;
  return `${named.slice(0, -1).join(", ")}, and ${named.at(-1)}`;
}

/** Generative-AI systems in the scan. `kind` is the strongest signal (the
 * engine classifies LLM/agent SDKs), but a detected framework name is also
 * accepted so a mis-kinded system does not silently drop GenAI scope. This is
 * evidence FOR applying the guidelines, never evidence against: the caller
 * still proposes the framework when this returns nothing. */
const GENAI_FRAMEWORK_HINT =
  /openai|anthropic|gemini|google-ai|langchain|llamaindex|llama|mistral|cohere|bedrock|vertex|azure-openai|huggingface|transformers|ollama|vllm|genai/i;

/** Signals that the repository serves the UAE rather than (only) Saudi Arabia.
 * Deliberately narrow: a false positive would push a Saudi product into a
 * foreign licensing framework, so the pack stays unproposed without one. */
const UAE_HINT =
  /(^|[^a-z])(uae|dubai|abu[ -]?dhabi|sharjah|emirates|me-central-1|centralbank\.ae)([^a-z]|$)/i;

function uaeSignals(findings: FindingsFile): string[] {
  const candidates = [
    findings.scan.repo_label,
    ...findings.systems.flatMap((s) => [s.label, ...s.entry_points]),
    ...(findings.discovered?.endpoints ?? []).map((e) => e.path),
  ];
  return [...new Set(candidates.filter((c) => UAE_HINT.test(c)))];
}

/** Signals that the product is placed on the EU market. Kept narrow on
 * purpose: a false positive would push a GCC-only product into a foreign
 * regulatory regime, so the pack needs evidence before it is proposed. */
const EU_HINT =
  /(^|[^a-z])(eu|europe|european union|gdpr|eu-west|eu-central|europe-west|ireland|frankfurt|amsterdam|paris|madrid|milan|warsaw)([^a-z]|$)/i;

function euSignals(findings: FindingsFile): string[] {
  const candidates = [
    findings.scan.repo_label,
    ...findings.systems.flatMap((s) => [s.label, ...s.entry_points]),
    ...(findings.discovered?.endpoints ?? []).map((e) => e.path),
  ];
  return [...new Set(candidates.filter((c) => EU_HINT.test(c)))];
}

function generativeSystems(findings: FindingsFile): string[] {
  const labels: string[] = [];
  for (const s of findings.systems) {
    if (s.kind === "llm_api" || s.kind === "agent") labels.push(s.label);
    else if (s.frameworks_detected.some((f) => GENAI_FRAMEWORK_HINT.test(f))) labels.push(s.label);
  }
  return [...new Set(labels)];
}

export function proposeScope(
  findings: FindingsFile,
  frameworks: ScopeFrameworkInput[],
): ScopeProposal {
  const signals = findings.discovered?.personal_data ?? [];
  const categories = [...new Set(signals.map((s) => s.category))].sort();

  const scoped: FrameworkScope[] = frameworks.map((f) => {
    if (f.applies_when === "always") {
      return {
        id: f.id,
        label: f.label,
        applies: f.confirmed ?? true,
        basis: "unconditional" as const,
        reason: "Applies to any AI system built or used in the Kingdom.",
        evidence_categories: [],
        needs_confirmation: false,
      };
    }
    if (f.applies_when === "uses_generative_ai") {
      const systems = generativeSystems(findings);
      const basis: ScopeBasis = systems.length > 0 ? "evidenced" : "no_signals_found";
      const shown = systems.slice(0, 3).join(", ");
      const reason =
        systems.length > 0
          ? `The scan detected generative-AI system(s): ${shown}${systems.length > 3 ? ", …" : ""}, so the GenAI guidelines are proposed.`
          : "The scan found no generative-AI system, but a scan cannot prove its absence — proposed until you confirm otherwise.";
      return {
        id: f.id,
        label: f.label,
        applies: f.confirmed ?? true,
        basis,
        reason,
        evidence_categories: [],
        needs_confirmation: f.confirmed === undefined,
      };
    }
    if (f.applies_when === "operates_in_eu") {
      const signals = euSignals(findings);
      const shown = signals.slice(0, 3).join(", ");
      return {
        id: f.id,
        label: f.label,
        applies: f.confirmed ?? signals.length > 0,
        basis: signals.length > 0 ? ("evidenced" as const) : ("no_signals_found" as const),
        reason:
          signals.length > 0
            ? `The scan found EU signal(s): ${shown}${signals.length > 3 ? ", …" : ""}, so the EU AI Act is proposed.`
            : "This scan shows no EU signal, so the EU AI Act is not proposed. Select it explicitly with `complyloop score --pack eu-ai-act` if you place the system on the EU market.",
        evidence_categories: [],
        needs_confirmation: false,
      };
    }
    if (f.applies_when === "operates_in_uae") {
      const signals = uaeSignals(findings);
      const shown = signals.slice(0, 3).join(", ");
      return {
        id: f.id,
        label: f.label,
        applies: f.confirmed ?? signals.length > 0,
        basis: signals.length > 0 ? ("evidenced" as const) : ("no_signals_found" as const),
        reason:
          signals.length > 0
            ? `The scan found UAE signal(s): ${shown}${signals.length > 3 ? ", …" : ""}, so the CBUAE AI guidelines are proposed.`
            : "This scan shows no UAE signal, so the CBUAE pack is not proposed. Select it explicitly with `complyloop score --pack cbuae-ai` if you serve UAE customers.",
        evidence_categories: [],
        needs_confirmation: false,
      };
    }
    if (f.applies_when === "handles_government_data") {
      // No scanner can tell government data from any other data: the fact lives
      // in a contract, not a file. Proposed fail-closed and confirmed by a
      // human, exactly like the GenAI branch above.
      return {
        id: f.id,
        label: f.label,
        applies: f.confirmed ?? true,
        basis: "no_signals_found" as const,
        reason:
          "The NDMO standards bind public entities and business partners handling government data. The scan cannot see a data-sharing agreement, so this is proposed until you confirm whether you hold government data.",
        evidence_categories: [],
        needs_confirmation: f.confirmed === undefined,
      };
    }
    // Fail closed: `applies` stays true in every branch below. Absence of
    // signals is not evidence of absence, and only `f.confirmed === false`
    // — a human answer — can take a framework out of scope.
    const basis: ScopeBasis =
      findings.discovered === undefined
        ? "not_assessed"
        : categories.length > 0
          ? "evidenced"
          : "no_signals_found";
    const reason = {
      not_assessed:
        "This scan predates personal-data discovery, so nothing has checked yet — assumed to apply. Re-scan to see the evidence.",
      no_signals_found:
        "The scan found no personal-data signals, but a scan cannot prove their absence — assumed to apply until you confirm otherwise.",
      evidenced: `The scan found ${describeEvidence(categories)} in this codebase, so personal data is processed.`,
      unconditional: "",
    }[basis];
    return {
      id: f.id,
      label: f.label,
      applies: f.confirmed ?? true,
      basis,
      reason,
      evidence_categories: categories,
      needs_confirmation: f.confirmed === undefined,
    };
  });

  const inScope = scoped.filter((s) => s.applies);
  const inScopePacks = frameworks
    .filter((f) => inScope.some((s) => s.id === f.id))
    .map((f) => f.pack);

  const required = new Set<string>();
  let openQuestions = 0;
  for (const pack of inScopePacks) {
    for (const c of pack.controls) {
      for (const a of c.satisfied_by.artifact_types) required.add(a);
      openQuestions += c.satisfied_by.intake_questions.length;
    }
  }

  const have = (findings.discovered?.documents ?? []).filter((d) => required.has(d.artifact_type));
  const haveTypes = new Set(have.map((d) => d.artifact_type));
  const need = [...required].filter((a) => !haveTypes.has(a)).sort();

  return {
    frameworks: scoped,
    documents: { have, need },
    open_questions: openQuestions,
  };
}

const ARTIFACT_LABEL: Record<string, string> = {
  "ai-governance-policy": "AI governance policy",
  "ai-system-inventory": "AI system inventory",
  "impact-assessment": "Impact assessment",
  "human-oversight-procedure": "Human oversight procedure",
  "testing-record": "Testing record",
  "incident-register": "Incident register",
  "vendor-register": "Vendor / processor register",
  "data-protection-record": "Data-protection record",
  "disclosure-notice": "AI disclosure notice",
  "training-record": "Training record",
};

export function artifactLabel(type: string): string {
  return ARTIFACT_LABEL[type] ?? type;
}

/** Plain-text scope summary for the terminal.
 *
 * Deliberately unstyled: per CLAUDE.md the CLI's visual surfaces
 * (`src/ui/*` — gauge, zone bar, scorecard) are reserved for Fable, so this
 * lives outside `ui/` and sticks to structure. Restyling it is that agent's
 * call, not this module's. */
export function renderScope(proposal: ScopeProposal): string {
  const lines: string[] = ["What applies to you"];

  for (const f of proposal.frameworks) {
    const mark = f.applies ? "•" : "·";
    const suffix = f.needs_confirmation ? "  (confirm below)" : "";
    lines.push(`  ${mark} ${f.label}${suffix}`);
    lines.push(`      ${f.reason}`);
  }

  lines.push("");
  lines.push("Evidence you already have");
  if (proposal.documents.have.length === 0) {
    lines.push("  none found in this repo");
  } else {
    for (const d of proposal.documents.have) {
      lines.push(`  ✓ ${artifactLabel(d.artifact_type)} — ${d.path}`);
    }
    lines.push("    (found by name; whether each is adequate is judged later)");
  }

  lines.push("");
  lines.push(`Evidence still needed — ${proposal.documents.need.length} document(s)`);
  for (const a of proposal.documents.need) lines.push(`  ✗ ${artifactLabel(a)}`);
  lines.push("");
  lines.push(
    `Questions only you can answer: ${proposal.open_questions} across the frameworks above`,
  );

  return lines.join("\n");
}
