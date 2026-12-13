import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { FindingsFile, type FindingsFile as FindingsFileT } from "@complyloop/shared";

/** `complyloop certify` — the path from "an AI product" to "allowed to operate
 * in Saudi Arabia", and an honest line between what this tool produces and
 * what only an external body can issue.
 *
 * The question this answers is not "am I certified?" (a scanner cannot answer
 * that) but "what is the whole stack, which parts are mine to fix, which are
 * external, and how long do they usually take?". It is deliberately data, not
 * prose buried in a help page: every step names its authority, its trigger, the
 * evidence it expects, the ComplyLoop coverage, and a realistic duration.
 *
 * Determinism: no clock, no network. `runCertify` is pure over the optional
 * findings file and the static roadmap below, so tests can pin the output. */

export type RequirementLevel = "mandatory" | "conditional" | "recommended" | "optional";
export type CertifyCoverage = "covered" | "partial" | "not_covered";

export interface CertifyStep {
  id: string;
  title: string;
  authority: string;
  requirement: RequirementLevel;
  applies_when: string;
  why: string;
  evidence_needed: readonly string[];
  complyloop: CertifyCoverage;
  complyloop_detail: string;
  /** realistic elapsed-time range in weeks, not person-effort */
  typical_weeks: readonly [number, number];
  official_url: string;
}

export interface CertifyGap {
  id: string;
  title: string;
  authority: string;
  why_it_matters: string;
  status: "source-not-archived" | "external-process" | "outside-scope";
  how_to_close: string;
  official_url: string;
}

export interface CertifyFacts {
  scanned: boolean;
  ai_systems: number;
  generative_systems: number;
  personal_data_signals: number;
  endpoints: number;
  documents_found: number;
}

export interface CertifyReport {
  disclaimer: string;
  facts: CertifyFacts;
  steps: CertifyStep[];
  gaps: CertifyGap[];
  coverage: { covered: number; partial: number; not_covered: number; total: number };
  timeline: {
    smb_saas_weeks: [number, number];
    regulated_weeks: [number, number];
    note: string;
  };
  next_commands: string[];
}

export const CERTIFY_DISCLAIMER =
  "No single Saudi AI licence or AI certificate exists. Operating legally is a stack: " +
  "company and sector registration, PDPL, the SDAIA AI Ethics Principles (plus the GenAI " +
  "guidelines if you use generative AI), data residency, cybersecurity, and — for high-risk " +
  "or government-facing systems — conformity assessment and independent assurance. " +
  "ComplyLoop prepares the evidence; it cannot register, audit, certify or give legal advice.";

/** Ordered by the sequence a real applicant hits them. Durations are elapsed
 * weeks for a small team with evidence to gather, not billable effort. */
