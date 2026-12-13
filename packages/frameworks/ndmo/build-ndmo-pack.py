#!/usr/bin/env python3
"""Generate the NDMO Data Classification + Personal Data Protection pack.

Source: knowledge/sources/sdaia/ndmo-data-management-pdpl-standards-2021.pdf —
"Data Management and Personal Data Protection Standards", version 1.5, January
2021, National Data Management Office. Read in full; every control cites the
domain and specification ID (e.g. DC.3.2) so an assessor can check it against
the table in the primary text.

Scope decision: the Standards define 15 domains and several hundred
specifications. This pack ships the two domains that bind an AI product's data
handling directly — Data Classification (DC) and Personal Data Protection
(PDP), 20 specifications in total. The remaining domains (catalog, quality,
operations, architecture, sharing, MDM, BI, value, open data, FOI) are data
programme work rather than AI-system evidence; shipping all of them would
inflate the score with obligations a product team cannot close.

Who it binds: the Standards apply to all Public Entities and to business
partners handling government data (Purpose and Scope, §3). So the pack is
proposed as conditional on holding government data, and a human confirms.

*** AUTHORED, NOT SOURCED *** — NDMO assigns P1/P2/P3 priorities but no
weights, artifact types, effort estimates or gate semantics. The P-priority is
preserved in `requirement_en` and mapped to weight (P1=7, P2=5, P3=3); gates and
artifacts are methodology decisions carrying the review burden in PLAN.md §9.
"""
import json
from pathlib import Path

PACK_VERSION = "2021.1"
URL = "https://sdaia.gov.sa/en/SDAIA/about/Documents/DataManagementPersonalDataProtectionStandards.pdf"
DOC = "NDMO Data Management and Personal Data Protection Standards, version 1.5 (January 2021)"
RETRIEVED = "2026-12-13"

PILLARS = ["data_classification", "personal_data_protection"]

# Gates: the two specifications every later one depends on. An unclassified
# estate cannot assign handling controls, and a breach process that does not
# pre-exist the incident cannot meet the 72-hour clock.
GATES = {"DC-05", "PDP-08"}

