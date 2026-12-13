#!/usr/bin/env python3
"""Generate the PDPL Implementing Regulations pack from the archived official
English text.

Source: knowledge/sources/sdaia/pdpl-implementing-regulations-2023.pdf —
"Implementing Regulation of the Personal Data Protection Law", issued by SDAIA
under Article 38 of the Regulation, published in the Official Gazette and in
force from the Law's enforcement date (14 Sep 2023). 27 pages, read in full and
transcribed article-by-article below; every control cites the exact article and
the paragraphs that carry the obligation.

Why a second PDPL pack instead of editing `pdpl-ksa`: the Law pack scores the
statutory obligations (Articles 4-31). This pack scores the operational rules
the Regulation adds on top — the 30-day request clock, notice content, consent
records, processor-contract clauses, data maps, the 72-hour breach report, the
DPIA elements, the DPO duties and the records-of-processing fields. An assessor
checks the Law and the Regulation separately; merging them would hide which
instrument a gap violates.

Conditional activities (health data, credit data, advertising, direct
marketing, research, official-document copying) are deliberately NOT repeated
here: the `pdpl-ksa` pack already carries them with an explicit "not
applicable" intake option. This pack contains only obligations that bind any
controller processing personal data through an AI system.

*** AUTHORED, NOT SOURCED *** — the Regulation names no weights, artifact types,
effort estimates or owners. Those are methodology decisions and carry the same
review burden recorded in PLAN.md §0.6 / §9.
"""
import json
from pathlib import Path

PACK_VERSION = "2023.2"
URL = "https://sdaia.gov.sa/en/SDAIA/about/Documents/ImplementingRegulationPersonalDataProtectionLaw.pdf"
DOC = (
    "Implementing Regulation of the Personal Data Protection Law "
    "(SDAIA, in force 14 Sep 2023)"
)
RETRIEVED = "2026-08-14"

PILLARS = [
    "lawful_basis",
    "data_subject_rights",
    "transparency_notice",
    "security_breach",
    "governance_accountability",
]

# Gates cap the score while open: the two artifacts an assessor asks for first.
#   ART-24 (breach): the 72-hour clock is a hard legal deadline; once missed the
#     failure cannot be undone, and the report file has to pre-exist the event.
#   ART-33 (records of processing): every other obligation — DPIA scoping,
#     subject requests, disclosures, transfers — is evidenced through the RoPA.
GATES = {"24", "33"}