export const CERTIFY_STEPS: readonly CertifyStep[] = [
  {
    id: "company-registration",
    title: "Company and sector market access",
    authority: "Ministry of Commerce / ZATCA / sector regulator",
    requirement: "mandatory",
    applies_when: "Any entity contracting or operating in the Kingdom.",
    why: "A Commercial Registration (CR) and tax registration are the baseline for doing business; a regulated activity (fintech, insurance, telecom, health) also needs its sector licence before you can serve customers.",
    evidence_needed: ["Commercial Registration (CR)", "ZATCA tax registration", "Sector licence, where the activity requires one"],
    complyloop: "not_covered",
    complyloop_detail: "Corporate registration is outside the tool. It is listed first because every later submission depends on it.",
    typical_weeks: [2, 8],
    official_url: "https://mc.gov.sa/en",
  },
  {
    id: "ai-system-classification",
    title: "AI system inventory and risk classification",
    authority: "SDAIA",
    requirement: "mandatory",
    applies_when: "Any AI system designed, developed, deployed or used in the Kingdom.",
    why: "The SDAIA principles scale by risk tier. A high-risk system needs pre- and post-conformity assessment; an unacceptable-risk use is out of bounds. You cannot scope the rest without naming the system and its tier.",
    evidence_needed: ["AI system inventory", "Use-case description", "Risk-tier determination", "Impact assessment for high-risk systems"],
    complyloop: "partial",
    complyloop_detail: "The scan inventories AI systems, entry points and endpoints, and finds personal-data flows. The risk-tier judgement and the high-risk call remain human decisions.",
    typical_weeks: [1, 3],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf",
  },
  {
    id: "sdaia-ethics",
    title: "SDAIA AI Ethics Principles — Annexure C checklist",
    authority: "SDAIA",
    requirement: "mandatory",
    applies_when: "AI stakeholders designing, developing, deploying, implementing, using or affected by AI systems in KSA.",
    why: "The 2025 principles carry a 75-question checklist across four lifecycle phases and seven principles. Registration and compliance measurement are optional, but the checklist is the evidence SDAIA and government buyers ask for.",
    evidence_needed: ["Completed Annexure C checklist", "AI governance policy with a named owner", "Impact assessment", "Human-oversight procedure", "Testing and monitoring records"],
    complyloop: "partial",
    complyloop_detail: "All 75 questions ship as cited controls (methodology draft). `complyloop score`, `plan` and `report` turn them into a scored gap plan and an evidence pack. Independent review and optional SDAIA registration stay external.",
    typical_weeks: [4, 10],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf",
  },
  {
    id: "sdaia-genai",
    title: "SDAIA Generative AI Guidelines — Appendix 2 checklist",
    authority: "SDAIA",
    requirement: "conditional",
    applies_when: "You use, build or procure a generative-AI tool or model.",
    why: "The GenAI guidelines add tool-specific controls: legal and ethical adherence, data-classification and procurement terms, training, authorized access and usage records, and output/IP verification. The government edition is binding on government entities; the controls are a sound baseline for private entities too.",
    evidence_needed: ["GenAI acceptable-use policy", "Data-classification and processing record", "Vendor/contract clauses", "Training records", "Usage register", "Output-verification procedure"],
    complyloop: "partial",
    complyloop_detail: "The 12-item Appendix 2 checklist ships as cited controls (methodology draft). Score it with `complyloop score --pack <sdaia-genai>`; `scope` proposes it when the scan sees an LLM or agent system.",
    typical_weeks: [2, 6],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Files/GenAIGuidelinesForGovernmentENCompressed.pdf",
  },
  {
    id: "pdpl",
    title: "Personal Data Protection Law (PDPL)",
    authority: "SDAIA (PDPL enforcement)",
    requirement: "conditional",
    applies_when: "You process personal data in the Kingdom, or personal data of residents from anywhere.",
    why: "PDPL is a statute, not a guideline: lawful basis, privacy notice, data-subject rights, retention, records of processing, breach notification and cross-border transfer safeguards. Fines can reach SAR 5M, and transfer and breach controls are hard gates.",
    evidence_needed: ["Lawful-basis and consent records", "Privacy notice", "Records of processing (RoPA)", "Data-subject-request procedure", "Breach-notification procedure", "Cross-border transfer assessment", "DPO appointment where required"],
    complyloop: "partial",
    complyloop_detail: "26 Article-cited controls ship (methodology draft) with gates on consent and cross-border transfer. The tool finds personal-data flows and scores the evidence; the DPO, RoPA and legal determinations are external.",
    typical_weeks: [4, 12],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/Personal%20Data%20English%20V2-23April2023-%20Reviewed-.pdf",
  },
  {
    id: "ndmo-data-governance",
    title: "NDMO data classification and personal-data standards",
    authority: "National Data Management Office (NDMO)",
    requirement: "conditional",
    applies_when: "Public entities and business partners handling government data, including vendors and cloud providers.",
    why: "The NDMO Standards bind public entities and anyone handling government data on their behalf. The Data Classification domain fixes how data is inventoried, assessed and labelled (Top Secret / Secret / Confidential / Public), and the Personal Data Protection domain fixes the privacy assessment, training, breach process, notice, rights and 24-month register.",
    evidence_needed: ["Data Classification Plan and ranked inventory", "Impact assessment and classification register", "Classification-to-control matrix", "Privacy assessment and plan", "Privacy training records", "Breach management process", "Privacy notice and consent records", "24-month compliance register"],
    complyloop: "partial",
    complyloop_detail: "The Data Classification (DC) and Personal Data Protection (PDP) domains ship as 20 specification-cited controls (methodology draft). The remaining NDMO domains are data-programme work and are not scored. `scope` proposes the pack when you confirm you hold government data.",
    typical_weeks: [3, 9],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/DataManagementPersonalDataProtectionStandards.pdf",
  },
  {
    id: "data-residency",
    title: "Data residency, classification and cross-border transfer",
    authority: "NDMO / SDAIA",
    requirement: "conditional",
    applies_when: "Government data, sensitive data, or any transfer or hosting outside the Kingdom.",
    why: "NDMO classification and hosting rules apply to government entities and their vendors, and PDPL Article 29 conditions transfers abroad. AI systems inherit both, often through a cloud region chosen in a config file.",
    evidence_needed: ["Data map and classification", "Hosting/region evidence", "Transfer risk assessment", "Contractual safeguards"],
    complyloop: "partial",
    complyloop_detail: "A residency detector flags foreign cloud regions, the PDPL pack covers Article 29, and the NDMO pack ships the Data Classification and Personal Data Protection domains (20 specifications). The other NDMO domains are not scored.",
    typical_weeks: [2, 6],
    official_url: "https://ndmo.gov.sa/en",
  },
  {
    id: "cybersecurity",
    title: "Cybersecurity controls",
    authority: "National Cybersecurity Authority (NCA)",
    requirement: "conditional",
    applies_when: "Government entities and critical infrastructure, and often required contractually of their vendors.",
    why: "NCA essential/cloud cybersecurity controls cover access, logging, incident response, supplier security and cloud hosting. Sector regulators add their own cyber requirements.",
    evidence_needed: ["Security policy", "Access-control and logging evidence", "Incident-response plan", "Supplier/cloud security assessment", "Penetration test or assessment report"],
    complyloop: "not_covered",
    complyloop_detail: "The scan flags a few code-level signals (unlogged calls, missing kill switch), but NCA control families are outside the shipped packs.",
    typical_weeks: [4, 12],
    official_url: "https://nca.gov.sa/en",
  },
  {
    id: "sector-regulator",
    title: "Sector-regulator overlay",
    authority: "SAMA / CMA / CITC / MOH / NHIC (as applicable)",
    requirement: "conditional",
    applies_when: "You operate in a regulated sector or sell to entities that do.",
    why: "Sector rules sit on top of the national stack. A fintech answers to SAMA, a securities firm to CMA, telecom to CITC, health providers to MOH/NHIC. Their AI, outsourcing, cloud and model-risk expectations can be stricter than the national baseline.",
    evidence_needed: ["Sector licence", "Sector AI/cloud/outsourcing notifications or approvals", "Model-risk and outsourcing evidence required by the regulator"],
    complyloop: "not_covered",
    complyloop_detail: "No sector pack ships. Rulebooks change often and each regulator publishes separately; obtain the current rulebook for your licence class.",
    typical_weeks: [2, 16],
    official_url: "https://www.sama.gov.sa/en-US/Pages/default.aspx",
  },
  {
    id: "independent-assurance",
    title: "Independent assurance, registration and badges",
    authority: "Independent assessor / SDAIA / ISO",
    requirement: "recommended",
    applies_when: "High-risk systems, government procurement, or a buyer that requires third-party assurance.",
    why: "No tool can certify itself. SDAIA measures compliance and awards motivational badges through its optional registration; high-risk systems need pre/post conformity assessment; a procurement may require an independent audit. ISO/IEC 42001 is a useful AI management-system certificate but is not a substitute for Saudi legal or sector approval.",
    evidence_needed: ["Evidence pack from the steps above", "Independent assessor report", "SDAIA registration/compliance submission, where used", "ISO/IEC 42001 certificate, if pursued"],
    complyloop: "not_covered",
    complyloop_detail: "The tool produces the evidence pack another party reviews (`complyloop report`). It does not audit, register or issue badges.",
    typical_weeks: [4, 12],
    official_url: "https://dgp.sdaia.gov.sa",
  },
  {
    id: "adoption-maturity",
    title: "AI Adoption Framework maturity (optional)",
    authority: "SDAIA",
    requirement: "optional",
    applies_when: "Government/enterprise buyers, or an internal AI maturity programme.",
    why: "SDAIA's Adoption Framework organises strategy, governance, data, infrastructure, human capacity, applications and impact into a maturity model. It is not a control checklist, but government and enterprise buyers increasingly use it to compare suppliers.",
    evidence_needed: ["Maturity self-assessment across the seven areas", "Improvement roadmap with owners and dates", "Outcome metrics (efficiency, productivity, service quality)"],
    complyloop: "not_covered",
    complyloop_detail: "The source is archived, but it is a maturity framework rather than a checklist, so it is not scored as a pack. Use the compliance evidence as the spine and the framework for the maturity narrative.",
    typical_weeks: [2, 8],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Files/AIAdoptionFramework.pdf",
  },
  {
    id: "monitor",
    title: "Monitor, re-assess and keep evidence current",
    authority: "Your governance owner",
    requirement: "recommended",
    applies_when: "After launch, and whenever the model, data flows, vendor or regulation changes.",
    why: "Evidence has a shelf life. SDAIA's model is continuous compliance measurement, and PDPL requires records and breach readiness to stay current. Re-scan after material change and refresh the report before each tender or audit.",
    evidence_needed: ["Dated re-assessment", "Change log", "Incident and access reviews", "Annual compliance report, where registered"],
    complyloop: "partial",
    complyloop_detail: "Re-run `complyloop scan`, `score` and `report`; `assist --watch` re-runs on repository changes. Scheduling and sign-off remain yours.",
    typical_weeks: [1, 1],
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf",
  },
];