# id suffix, pillar, spec id, priority, title, requirement, action,
# artifact_type, artifact phrase, acceptance, owner, effort, remediation
ROWS = [
    (
        "DC-01",
        "data_classification",
        "DC.1.1",
        1,
        "DC.1.1 — Data Classification Plan",
        "Create a Data Classification Plan that includes a roadmap of the activities and key milestones needed to meet every specification in the classification domain, and assigns the resources and budget required to classify the entity's data.",
        "Write a classification plan with dated milestones per specification and a named budget holder, then track it against the register.",
        "ai-governance-policy",
        "a classification plan with milestones, owners and a budget line per activity",
        "the plan names every DC specification, dates each milestone, and shows the resource and budget assignment",
        "governance",
        3,
        "document",
    ),
    (
        "DC-02",
        "data_classification",
        "DC.1.2",
        1,
        "DC.1.2 — Data Classification Prioritization",
        "Prioritise the entity's datasets and artifacts for classification, and record the result as a ranked list that sets the order in which classification is carried out.",
        "Produce a ranked classification backlog ordered by sensitivity and exposure, and use it as the working order.",
        "ai-system-inventory",
        "a ranked dataset and artifact list with the prioritisation rationale per item",
        "the ranked list covers every known dataset, states the ranking rule, and the register follows its order",
        "data_science",
        2,
        "document",
    ),
    (
        "DC-03",
        "data_classification",
        "DC.2.1",
        1,
        "DC.2.1 — Security Controls by Classification",
        "Assign data handling and protection controls to datasets and artifacts based on their classification, so that handling, processing, sharing and disposal are secure and follow the National Cybersecurity Authority regulations.",
        "Map each classification level to a concrete handling rule (access, encryption, sharing, disposal) and enforce it in the platform controls.",
        "ai-governance-policy",
        "a classification-to-control matrix naming the NCA-aligned rule for each level",
        "every classification level has a handling rule that names access, sharing and disposal, with an enforcing control",
        "security",
        3,
        "document",
    ),
    (
        "DC-04",
        "data_classification",
        "DC.3.1",
        2,
        "DC.3.1 — Dataset and Artifact Inventory",
        "Identify and inventory all datasets and artifacts owned by the entity as part of the classification process, using the data catalog automated tool where one is already implemented.",
        "Run the inventory across storage, APIs and model inputs, and load it into the data catalog rather than a spreadsheet.",
        "ai-system-inventory",
        "a complete dataset and artifact inventory held in the catalog",
        "the inventory covers every production store and feed, and the catalog, not a side file, is the source of truth",
        "data_science",
        3,
        "process",
    ),
    (
        "DC-05",
        "data_classification",
        "DC.3.2",
        2,
        "DC.3.2 — Impact Assessment and Classification Levels",
        "Assess the potential damage from unauthorised access to every identified dataset and artifact: identify the affected categories (national interest, organisations, individuals, environment), select the impact level (High, Medium, Low, None/Insignificant), and assign the classification — High to Top Secret, Medium to Secret, Low to Confidential, None/Insignificant to Public.",
        "Run the impact assessment per dataset, record the affected categories and impact level, and derive the classification from the mapping.",
        "impact-assessment",
        "an impact assessment per dataset with categories, impact level and resulting classification",
        "every dataset has a dated assessment, the four categories are considered, and the classification follows the mandated mapping",
        "governance",
        5,
        "document",
    ),
    (
        "DC-06",
        "data_classification",
        "DC.3.3",
        2,
        "DC.3.3 — Low-Impact Data: Public Release Assessment",
        "For Low-impact data, assess whether it can be classified Public instead of Confidential: check that disclosure breaches no regulation, and weigh the benefits of opening the data against the negative impacts. Classify it Public only where both tests pass.",
        "Record the public-release test per Low-impact dataset, including the regulation check and the benefit/harm weighing.",
        "impact-assessment",
        "a public-release assessment per Low-impact dataset with the regulation check and the benefit/harm finding",
        "each Low-impact dataset has a documented decision, and Public classification is supported by both tests",
        "legal",
        2,
        "document",
    ),
    (
        "DC-07",
        "data_classification",
        "DC.3.4",
        3,
        "DC.3.4 — Classification Review",
        "Review all classified datasets and artifacts to confirm the assigned classification levels remain the most appropriate, as part of the classification process.",
        "Put classification review on a calendar, review every dataset on cadence, and record the outcome per dataset.",
        "data-protection-record",
        "a review log with the date, reviewer and outcome per dataset",
        "the log shows a review inside the policy window for every dataset, with changes justified",
        "governance",
        2,
        "process",
    ),
    (
        "DC-08",
        "data_classification",
        "DC.3.5",
        3,
        "DC.3.5 — Classification Metadata in the Catalog",
        "Publish the classification levels assigned to datasets and artifacts as metadata registered in the data catalog automated tool, populated through the metadata and catalog process.",
        "Expose classification as catalog metadata and validate that downstream tools read it rather than a copied list.",
        "data-protection-record",
        "catalog metadata showing the classification on every registered dataset",
        "a catalog query returns a classification for every dataset, and no duplicate classification list is maintained by hand",
        "data_science",
        2,
        "process",
    ),
    (
        "DC-09",
        "data_classification",
        "DC.4.1",
        3,
        "DC.4.1 — Classification KPIs",
        "Establish KPIs that measure progress on the classification plan and implementation, covering at minimum: the percentage of datasets and artifacts classified; the percentage classified by level; the percentage of Low-impact data classified Confidential; and the percentage of classified datasets reviewed and approved.",
        "Instrument the four NDMO KPIs from the catalog and report them on a fixed cadence.",
        "testing-record",
        "a KPI report showing the four classification measures with their source queries",
        "all four KPIs are computed from the catalog, dated, and retained across reporting periods",
        "governance",
        2,
        "process",
    ),
    (
        "DC-10",
        "data_classification",
        "DC.5.1",
        3,
        "DC.5.1 — Data Classification Register",
        "Document a register of all identified datasets and artifacts combined with a log of classification activities. It must include: the dataset and artifact list; assigned classification levels; assignment dates; classification duration; levels approved during review; and review dates.",
        "Keep one register carrying all six fields and update it at each classification or review event.",
        "data-protection-record",
        "a classification register with all six NDMO fields per dataset",
        "every dataset row has a level, assignment date, duration, approval and review date, and the activity log is appended",
        "governance",
        3,
        "document",
    ),
    (
        "PDP-01",
        "personal_data_protection",
        "PDP.1.1",
        1,
        "PDP.1.1 — Personal Data Protection Initial Assessment",
        "Perform an initial Personal Data Protection Assessment covering, at minimum: the types of personal data collected; where and how it is stored; its current processing and uses; and the privacy challenges against the NDMO Personal Data Protection Regulations.",
        "Inventory personal data by type and storage location, map each use, and record the regulatory gaps the assessment finds.",
        "data-protection-record",
        "an initial privacy assessment covering data types, storage, uses and regulatory gaps",
        "all four content areas are present, the data map matches the live systems, and gaps have owners",
        "privacy",
        4,
        "document",
    ),
    (
        "PDP-02",
        "personal_data_protection",
        "PDP.1.2",
        1,
        "PDP.1.2 — Personal Data Protection Plan",
        "Create a Personal Data Protection Plan addressing the strategic and operational privacy requirements of the NDMO Regulations, with a roadmap of activities and milestones for achieving and maintaining them, and the resources and budget assigned.",
        "Turn the initial assessment's gaps into a dated roadmap with owners and a budget.",
        "ai-governance-policy",
        "a privacy plan with milestones, owners and a budget line per activity",
        "the plan covers every PDP specification, dates each milestone, and names the resource and budget owner",
        "privacy",
        3,
        "document",
    ),
    (
        "PDP-03",
        "personal_data_protection",
        "PDP.2.1",
        1,
        "PDP.2.1 — Personal Data Protection Training",
        "Conduct Personal Data Protection training for every employee, in line with entity-specific and national privacy rules, covering at minimum: the importance of protection and the consequences of failure; the definition of personal data; data-subject rights; entity and data-subject responsibilities; and when and how to notify and handle inquiries about collection, processing and sharing.",
        "Deliver role-appropriate privacy training to every employee and retain completion evidence per person.",
        "training-record",
        "a training record with the curriculum, date and completion per employee",
        "every employee has a completion record, the curriculum covers all five topics, and refresher dates are scheduled",
        "people",
        2,
        "process",
    ),
    (
        "PDP-04",
        "personal_data_protection",
        "PDP.3.1",
        2,
        "PDP.3.1 — Breach Notification Within 72 Hours",
        "Where personal data is compromised, the Data Controller or Data Processor notifies the Regulatory Authority within the allotted timeframe in the NDMO Personal Data Protection Regulations — 72 hours.",
        "Wire the 72-hour regulator notification into the incident runbook with a named filer and a tested clock.",
        "incident-register",
        "an incident runbook plus a register showing detection time, notification time and the filed report",
        "the runbook names the filer and authority channel, and a tabletop test records the elapsed time",
        "security",
        3,
        "process",
    ),
    (
        "PDP-05",
        "personal_data_protection",
        "PDP.3.2",
        1,
        "PDP.3.2 — Breach Management Process",
        "Document breach-management procedures that assign functions and responsibilities to the affected team, including notification of the Regulatory Authority once a breach is identified. The process must cover, at minimum: an incident review by the Data Controller with the Regulatory Authority; an immediate response by the Controller and/or Processor; implementation of permanent corrective actions issued by the Authority; and testing of those actions to validate the protection solution.",
        "Write the breach process end to end with named roles, then exercise the corrective-action and validation steps in a drill.",
        "incident-register",
        "a breach playbook with role assignments, corrective-action tracking and a validation test record",
        "the playbook covers all four required steps, roles are named, and a drill record shows the validation step completed",
        "security",
        3,
        "process",
    ),
    (
        "PDP-06",
        "personal_data_protection",
        "PDP.4.1",
        2,
        "PDP.4.1 — Privacy Notice and Consent Management",
        "Establish Privacy Notice and Consent Management covering: documented processes for notice and consent at every collection point in the data lifecycle; all options for the data subject with implicit or explicit approval for collection, use or disclosure; a documented Privacy Notice available before or at the time permission is requested; and, for any internet presence, a hyperlink to the notice, made available to NDMO for inspection on request.",
        "Publish a notice linked from every collection surface, capture consent per purpose, and keep the notice inspectable.",
        "disclosure-notice",
        "a published privacy notice with a linked consent flow and a per-purpose consent record",
        "the notice is linked from every collection surface, consent is recorded per purpose, and the notice version is dated",
        "privacy",
        3,
        "document",
    ),
    (
        "PDP-07",
        "personal_data_protection",
        "PDP.4.2",
        2,
        "PDP.4.2 — Data Subject Rights Management",
        "Document Data Subject Rights processes supporting the rights to be informed, access, rectification, erasure, object, restrict processing and portability, and tell data subjects about those rights and the means by which requests are submitted, responded to and tracked.",
        "Publish the seven rights and one tracked request path, and prove each right can be exercised end to end.",
        "data-protection-record",
        "a rights matrix mapping each of the seven rights to its intake path, owner and response record",
        "all seven rights have a working path, requests are tracked to closure, and the published text matches the process",
        "privacy",
        3,
        "process",
    ),
    (
        "PDP-08",
        "personal_data_protection",
        "PDP.4.3",
        3,
        "PDP.4.3 — Annual Personal Data Protection Risk Assessment",
        "Conduct yearly risk assessments of the operation and use of information systems containing personal data — including collection, processing, storage and transmission, automated or manual. Findings must be documented, analysed for impact and likelihood, and evaluated against current regulatory obligations and criticality.",
        "Run an annual privacy risk assessment per system, scored for impact and likelihood, and map findings to the current obligations.",
        "impact-assessment",
        "an annual privacy risk assessment per system with impact, likelihood and regulatory mapping",
        "each system has an assessment inside the last 12 months, findings are scored, and regulatory obligations are mapped",
        "privacy",
        4,
        "document",
    ),
    (
        "PDP-09",
        "personal_data_protection",
        "PDP.4.4",
        2,
        "PDP.4.4 — Compliance Monitoring and Internal Audit",
        "Conduct internal audits that monitor compliance with privacy regulations, document the findings in a report presented to the Data Protection Officer, and, where non-compliance is found, take corrective action with notification to the Regulatory Authority and NDMO recorded in the audit report.",
        "Schedule an internal privacy audit, report findings to the DPO, and track corrective actions to closure with the required notifications.",
        "testing-record",
        "an internal audit report with findings, DPO sign-off and a corrective-action tracker",
        "the audit is dated, findings are risk-rated, the DPO has signed, and every corrective action has an owner and status",
        "governance",
        3,
        "process",
    ),
    (
        "PDP-10",
        "personal_data_protection",
        "PDP.5.1",
        2,
        "PDP.5.1 — Personal Data Protection Register",
        "Document compliance records in a register for a reasonable period, not less than 24 months, available to NDMO on request. The register must include at minimum a record of any collection and/or processing of personal data.",
        "Keep a 24-month-plus privacy compliance register that records every collection and processing activity and can be produced for NDMO.",
        "data-protection-record",
        "a privacy compliance register with collection and processing records retained for at least 24 months",
        "the register covers all processing, the retention window is enforced, and an export can be produced on request",
        "privacy",
        3,
        "document",
    ),
]