# code, pillar, weight_class, title, requirement, action, artifact_type,
# artifact_phrase, acceptance, owner, effort_days, remediation, citation_section
ROWS = [
    (
        "03",
        "data_subject_rights",
        "core",
        "IR Article 3 — Data-subject requests: 30-day clock, identity checks and records",
        "Requests to exercise a Data Subject right are actioned within 30 days without delay; the period may be extended by at most 30 further days where the effort is disproportionate or requests are multiple, with advance notice and reasons. Identity is verified before action, and every request — including oral requests — is documented and recorded. Refusals are limited to repetitive, manifestly unfounded or disproportionate requests, and the reason is given.",
        "Publish a rights-request procedure that starts a 30-day clock, verifies identity, allows one reasoned 30-day extension, and logs every request including phone calls.",
        "data-protection-record",
        "a rights-request register with a start date, due date, identity-check note and outcome for every request",
        "the register shows a start and due date on every request, no open request exceeds 30 days without a recorded extension reason, and oral requests are logged",
        "privacy",
        2,
        "process",
        "Article 3 — General provisions for Data Subject Rights, paragraphs 1(a)–(d), 2 and 3",
    ),
    (
        "04",
        "transparency_notice",
        "core",
        "IR Article 4 — Notice content, third-party collection and automated decisions",
        "Before or when collecting data directly, the Controller informs the Data Subject of: its identity and contact channels; the DPO's contact details where applicable; the legal basis and the specific, clear and explicit purpose; the storage period or the criteria used to set it; the rights and how to exercise them; how to withdraw consent; and whether providing the data is mandatory or optional. Data collected from a third party is notified within 30 days, with the categories and source. Controllers processing data of persons lacking capacity, monitoring Data Subjects, adopting new technologies or making automated decisions must also explain the collection methods for sensitive data, the protection measures, and whether decisions are made solely by automated processing. Additional processing for a new purpose is notified before it begins.",
        "Bring every collection point and privacy notice up to the Article 4 content list, add the third-party-source notice and the automated-decision statement, and re-notify before any new-purpose processing.",
        "disclosure-notice",
        "a collection notice per data source that covers every Article 4(1) element plus the source, automated-decision and new-purpose statements where they apply",
        "each live collection point maps to a notice containing every applicable element, and a reviewer has checked the mapping",
        "legal",
        3,
        "document",
        "Article 4 — Right to be informed, paragraphs 1(a)–(g), 3, 5 and 6",
    ),
    (
        "05",
        "data_subject_rights",
        "core",
        "IR Article 5 and 6 — Access and a readable copy of the data",
        "The Data Subject can access their Personal Data, directly or through a channel the Controller provides. A requested copy is provided in a commonly used electronic format, with a printed copy where feasible. Access must not adversely affect the rights of others (intellectual property, trade secrets), and the response must not disclose Personal Data identifying another individual.",
        "Provide a self-service or request-based access route that returns a readable electronic copy, redacts third-party identifiers, and records delivery.",
        "data-protection-record",
        "an access-response record showing the format delivered, the date, and the redaction check",
        "a sample of recent access responses shows correct redaction, a usable electronic format, and delivery inside the Article 3 clock",
        "privacy",
        2,
        "process",
        "Article 5 — Right of access to Personal Data; Article 6 — Right to Request Access to Personal Data, paragraphs 1–3",
    ),
    (
        "07",
        "data_subject_rights",
        "support",
        "IR Article 7 — Correction, restriction while accuracy is contested, and recipient notice",
        "When accuracy is contested, processing is restricted for the period needed to verify it. Supporting documents requested for verification are destroyed once verification completes. After a correction, parties to whom the data was previously disclosed are notified without undue delay.",
        "Add a restriction flag to the data pipeline for contested records, and a correction-propagation step that notifies downstream recipients.",
        "data-protection-record",
        "a correction log showing the restriction window, the verification evidence, its destruction, and the recipients notified",
        "each correction record shows a restriction state, a verification outcome and the downstream notices sent",
        "privacy",
        2,
        "process",
        "Article 7 — Right to Request Correction of Personal Data, paragraphs 1–3",
    ),
    (
        "08",
        "data_subject_rights",
        "core",
        "IR Article 8 — Destruction triggers, recipient notices and backups",
        "Personal Data is destroyed on subject request, when no longer necessary for the purpose, when consent is withdrawn and is the sole basis, or when the Controller learns the data was unlawfully processed. Destruction includes notifying parties and individuals to whom the data was disclosed and requesting destruction, and destroying all copies including backups, subject to Article 18 retention duties and other legal requirements.",
        "Wire the four destruction triggers into the retention job, include backups and downstream recipients, and keep a destruction certificate per run.",
        "data-protection-record",
        "a destruction record per trigger showing scope, backups cleared and recipients asked to destroy",
        "a recent destruction run lists the systems and backups covered, the recipients notified, and the legal hold check",
        "engineering",
        3,
        "process",
        "Article 8 — Right to Request Destruction of Personal Data, paragraphs 1–3",
    ),
    (
        "09",
        "governance_accountability",
        "support",
        "IR Article 9 — Anonymisation strong enough to prevent re-identification",
        "Anonymisation must make re-identification impossible, be assessed for re-identification risk, use organisational, administrative and technical measures kept current with technology, and be tested for effectiveness with adjustments made. Properly anonymised data stops being Personal Data.",
        "Document and test the anonymisation technique per dataset, including a re-identification risk assessment and a review date.",
        "data-protection-record",
        "an anonymisation record naming the technique, the re-identification test and the next review date",
        "each anonymised dataset has a technique, an effectiveness test result and a review date no older than the policy allows",
        "data_science",
        2,
        "process",
        "Article 9 — Anonymisation, paragraphs 1(a)–(d) and 2",
    ),
    (
        "10",
        "data_subject_rights",
        "support",
        "IR Article 10 — Real channels for exercising rights",
        "The Controller provides appropriate means to process rights requests, and the Data Subject may choose among them: email, text messages, the national address, electronic applications, or any other lawful channel the Controller offers.",
        "Publish at least two working rights-request channels, including one non-app channel, and route them into the same register.",
        "disclosure-notice",
        "a published rights channel list with the intake address for each channel",
        "each published channel is monitored, tested with a real request, and lands in the Article 3 register",
        "product",
        1,
        "document",
        "Article 10 — Means of Communication, items 1–5",
    ),
    (
        "11",
        "lawful_basis",
        "core",
        "IR Article 11 — Consent must be free, per purpose and recorded — explicit for sensitive, credit and automated decisions",
        "Consent is obtained in any appropriate form, freely and without misleading methods, with clear and specific purposes explained before or at the time of asking, from a person with full legal capacity. It must be documented so it can be verified later, including time and means, and a separate consent is obtained for each processing purpose. Consent must be explicit for Sensitive Data, Credit Data, and decisions made solely by automated processing.",
        "Replace bundled consent with a per-purpose consent register that timestamps each grant, its wording and its channel, and make sensitive, credit and automated-decision consents explicit.",
        "data-protection-record",
        "a consent register keyed to purpose with the wording, timestamp, channel and subject identifier for each grant",
        "a sample of consents maps one-to-one to purposes, shows the exact wording accepted, and distinguishes explicit consents",
        "privacy",
        3,
        "process",
        "Article 11 — Consent, paragraphs 1(a)–(e) and 2(a)–(c)",
    ),
    (
        "12",
        "lawful_basis",
        "core",
        "IR Article 12 — Withdrawal must be as easy as consent, and must stop processing",
        "The Data Subject may withdraw consent at any time through any available channel. Procedures for withdrawal are established before consent is requested and withdrawal must be no harder than giving consent. Processing stops without undue delay after withdrawal, earlier processing stays lawful, and parties to whom the data was disclosed are notified and asked to destroy it. Other lawful bases are unaffected.",
        "Put a withdrawal control next to every consent control, stop downstream processing on withdrawal, and notify recipients.",
        "data-protection-record",
        "a withdrawal log showing request channel, stop time, downstream notifications and the effect on processing",
        "every withdrawal in the log shows a stop time inside the policy SLA and the recipients notified",
        "privacy",
        2,
        "process",
        "Article 12 — Consent withdrawal, paragraphs 1–5",
    ),
    (
        "14",
        "lawful_basis",
        "support",
        "IR Article 14 — Evidence for processing on the Data Subject's vital interest",
        "Where processing relies on the Data Subject's actual interest, the Controller retains evidence that the interest exists and that the Data Subject could not be contacted or communicated with.",
        "If you rely on vital interest, keep a dated record of the interest and the failed contact attempts; otherwise record that the basis is not used.",
        "data-protection-record",
        "a lawful-basis record stating whether vital interest is relied on and, if so, the supporting evidence",
        "the lawful-basis register either excludes vital interest or holds the documented interest and contact attempts",
        "legal",
        1,
        "document",
        "Article 14 — Processing to serve Actual Interest of Data Subject",
    ),
    (
        "16",
        "governance_accountability",
        "core",
        "IR Article 16 — Documented legitimate-interest assessment",
        "A Controller other than a Public Entity may rely on legitimate interest only where the purpose is lawful, the Data Subject's rights are balanced against the interest, no Sensitive Data is involved, and the processing is within the Data Subject's reasonable expectations. Before processing, a documented assessment must cover: the processing and its purposes; the data types and subject categories; the lawfulness of the purpose; the necessity of processing; the potential harm and effect on rights; the mitigations; and a re-assessment where harm is identified.",
        "Write a legitimate-interest assessment per use case using the six Article 16(3) elements, and re-run it whenever the purpose or data changes.",
        "impact-assessment",
        "a signed legitimate-interest assessment covering every Article 16(3) element",
        "the assessment is dated, names the balancing test and the mitigations, and is re-run after any material change",
        "legal",
        3,
        "document",
        "Article 16 — Processing for Legitimate Interest, paragraphs 1–4",
    ),
    (
        "17",
        "governance_accountability",
        "core",
        "IR Article 17 — Processor contract clauses, instructions and sub-processor approval",
        "The Controller selects only processors that give sufficient guarantees, and the agreement covers: the processing purpose; the categories of Personal Data; the duration; the processor's duty to notify a breach without undue delay; whether the processor is subject to foreign regulations and the impact; mandatory-disclosure handling with notice to the Controller; and the identity of subcontractors or other recipients. The Controller issues clear instructions, receives written notice of any breach of them, and periodically assesses processor compliance. Sub-processors need sufficient guarantees, prior Controller acceptance and a chance to object.",
        "Rebuild the processor agreement against the seven Article 17(1) clauses, add an instruction and breach-notice clause, and schedule the periodic compliance assessment.",
        "vendor-register",
        "a processor register holding the signed agreement, the clause checklist, the assessment date and the approved sub-processors",
        "every processor row shows all seven clauses, a dated assessment and an explicit sub-processor approval",
        "legal",
        4,
        "document",
        "Article 17 — Processor selection, paragraphs 1(a)–(g), 2, 3 and 5(a)–(c)",
    ),
    (
        "18",
        "governance_accountability",
        "support",
        "IR Article 18 — New-purpose processing needs a defined purpose, data map and minimisation",
        "When processing for a purpose other than the collection purpose, the Controller defines the purpose clearly, documents procedures that fix the data scope — including data maps linking each data element to each purpose — applies minimisation, records the purpose in the records of processing, identifies the data types, and puts measures in place to process them appropriately.",
        "For every secondary use, add a purpose entry and a data map linking each field to that purpose before processing starts.",
        "data-protection-record",
        "a data map per secondary purpose linking each field to the purpose and its justification",
        "each secondary purpose has a data map and a records-of-processing entry, and no field lacks a purpose link",
        "governance",
        2,
        "document",
        "Article 18 — Processing data for a purpose other than the one for which it was collected, paragraphs 1(a)–(c) and 2(a)–(c)",
    ),
    (
        "19",
        "governance_accountability",
        "support",
        "IR Article 19 — Collect and retain only the minimum data",
        "The Controller collects only the minimum Personal Data directly related to the purpose, determined through appropriate means such as data maps linking each collected element to the purpose, and retains only the minimum necessary.",
        "Use the data map to delete fields with no purpose link and to set a retention minimum per field.",
        "data-protection-record",
        "a field inventory with a purpose link and retention period for every field",
        "no collected field lacks a purpose link, and retention periods are enforced by the deletion job",
        "data_science",
        2,
        "document",
        "Article 19 — Data Minimisation, paragraphs 1(a)–(b) and 2",
    ),
    (
        "20",
        "governance_accountability",
        "core",
        "IR Article 20 — Disclosure limited, documented and pseudonymised where possible",
        "Disclosure of public-source data is allowed only where that data was not published unlawfully. Other disclosures must relate to a specific, clear purpose, protect the privacy of the subject and others, and be limited to the minimum necessary. Requests from public authorities for security, legal or judicial reasons, or for public health or safety, must be documented and the required data identified. Disclosing another person's data requires a case-by-case balancing and pseudonymisation where possible. Disclosures, their dates, methods and purposes are recorded.",
        "Add a disclosure gate that records the ground, the minimum fields released, any pseudonymisation, and the date and purpose in the RoPA.",
        "data-protection-record",
        "a disclosure log with the legal ground, the fields released, the pseudonymisation applied and the RoPA entry",
        "every disclosure row names a ground and the minimum fields, and public-authority requests carry the request document",
        "legal",
        2,
        "process",
        "Article 20 — Disclosure of Personal Data, paragraphs 1, 2(a)–(c), 3(a)–(b), 4(a)–(b) and 6",
    ),
    (
        "22",
        "governance_accountability",
        "support",
        "IR Article 22 — Accuracy: correction procedure, periodic review and suspension on harm",
        "Correction covers incorrect, incomplete and outdated data. On correction the Controller verifies supporting documents, notifies prior recipients without delay, notifies the Data Subject, and documents the update. Where inaccurate or incomplete data may harm the Data Subject, processing is suspended until corrected. The Controller maintains correction procedures and periodically reviews accuracy and timeliness.",
        "Add a periodic accuracy review, a suspend-on-harm rule, and a correction log that records recipient and subject notifications.",
        "data-protection-record",
        "an accuracy-review schedule with the last review result and a correction log",
        "the review is dated, correction entries show notifications, and any suspended record shows its resolution",
        "data_science",
        2,
        "process",
        "Article 22 — Correction of Personal Data, paragraphs 1–5(b)",
    ),
    (
        "23",
        "security_breach",
        "core",
        "IR Article 23 — Security measures, aligned to NCA controls or a recognised standard",
        "The Controller takes the organisational, administrative and technical measures needed to protect Personal Data and Data Subjects' privacy, implements measures that limit breach risk, and adopts the National Cybersecurity Authority's controls and standards — or a recognised cybersecurity standard where NCA controls do not bind it.",
        "Map the system's security controls to the current NCA baseline (or a recognised standard where NCA does not bind), with evidence per control family.",
        "ai-governance-policy",
        "a security control mapping to the NCA baseline (or named standard) with evidence per control",
        "the mapping names the standard version, covers access, logging, encryption and supplier security, and the evidence is current",
        "security",
        3,
        "document",
        "Article 23 — Information Security, paragraphs (a)–(b)",
    ),
    (
        "24",
        "security_breach",
        "core",
        "IR Article 24 — Breach: notify the Competent Authority within 72 hours",
        "Where a breach may harm Personal Data, the Data Subject or their rights, the Controller notifies the Competent Authority within 72 hours of becoming aware, including: the incident description with time, date, circumstances and awareness time; the data categories, approximate number of affected subjects and data types; the risks and actual or potential impact, the measures taken and planned; whether subjects were notified; and contact details. Missing information is supplied as soon as possible with reasons. Reports and corrective measures are retained. Data Subjects are notified without undue delay in simple language with the breach description, risks, measures, contact details and advice.",
        "Write the 72-hour breach runbook with the five report fields, a subject-notification template, and a tested clock from detection to filing.",
        "incident-register",
        "a breach runbook plus an incident register with detection time, filing time, report copy and subject-notification record",
        "the runbook names who files, the register shows detection-to-filing time, and a tabletop test is recorded",
        "security",
        3,
        "process",
        "Article 24 — Notification of Personal Data Breach, paragraphs 1(a)–(e), 2, 3 and 5(a)–(d)",
    ),
    (
        "25",
        "governance_accountability",
        "core",
        "IR Article 25 — Impact assessment: triggers, mandatory elements and re-assessment",
        "A written impact assessment is prepared for: Sensitive Data; collecting, comparing or linking two or more datasets from different sources; large-scale or repetitive processing of data of persons lacking capacity, constant monitoring, newly adopted technologies or automated decisions; and products or services likely to cause serious harm to privacy. It covers: purpose and legal basis; the nature of processing, data types and sources, and recipients; the scope including geographical scope; the context and relationships; necessity and proportionality; the material and moral impact and its likelihood, including psychological, social, physical and financial harm; the mitigations; and the suitability of those mitigations. A copy goes to processors, and a harmful finding requires the cause to be fixed and the assessment re-run.",
        "Run a DPIA for every triggering use case using the eight Article 25(2) elements, share it with processors, and re-run it when a harmful finding appears.",
        "impact-assessment",
        "a DPIA per triggering use case covering all eight elements, with the processor copy and re-assessment date",
        "each trigger has a dated DPIA, the eight elements are present, and the mitigations are tracked to completion",
        "governance",
        5,
        "document",
        "Article 25 — Impact Assessment, paragraphs 1(a)–(d), 2(a)–(h), 3 and 4",
    ),
    (
        "32",
        "governance_accountability",
        "core",
        "IR Article 32 — DPO trigger test, appointment and statutory duties",
        "A DPO is appointed where the Controller is a Public Entity processing at scale, where primary activities require regular and systematic monitoring, or where core activities rest on sensitive data. The DPO may be an executive, employee or external contractor and must: act as the contact with the Competent Authority; supervise impact assessments and audit reporting; enable subject rights; notify breaches; handle subject requests and complaints; maintain the records of processing; and handle violations with corrective action.",
        "Record the DPO trigger test, appoint a named DPO where triggered, and document each of the seven statutory duties with an owner.",
        "ai-governance-policy",
        "a DPO appointment record with the trigger analysis and a duty matrix for the seven Article 30(3) duties",
        "the trigger analysis is dated, the appointee is named with contact details, and every duty has an owner and evidence",
        "governance",
        2,
        "document",
        "Article 32 — Data Protection Officer, paragraphs 1(a)–(c), 2 and 3(a)–(g)",
    ),
    (
        "33",
        "governance_accountability",
        "core",
        "IR Article 33 — Records of processing: content, currency and five-year retention",
        "The Controller keeps written records of processing for the whole processing period and for five years after it ends, keeps them accurate and up to date, and provides them to the Competent Authority on request. The minimum content is: the Controller's name and contact details; DPO information where required; the processing purposes; the categories of Personal Data and Data Subjects; retention periods per category; recipient categories; transfers outside the Kingdom with the legal basis and recipients; and the security measures in place.",
        "Build a RoPA that carries all eight Article 32(5) fields, assign an update trigger, and set retention to processing end plus five years.",
        "data-protection-record",
        "a RoPA with all eight fields per activity, an owner, a last-reviewed date and a five-year retention rule",
        "every processing activity has all eight fields filled, a review inside the policy window, and a retained-until date",
        "governance",
        3,
        "document",
        "Article 33 — Records of Personal Data Processing Activities, paragraphs 1–5(h)",
    ),
    (
        "34",
        "governance_accountability",
        "support",
        "IR Article 34 — National Register of Controllers: determine and act on the registration duty",
        "The Competent Authority issues the rules for registration in the National Register of Controllers, including which Controllers must register. A Controller must determine whether its activities fall inside those rules and, where they do, register and keep the entry current.",
        "Check the current National Register rules against your activities, record the determination, and register if the rules require it.",
        "data-protection-record",
        "a dated registration determination citing the current rules, plus the registration entry where required",
        "the determination is signed, cites the rule version, and a required registration shows as active",
        "legal",
        1,
        "document",
        "Article 34 — National Register of Controllers",
    ),
]