/** What is deliberately not a shipped pack, so the user hears it here rather
 * than inferring coverage from silence. */
export const CERTIFY_GAPS: readonly CertifyGap[] = [
  {
    id: "official-self-assessment",
    title: "Official SDAIA / PDPL self-assessment",
    authority: "SDAIA National Data Governance Platform",
    why_it_matters: "Registration, the official questionnaire and any badge or compliance measurement happen on SDAIA's platform, not in this tool.",
    status: "external-process",
    how_to_close: "Register on the National Data Governance Platform, complete the official assessment, and attach the ComplyLoop evidence pack as supporting material.",
    official_url: "https://dgp.sdaia.gov.sa",
  },
  {
    id: "ndmo-remaining-domains",
    title: "NDMO domains beyond classification and personal data",
    authority: "National Data Management Office (NDMO)",
    why_it_matters: "The Standards define 15 domains. Catalog, quality, operations, architecture, sharing, master data, analytics, value, open data and freedom of information are data-programme obligations that this pack does not score.",
    status: "outside-scope",
    how_to_close: "If you are a public entity or a government-data partner, work the remaining domains with your Chief Data Officer; the archived Standards text is in knowledge/sources/sdaia and can be added domain by domain.",
    official_url: "https://sdaia.gov.sa/en/SDAIA/about/Documents/DataManagementPersonalDataProtectionStandards.pdf",
  },
  {
    id: "sector-packs",
    title: "Sector-regulator packs",
    authority: "SAMA / CMA / CITC / MOH / NHIC",
    why_it_matters: "Sector rules can add AI, outsourcing, cloud and model-risk obligations that the national packs do not contain.",
    status: "source-not-archived",
    how_to_close: "Obtain the rulebook for your licence class. A sector pack needs the regulator's current text archived first; inventing controls from memory would be worse than saying it is not covered.",
    official_url: "https://www.sama.gov.sa/en-US/Pages/default.aspx",
  },
  {
    id: "certification-audit",
    title: "Certification and independent audit",
    authority: "Accredited assessor / auditor",
    why_it_matters: "A certificate is third-party assurance. ComplyLoop can prepare and evidence, but a tool cannot certify its own output or give legal advice.",
    status: "external-process",
    how_to_close: "Engage a qualified assessor or auditor for the scope your buyer or regulator requires. For an AI management system, ISO/IEC 42001 is an option, not a Saudi legal substitute.",
    official_url: "https://www.iso.org/standard/81230.html",
  },
  {
    id: "eu-ai-act-market",
    title: "EU AI Act market access",
    authority: "European Commission / national market-surveillance authorities",
    why_it_matters: "The EU AI Act pack ships (32 article-cited controls) for products placed on the EU market, but EU market access itself — conformity assessment with a notified body where required, CE marking, EU database registration and an EU authorised representative for third-country providers — is a separate process this tool does not perform.",
    status: "outside-scope",
    how_to_close: "If you sell into the EU, score the pack with `complyloop score --pack eu-ai-act`, then engage a notified body for the Annex VII route where it applies and appoint an EU authorised representative if you are established outside the Union.",
    official_url: "http://data.europa.eu/eli/reg/2024/1689/oj",
  },
  {
    id: "uae-cbuae",
    title: "UAE / CBUAE requirements",
    authority: "Central Bank of the UAE and UAE regulators",
    why_it_matters: "If you serve UAE customers, a separate UAE stack applies. The CBUAE AI pack now ships (23 paragraph-cited controls from the in-force 2021 Enabling Technologies guidelines), but it is not part of the Saudi path and UAE PDPL is not scored.",
    status: "outside-scope",
    how_to_close: "Treat the UAE as a separate jurisdiction: score the CBUAE pack with `complyloop score --pack cbuae-ai` when the product serves UAE-licensed financial institutions, then take UAE PDPL separately. Both are outside this Saudi release.",
    official_url: "https://www.centralbank.ae",
  },
];