WEIGHT = {1: 7, 2: 5, 3: 3}


def control(suffix, pillar, spec, priority, title, requirement, action, artifact, artifact_en, acceptance, owner, effort, remediation):
    return {
        "id": f"NDMO-{suffix}",
        "framework": "ndmo",
        "pack_version": PACK_VERSION,
        "pillar": pillar,
        "title_en": title,
        "requirement_en": requirement,
        "citation": {
            "doc": DOC,
            "section": f"§9 {'Data Classification' if pillar == 'data_classification' else 'Personal Data Protection'} Domain — {spec} (P{priority})",
            "url": URL,
            "retrieved": RETRIEVED,
        },
        "evidence_source": "document",
        "satisfied_by": {"detectors": [], "intake_questions": [], "artifact_types": [artifact]},
        "applicability": {
            "risk_tiers": ["high", "limited", "minimal"],
            "system_kinds": ["ml_model", "llm_api", "agent", "other"],
        },
        "weight": WEIGHT[priority],
        "gate": suffix in GATES,
        "effort_days": effort,
        "remediation_type": remediation,
        "remediation_en": f"Evidence NDMO specification {spec}: {title.split('— ', 1)[1]}.",
        "action_en": action,
        "artifact_en": artifact_en,
        "acceptance_en": acceptance,
        "owner_role": owner,
        "status": "draft",
    }


pack = {
    "framework": "ndmo",
    "pack_version": PACK_VERSION,
    "name_en": (
        "NDMO Data Management and Personal Data Protection Standards (v1.5) — "
        "Data Classification and Personal Data Protection domains, 20 specifications"
    ),
    "pillars": PILLARS,
    "status": "draft",
    "controls": [control(*row) for row in ROWS],
}

out = Path(__file__).parent / "controls" / "ndmo.json"
out.write_text(json.dumps(pack, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {out} — {len(pack['controls'])} controls")