WEIGHT = {"gate": 9, "core": 7, "support": 5}

ARTIFACT_PHRASE_FALLBACK = "a documented record evidencing the control"


def control(code, pillar, weight_class, title, requirement, action, artifact, artifact_en, acceptance, owner, effort, remediation, section):
    return {
        "id": f"PDPLIR-ART-{code}",
        "framework": "pdpl-ir",
        "pack_version": PACK_VERSION,
        "pillar": pillar,
        "title_en": title,
        "requirement_en": requirement,
        "citation": {
            "doc": DOC,
            "section": section,
            "url": URL,
            "retrieved": RETRIEVED,
        },
        "evidence_source": "document",
        "satisfied_by": {"detectors": [], "intake_questions": [], "artifact_types": [artifact]},
        "applicability": {
            "risk_tiers": ["high", "limited", "minimal"],
            "system_kinds": ["ml_model", "llm_api", "agent", "other"],
        },
        "weight": WEIGHT[weight_class],
        "gate": code in GATES,
        "effort_days": effort,
        "remediation_type": remediation,
        "remediation_en": f"Evidence PDPL Implementing Regulation Article {int(code)}: {title.split('— ', 1)[1]}.",
        "action_en": action,
        "artifact_en": artifact_en,
        "acceptance_en": acceptance,
        "owner_role": owner,
        "status": "draft",
    }


pack = {
    "framework": "pdpl-ir",
    "pack_version": PACK_VERSION,
    "name_en": (
        "PDPL Implementing Regulations (2023) — 22 operational controls covering rights handling, "
        "notice, consent, processors, minimisation, disclosure, security, breach, DPIA, DPO and records"
    ),
    "pillars": PILLARS,
    "status": "draft",
    "controls": [control(*row) for row in ROWS],
}

out = Path(__file__).parent / "controls" / "pdpl-ir.json"
out.write_text(json.dumps(pack, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {out} — {len(pack['controls'])} controls")