const GENAI_HINT = /openai|anthropic|gemini|google-ai|langchain|llamaindex|llama|mistral|cohere|bedrock|vertex|azure-openai|huggingface|transformers|ollama|vllm|genai/i;

export interface CertifyOptions {
  findingsPath?: string;
  client?: string;
}

function factsFromFindings(findings: FindingsFileT | undefined): CertifyFacts {
  if (findings === undefined) {
    return { scanned: false, ai_systems: 0, generative_systems: 0, personal_data_signals: 0, endpoints: 0, documents_found: 0 };
  }
  const generative = findings.systems.filter(
    (s) => s.kind === "llm_api" || s.kind === "agent" || s.frameworks_detected.some((f) => GENAI_HINT.test(f)),
  ).length;
  return {
    scanned: true,
    ai_systems: findings.systems.length,
    generative_systems: generative,
    personal_data_signals: findings.discovered?.personal_data.length ?? 0,
    endpoints: findings.discovered?.endpoints?.length ?? 0,
    documents_found: findings.discovered?.documents.length ?? 0,
  };
}

function countCoverage(steps: readonly CertifyStep[]): CertifyReport["coverage"] {
  return {
    covered: steps.filter((s) => s.complyloop === "covered").length,
    partial: steps.filter((s) => s.complyloop === "partial").length,
    not_covered: steps.filter((s) => s.complyloop === "not_covered").length,
    total: steps.length,
  };
}

function weeks(range: readonly [number, number]): string {
  return range[0] === range[1] ? `${range[0]} wk` : `${range[0]}–${range[1]} wks`;
}

const REQUIREMENT_LABEL: Record<RequirementLevel, string> = {
  mandatory: "mandatory",
  conditional: "conditional",
  recommended: "recommended",
  optional: "optional",
};

const COVERAGE_LABEL: Record<CertifyCoverage, string> = {
  covered: "covered",
  partial: "partial",
  not_covered: "not covered",
};

export function buildCertifyReport(findings: FindingsFileT | undefined): CertifyReport {
  const steps = CERTIFY_STEPS.map((s) => ({ ...s, evidence_needed: [...s.evidence_needed], typical_weeks: [...s.typical_weeks] as [number, number] }));
  return {
    disclaimer: CERTIFY_DISCLAIMER,
    facts: factsFromFindings(findings),
    steps,
    gaps: CERTIFY_GAPS.map((g) => ({ ...g })),
    coverage: countCoverage(steps),
    timeline: {
      smb_saas_weeks: [6, 12],
      regulated_weeks: [16, 36],
      note: "Elapsed time for a small team with evidence to gather, not billable effort. Sector approval and audit queues dominate the regulated estimate. Work the steps in parallel where the authority allows.",
    },
    next_commands: [
      "complyloop scan .",
      "complyloop scope",
      "complyloop score --pack <sdaia-genai>",
      "complyloop score --pack <ndmo>",
      "complyloop score --pack <cbuae-ai>",
      "complyloop score --pack <eu-ai-act>",
      "complyloop plan",
      "complyloop evidence",
      "complyloop report",
    ],
  };
}

function renderFacts(facts: CertifyFacts): string[] {
  if (!facts.scanned) {
    return [
      "Where you are",
      "  no scan found — run `complyloop scan .` to size the system before using this path.",
    ];
  }
  return [
    "Where you are",
    `  scan: ${facts.ai_systems} AI system(s), ${facts.generative_systems} generative, ${facts.personal_data_signals} personal-data signal(s), ${facts.endpoints} endpoint(s), ${facts.documents_found} document candidate(s).`,
    "  This is scope evidence, not a risk classification. Confirm the use case and tier with the owner.",
  ];
}

export function renderCertify(report: CertifyReport, client?: string): string {
  const lines: string[] = [];
  lines.push("Path to operate and certify an AI product in Saudi Arabia");
  if (client !== undefined) lines.push(`Client: ${client}`);
  lines.push("");
  lines.push("Reality check");
  for (const chunk of wrap(report.disclaimer, 84)) lines.push(`  ${chunk}`);
  lines.push("");
  lines.push(...renderFacts(report.facts));
  lines.push("");
  lines.push("Steps");
  report.steps.forEach((step, i) => {
    lines.push(
      `  [${String(i + 1).padStart(2, "0")}] ${step.title}`,
    );
    lines.push(
      `       ${REQUIREMENT_LABEL[step.requirement]} · ${step.authority} · ${weeks(step.typical_weeks)} · ComplyLoop: ${COVERAGE_LABEL[step.complyloop]}`,
    );
    for (const chunk of wrap(`When: ${step.applies_when}`, 82)) lines.push(`       ${chunk}`);
    for (const chunk of wrap(`Why: ${step.why}`, 82)) lines.push(`       ${chunk}`);
    for (const chunk of wrap(`Evidence: ${step.evidence_needed.join("; ")}.`, 82)) lines.push(`       ${chunk}`);
    for (const chunk of wrap(`Tool: ${step.complyloop_detail}`, 82)) lines.push(`       ${chunk}`);
    lines.push(`       Source: ${step.official_url}`);
    lines.push("");
  });
  const c = report.coverage;
  lines.push("Coverage");
  lines.push(
    `  ComplyLoop ships evidence for ${c.partial + c.covered} of ${c.total} steps (${c.partial} partial, ${c.covered} covered); ${c.not_covered} are external or not covered. ` +
      "Every shipped pack remains a methodology draft and needs qualified human review before client reliance.",
  );
  lines.push("");
  lines.push("Not covered, and why");
  for (const gap of report.gaps) {
    lines.push(`  • ${gap.title} — ${gap.authority} [${gap.status}]`);
    for (const chunk of wrap(gap.why_it_matters, 82)) lines.push(`      ${chunk}`);
    for (const chunk of wrap(`How to close: ${gap.how_to_close}`, 82)) lines.push(`      ${chunk}`);
    lines.push(`      ${gap.official_url}`);
  }
  lines.push("");
  lines.push("Typical timeline");
  lines.push(
    `  Small SaaS, no sensitive data, not sector-regulated: ${weeks(report.timeline.smb_saas_weeks)} to credible evidence-readiness; roughly 3–5 months to audited assurance.`,
  );
  lines.push(
    `  Regulated, high-risk or government-facing: ${weeks(report.timeline.regulated_weeks)} minimum, often longer for sector approval and audit.`,
  );
  for (const chunk of wrap(report.timeline.note, 84)) lines.push(`  ${chunk}`);
  lines.push("");
  lines.push("Next commands");
  for (const cmd of report.next_commands) lines.push(`  ${cmd}`);
  lines.push("");
  lines.push("This is a practical roadmap, not legal advice. A qualified assessor or lawyer must confirm the scope that applies to you.");
  return lines.join("\n");
}

/** Small fixed-width wrapper so long roadmap text stays readable in a narrow
 * terminal without pulling in a formatting dependency. */
function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = "";
  for (const word of words) {
    if (line.length === 0) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line.length > 0) out.push(line);
  return out.length > 0 ? out : [""];
}

export interface CertifyResult {
  report: CertifyReport;
  text: string;
}

export async function runCertify(opts: CertifyOptions = {}): Promise<CertifyResult> {
  let findings: FindingsFileT | undefined;
  if (opts.findingsPath !== undefined && existsSync(opts.findingsPath)) {
    findings = FindingsFile.parse(JSON.parse(await readFile(opts.findingsPath, "utf-8")));
  }
  const report = buildCertifyReport(findings);
  return { report, text: renderCertify(report, opts.client) };
}
