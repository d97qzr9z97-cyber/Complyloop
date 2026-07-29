#!/usr/bin/env python3
"""Generate the PDPL-KSA overlay pack (milestone: PDPL-KSA overlay, PLAN.md §0).

Source: knowledge/sources/sdaia/pdpl-english-2023.pdf — the Personal Data
Protection Law, official English text (Royal Decree M/19, 09/02/1443 AH /
16/09/2021 G, amended by Royal Decree M/148, 05/09/1444 AH / 27/03/2023 G).
Read in full (16 pages) and transcribed article-by-article below; every
control cites its exact Article number so an assessor can check it against
the primary text directly.

Why this pack exists: the SDAIA ethics pack's PD.17 ("Did you follow
established protocols... to manage and ensure proper data governance?") is
the only place cross-border data transfer was reachable, and it cites PDPL
only in passing. Article 29 is the actual legal control on transferring
personal data outside the Kingdom — it deserves its own cited control, not a
paraphrase buried inside an unrelated AI-ethics checklist item. This pack
gives PDPL its own home; SDAIA-PD-17 is untouched (it is a different
framework's control, evaluated on its own terms).

Scope note: this pack scores PDPL obligations for the AI systems a
ComplyLoop scan covers (same applicability axes as the SDAIA pack —
risk_tiers × AI system_kinds), not an organization's non-AI data processing
in general. PDPL applies far more broadly than that; a general-purpose PDPL
pack (any personal-data processing, not just AI systems) is future work once
`SystemKind` grows a non-AI axis.

Excluded articles (not client controls): 1-3 (definitions/scope), 6
(consent exceptions — a lawful-basis OPTION, not an obligation), 16 (a
disclosure-restriction sub-rule folded into ART-15's requirement text), 27
(research/statistics exemption — an option, not an obligation), 32
(repealed), 33-34 (regulator licensing/complaints infrastructure), 35-40
(penalties/enforcement — not something a client "does"), 42-43
(administrative/commencement).
"""
import json
from pathlib import Path

PACK_VERSION = "2023.1"
URL = "https://sdaia.gov.sa/en/SDAIA/about/Documents/Personal%20Data%20English%20V2-23April2023-%20Reviewed-.pdf"
DOC = "Personal Data Protection Law (Royal Decree M/19, as amended by M/148, in force 14 Sep 2023)"
RETRIEVED = "2026-07-19"

# Gates cap the score at 49 while open. A gate is the thing an assessor asks
# for FIRST — the score is misleading until it closes (same test as the SDAIA
# pack's PD.3/PD.14).
#   ART-05 (consent / lawful basis): every other obligation in the Law
#     presupposes a lawful basis. Processing without one is not a gap in an
#     otherwise-working programme; it is the programme resting on nothing.
#   ART-29 (cross-border transfer): KSA's signature enforcement area, and the
#     one obligation that cannot be walked back once breached — the data has
#     already left the Kingdom.
# ART-20 (breach notification) was a gate in the first revision and is now
# core-7: it is critical but EVENT-TRIGGERED incident response, not a
# foundation the rest of the programme is built on.
GATES = {"05", "29"}

# Weight criterion (documented so a reviewer checks one rule, not 26 numbers):
#   core (7)    — obligations the Competent Authority supervises directly and
#                 would ask to see evidence of on inspection: rights handling,
#                 notice, security, breach, DPIA, DPO, ROPA, disclosure
#                 grounds, destruction, processor guarantees, and the two
#                 conditional data-category regimes (health, credit).
#   support (5) — principles that are real obligations but are evidenced
#                 THROUGH those artifacts rather than inspected on their own:
#                 purpose limitation, minimization, accuracy, correction
#                 propagation, marketing rules, document copying,
#                 confidentiality.
# Judgement call worth a reviewer's eye: ART-08 (processor due diligence) is
# core rather than support because this pack is scoped to AI systems, and
# essentially every AI system in scope routes personal data through a
# processor (a model API or gateway), so it is effectively unconditional here.

# Articles where a CLEAN scan is not sufficient evidence, so the control also
# carries an intake question (see the SDAIA pack's SCAN_NEEDS_INTAKE note).
# ART-29's detector only spots a foreign-region/gateway residency signal in
# code; the Article also requires a recorded Article 29(2) adequacy assessment
# and a minimum-necessary justification, which no scanner can observe.
SCAN_NEEDS_INTAKE = {"29"}

# Articles whose obligation is gated on an ACTIVITY the client may simply not
# perform — only these may be answered "not applicable" in the intake. Every
# other article binds any controller processing personal data at all, so
# offering N/A there would let a client dismiss consent or security with one
# click and still score full marks.
CONDITIONAL_ARTICLES = {
    "23",  # only if Health Data is processed
    "24",  # only if Credit Data is processed
    "25",  # only if advertising/awareness materials are sent
    "26",  # only if personal data is processed for marketing
    "28",  # only if official documents are copied
}

# Name the activity being disclaimed rather than offering a bare "N/A", so the
# answer is a positive statement of fact a reviewer can challenge.
CONDITIONAL_NA_LABEL = {
    "23": "Not applicable — we do not process Health Data",
    "24": "Not applicable — we do not process Credit Data",
    "25": "Not applicable — we do not send advertising or awareness materials",
    "26": "Not applicable — we do not process personal data for marketing",
    "28": "Not applicable — we do not copy official documents",
}

# --- Artifact-first intake (PLAN §0.5) -------------------------------------
# Same move as the SDAIA pack: ask about the documents a controller holds, not
# once per article. Each article names the artifact that would evidence it, and
# a client declaration resolves the cluster to `partial` (unverified) through
# the DOCUMENT channel — the same channel Phase 2 doc analysis later writes a
# verdict to, so verification can raise it.
#
# The five CONDITIONAL_ARTICLES below are deliberately NOT in here. "Do you
# process Health Data?" is a fact about the business, not a document; no
# artifact can answer it, and the N/A option is the whole point. They stay as
# real questions on the intake channel.
#
# *** AUTHORED, NOT SOURCED *** — the PDPL names no artifacts. Same review
# burden as the weights (§9).
ARTIFACT = {
    "04": "disclosure-notice",       # the five rights, published and operable
    "05": "data-protection-record",  # consent capture + withdrawal
    "07": "data-protection-record",  # no consent-for-service bundling
    "09": "data-protection-record",  # grounds for restricting access requests
    "10": "data-protection-record",  # secondary-use exceptions
    "11": "data-protection-record",  # purpose limitation / minimization audit
    "13": "disclosure-notice",       # collection notice
    "14": "data-protection-record",  # accuracy verification
    "15": "data-protection-record",  # disclosure-ground gate
    "17": "data-protection-record",  # correction propagation downstream
    "20": "incident-register",       # breach notification
    "21": "disclosure-notice",       # published response-time SLA
    "29": "data-protection-record",  # cross-border adequacy basis (also scanned)
    "30": "ai-governance-policy",    # DPO appointment
    "41": "data-protection-record",  # post-termination confidentiality
}

PILLARS = {
    "lawful_basis": "lawful_basis",
    "rights": "data_subject_rights",
    "notice": "transparency_notice",
    "security": "security_breach",
    "governance": "governance_accountability",
    "cross_border": "cross_border_transfer",
    "sensitive": "sensitive_data",
    "marketing": "marketing",
}

# code, pillar_key, weight_class, evidence_source(scan|document|intake),
# requirement_en, action_en, artifact_en_or_None, acceptance_en_or_None,
# owner_role, artifact_type_or_None (document controls), detector_or_None (scan controls)
ROWS = [
    ("04", "rights", "core", "intake",
     "Data Subject rights are honored: to be informed of the legal basis and purpose of collection, to access their Personal Data, to obtain it in a readable format, to request correction/completion/update, and to request destruction (subject to Article 18).",
     "Publish and operationalize the five Article 4 data-subject rights (information, access, portability, correction, destruction) with a real intake channel.",
     None, None, "privacy", None, None),
    ("05", "lawful_basis", "core", "intake",
     "Personal Data is not processed, and its processing purpose is not changed, without the Data Subject's consent (except the Article 6 exceptions); consent can be withdrawn at any time.",
     "Implement a consent-capture and consent-withdrawal mechanism covering every processing purpose, including purpose changes.",
     None, None, "privacy", None, None),
    ("07", "lawful_basis", "support", "intake",
     "Consent is never made a condition of providing a service or benefit unless the service is directly related to the processing for which consent is given.",
     "Review service terms and remove any consent-for-service bundling that is not directly tied to the processing purpose.",
     None, None, "legal", None, None),
    ("08", "governance", "core", "document",
     "Processors are selected only if they provide the necessary guarantees to implement the Law and Regulations, and the Controller monitors their ongoing compliance.",
     "Run due diligence on every processor and put a data-processing agreement in place naming the compliance obligations you monitor.",
     "a processor register with signed data-processing agreements", "every processor has a signed DPA on file and appears in the register; monitoring cadence is documented",
     "legal", "vendor-register", None),
    # Article 9 is permissive about timeframes ("the Controller MAY set time
    # frames") — the response-time obligation is Article 21, which has its own
    # control. What Article 9 actually requires is that any RESTRICTION of
    # access rests on its stated grounds, plus the mandatory Article 16 refusals.
    ("09", "rights", "core", "intake",
     "Access to Personal Data is restricted only on the grounds Article 9 allows (protecting the Data Subject or others from harm, or a Public Entity's security/legal/judicial requirement), and access is refused where Article 16 requires it; any time frame set for exercising access is recorded.",
     "Document the grounds on which an access request may be restricted or refused, and record the time frame you set for exercising access.",
     None, None, "privacy", None, None),
    ("10", "lawful_basis", "support", "intake",
     "Personal Data is collected directly from the Data Subject and processed only for the purpose collected, except under the Article 10 exceptions (consent, public source, legal/judicial basis, vital interest, anonymization, legitimate interest without sensitive data).",
     "Document which Article 10 exception (if any) justifies each secondary collection source or purpose change, and remove any that lack one.",
     None, None, "legal", None, None),
    ("11", "lawful_basis", "support", "intake",
     "Collection purpose is directly tied to the Controller's purposes, methods are direct/clear/secure, content is minimized to what the purpose needs, and data is destroyed without undue delay once no longer necessary.",
     "Audit each data field collected against its stated purpose and delete fields that exceed the minimum necessary; wire destruction into the retention schedule.",
     None, None, "engineering", None, None),
    ("12", "notice", "core", "document",
     "A privacy policy is published and made available to Data Subjects before collection, specifying purpose, data collected, means of processing/storage/destruction, and how to exercise Article 4 rights.",
     "Publish a privacy policy covering purpose, data categories, processing/storage/destruction means, and the rights-exercise process.",
     "a published privacy policy meeting all Article 12 content requirements", "the policy is live and publicly accessible, and a compliance reviewer has checked it against every Article 12 element",
     "legal", "disclosure-notice", None),
    ("13", "notice", "core", "intake",
     "At the point of direct collection, the Data Subject is told: the legal basis, the collection purpose (mandatory vs. optional data), the collector's identity, whether data will be transferred/disclosed/processed outside the Kingdom, the risks of not providing data, and their rights.",
     "Add an Article 13 notice at every direct-collection point covering legal basis, purpose, mandatory-vs-optional fields, cross-border disclosure, and rights.",
     None, None, "product", None, None),
    ("14", "governance", "support", "intake",
     "Personal Data is not processed without sufficient steps to verify its accuracy, completeness, timeliness, and relevance to the collection purpose.",
     "Add a data-accuracy verification step before processing (validation rules, periodic review, or subject-confirmed updates).",
     None, None, "data_science", None, None),
    ("15", "lawful_basis", "core", "intake",
     "Disclosure of Personal Data only occurs on one of the Article 15 lawful grounds (consent, public source, Public Entity security/judicial need, public-health/safety necessity, irreversible de-identification, or legitimate interest without sensitive data) — and never where an Article 16 exclusion applies (national security, foreign relations, criminal proceedings, personal safety, third-party privacy, incapacitated persons' interests, professional obligations, judicial decisions, confidential-source exposure).",
     "Add a disclosure-gate check that records which Article 15 ground applies before any release, and screens against the Article 16 exclusions.",
     None, None, "legal", None, None),
    ("17", "rights", "support", "intake",
     "When Personal Data is corrected, completed, or updated, every other entity the data was transferred to is notified of the amendment.",
     "Add a downstream-notification step that pushes corrections to every recipient the data was previously shared with.",
     None, None, "engineering", None, None),
    ("18", "governance", "core", "document",
     "Personal Data is destroyed without undue delay once no longer necessary for its collection purpose, except where a legal basis or an active judicial matter requires retention — in which case destruction follows the lapse of that period or the case's conclusion.",
     "Write a retention-and-destruction schedule that names the trigger and timeline for every data category, including the two Article 18(2) retention exceptions.",
     "a retention and destruction schedule", "every data category has a named retention trigger, timeline, and destruction method, approved by the data-protection owner",
     "privacy", "data-protection-record", None),
    ("19", "security", "core", "document",
     "All necessary organizational, administrative, and technical measures are implemented to protect Personal Data, including during transfer.",
     "Implement and document the organizational, administrative, and technical security controls protecting personal data at rest and in transit.",
     "a security-measures record covering organizational, administrative, and technical controls", "the record lists concrete controls (not policy language alone) and has been reviewed within the current cycle",
     "security", "data-protection-record", None),
    ("20", "security", "core", "intake",
     "Any breach, damage, or illegal access to Personal Data is reported to the Competent Authority, and to the Data Subject when the breach would damage their data or prejudice their rights/interests.",
     "Stand up a breach-notification process with defined triggers, timelines, and templates for both the Competent Authority and affected Data Subjects.",
     None, None, "security", None, None),
    ("21", "rights", "core", "intake",
     "Data Subject requests under the Law are responded to within the period and method set by the Regulations.",
     "Commit to and publish a response-time SLA for data-subject requests, and track adherence to it.",
     None, None, "privacy", None, None),
    ("22", "governance", "core", "document",
     "An impact assessment of Personal Data processing is conducted for any product or service, based on the nature of the Controller's activity.",
     "Conduct and document a data-protection impact assessment for each product or service that processes personal data.",
     "a completed data-protection impact assessment (DPIA)", "the DPIA covers this product/service, is signed off, and is dated within the current review cycle",
     "privacy", "impact-assessment", None),
    ("23", "sensitive", "core", "intake",
     "If Health Data is processed: access to Health Data (including medical files) is restricted to the minimum number of employees/workers necessary to provide the Health Service, and processing procedures are similarly minimized.",
     "If you process Health Data, restrict access and processing to the minimum staff necessary to deliver the health service; if you do not, record that explicitly.",
     None, None, "security", None, None),
    ("24", "sensitive", "core", "intake",
     "If Credit Data is processed: explicit consent is verified for its collection, purpose change, disclosure, or publishing (per the PDPL and the Credit Information Law), and the Data Subject is notified whenever a disclosure request for their Credit Data is received.",
     "If you process Credit Data, verify explicit consent for every use and notify the subject on each disclosure request; if you do not, record that explicitly.",
     None, None, "legal", None, None),
    ("25", "marketing", "support", "intake",
     "Advertising/awareness materials are not sent via personal communication channels (post, email) without the recipient's prior consent and a clear opt-out mechanism, except Public Entity awareness materials.",
     "Gate marketing sends behind explicit prior consent and provide a working opt-out mechanism in every message.",
     None, None, "product", None, None),
    ("26", "marketing", "support", "intake",
     "Personal Data (excluding Sensitive Data) is processed for marketing purposes only when collected directly from the Data Subject with their consent.",
     "Restrict marketing processing to data collected directly from the subject with explicit consent, and exclude Sensitive Data entirely.",
     None, None, "product", None, None),
    ("28", "sensitive", "support", "intake",
     "Official documents that identify Data Subjects are not copied, except where required by law or requested by a competent public authority under the Regulations.",
     "Add a control that blocks copying identifying official documents unless a named legal basis or competent-authority request is on file.",
     None, None, "legal", None, None),
    ("29", "cross_border", "core", "scan",
     "Personal Data is transferred or disclosed outside the Kingdom only for a permitted purpose (agreement obligation the Kingdom is party to, Kingdom's interests, Data Subject's own agreement, or another Regulations purpose) AND only when the transfer does not prejudice national security or vital interests, the destination provides an adequate level of protection at least equivalent to the PDPL (per Competent Authority assessment), and the transfer is limited to the minimum data necessary. Per Article 29(3) those conditions do not apply in cases of extreme necessity to preserve the life or vital interests of the Data Subject, or to prevent, examine, or treat disease.",
     "Keep inference and data processing within the Kingdom, or route only through destinations with a Competent-Authority-recognized adequate level of protection, and record the Article 29(2) adequacy/necessity basis for any transfer that remains.",
     "an in-Kingdom processing configuration, or a recorded Article 29 adequacy assessment and necessity justification for the transfer", "no personal data leaves the Kingdom without a documented adequacy basis and a minimum-necessary justification; confirmed on re-scan",
     "engineering", None, "data-residency-signal"),
    ("30", "governance", "core", "intake",
     "A personal data protection officer (or officers) is appointed where the Regulations require it, with responsibilities set per the Law; the Controller cooperates with the Competent Authority's supervision.",
     "Appoint a personal data protection officer (or confirm none is required under the Regulations) and name their responsibilities.",
     None, None, "governance", None, None),
    ("31", "governance", "core", "document",
     "Records of Personal Data processing activities are maintained, containing at minimum: Controller contact details, processing purpose, categories of Data Subjects, any entity data is disclosed to, whether data is/will be transferred or disclosed outside the Kingdom, and the expected retention period.",
     "Maintain a record of processing activities (ROPA) covering every Article 31 required field for each processing activity.",
     "a record of processing activities (ROPA) with all six Article 31 fields per activity", "the ROPA is current, covers every processing activity, and is available on request",
     "privacy", "data-protection-record", None),
    ("41", "security", "support", "intake",
     "Anyone who processes Personal Data protects its confidentiality, including after their occupational or contractual relationship ends.",
     "Add a post-termination confidentiality obligation to employment and contractor agreements covering personal data handled during the engagement.",
     None, None, "legal", None, None),
]

# Short, human-readable topic per article — title_en is "Article N — <topic>",
# kept distinct from both the full requirement_en and the imperative action_en
# so a reader (and the gate banner, which prints title_en) sees a clean label.
TOPIC = {
    "04": "Data subject rights",
    "05": "Consent and its withdrawal",
    "07": "Consent must not be bundled with service",
    "08": "Processor due diligence",
    "09": "Access-request handling",
    "10": "Purpose limitation on collection",
    "11": "Data minimization and destruction",
    "12": "Published privacy policy",
    "13": "Notice at the point of collection",
    "14": "Data accuracy verification",
    "15": "Lawful grounds for disclosure",
    "17": "Notify recipients of corrections",
    "18": "Retention and destruction",
    "19": "Security measures",
    "20": "Breach notification",
    "21": "Response time for data-subject requests",
    "22": "Data-protection impact assessment",
    "23": "Health data — minimum access",
    "24": "Credit data — consent and disclosure notice",
    "25": "Marketing communications consent and opt-out",
    "26": "Marketing processing lawful basis",
    "28": "Copying of official documents",
    "29": "Cross-border data transfer",
    "30": "Data protection officer",
    "31": "Records of processing activities",
    "41": "Ongoing confidentiality obligation",
}

# Gate weight is derived from GATES, never restated per row — the first
# revision carried "gate" as a row-level weight class too, so demoting a gate
# in one place silently left the 9-weight behind in the other.
GATE_WEIGHT = 9
WEIGHT = {"core": 7, "support": 5}
EFFORT = {"scan": 5.0, "document": 3.0, "intake": 2.0}
REMEDIATION = {"scan": "code", "document": "document", "intake": "process"}


def acceptance_for(source, binding_note=""):
    base = {
        "scan": "the detector no longer fires on a re-scan and the change is covered by a test",
        "document": "the artifact exists, is approved by its owner, and is dated within the current review cycle",
        "intake": "the process is documented, an owner is named, and recent evidence (logs, minutes, or records) is attached",
    }[source]
    return base + binding_note


def control(article, pillar_key, weight_class, source, requirement, action,
            artifact_en, acceptance_en, owner_role, artifact_type, detector):
    cid = f"PDPL-ART-{article}"
    gate = article in GATES
    weight = GATE_WEIGHT if gate else WEIGHT[weight_class]
    artifact_types = [artifact_type] if artifact_type else ([ARTIFACT[article]] if article in ARTIFACT else [])
    detectors = [detector] if detector else []
    qid = f"Q-ART-{article}"
    # Only the activity-gated articles keep a question — see the ARTIFACT note.
    asks_question = article in CONDITIONAL_ARTICLES
    if not artifact_types and not asks_question and not detectors:
        raise SystemExit(f"Article {article} has no evidence channel at all")
    if artifact_types and asks_question:
        raise SystemExit(f"Article {article} declares both an artifact and an activity question — "
                         "the worst-across rule would let the artifact veto a legitimate N/A")
    # `evidence_source` is a label only (§0.3.3); the worst state across every
    # declared channel is what scores. Remediation stays on the original class.
    remediation = source
    source = "document" if artifact_types else "intake" if asks_question else "scan"
    return {
        "id": cid,
        "framework": "pdpl-ksa",
        "pack_version": PACK_VERSION,
        "pillar": PILLARS[pillar_key],
        # No `third_party_binding`: that field is specifically SDAIA Annexure
        # C's "Binding for Third-party" table column (a government-tender
        # gate). The PDPL law has no equivalent explicit column, and marking
        # every article "binding" would be an unsourced claim — omit rather
        # than fabricate. The report's binding-priority view simply does not
        # render for this pack, which is the honest outcome.
        "title_en": f"Article {int(article)} — {TOPIC[article]}",
        "requirement_en": requirement,
        "citation": {
            "doc": DOC,
            "section": f"Article {int(article)}",
            "url": URL,
            "retrieved": RETRIEVED,
        },
        "evidence_source": source,
        "satisfied_by": {
            "detectors": detectors,
            # Hybrids carry BOTH a detector and a question: scoring takes the
            # worst state across every declared channel (see SCAN_NEEDS_INTAKE).
            "intake_questions": [qid] if asks_question else [],
            "artifact_types": artifact_types,
        },
        "applicability": {
            "risk_tiers": ["high", "limited", "minimal"],
            "system_kinds": ["ml_model", "llm_api", "agent", "other"],
        },
        "weight": weight,
        "gate": gate,
        "effort_days": EFFORT[remediation],
        "remediation_type": REMEDIATION[remediation],
        "remediation_en": f"Evidence PDPL Article {int(article)}: {requirement}",
        "action_en": action,
        "artifact_en": artifact_en if artifact_en else "a documented process or record evidencing the control",
        "acceptance_en": acceptance_en if acceptance_en else acceptance_for(remediation),
        "owner_role": owner_role,
        "status": "draft",
    }


pack = {
    "framework": "pdpl-ksa",
    "pack_version": PACK_VERSION,
    "name_en": "Personal Data Protection Law (KSA) — controller obligations overlay",
    "pillars": sorted(set(PILLARS.values())),
    "status": "draft",
    "controls": [control(*row) for row in ROWS],
}

out = Path(__file__).parent / "controls" / "pdpl-ksa.json"
out.write_text(json.dumps(pack, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {out} — {len(pack['controls'])} controls")

# --- intake definition, generated from the same source so the two cannot drift ---
sections_map = {}
for c in pack["controls"]:
    # Driven by the presence of a question, not evidence_source, so the
    # hybrid scan+intake control (ART-29) gets its question generated too.
    if not c["satisfied_by"]["intake_questions"]:
        continue
    article = c["id"].rsplit("-", 1)[1]
    help_en = f"PDPL · {c['citation']['section']}"
    if c["satisfied_by"]["detectors"]:
        help_en += " · also scanned — a code finding can fail this independently of your answer"
    # A self-declared practice is a claim, not evidence: "yes" resolves to
    # `partial` exactly as a self-declared document does (§0.5 item 3). Only
    # the N/A is `satisfied`, because "we do not process Health Data" is a
    # scoping FACT with nothing left to verify, not an evidence claim.
    options = [
        {"value": "yes", "label_en": "Yes — in place and evidenced", "state": "partial"},
    ]
    # Only activity-gated articles may be dismissed as not applicable. Offering
    # N/A on a universal obligation (consent, security, rights) would let a
    # client clear it in one click with no justification.
    if article in CONDITIONAL_ARTICLES:
        options.append({
            "value": "na",
            "label_en": CONDITIONAL_NA_LABEL[article],
            "state": "satisfied",
        })
    options += [
        {"value": "partial", "label_en": "Partially — started, or in place but not evidenced", "state": "partial"},
        {"value": "no", "label_en": "No", "state": "open"},
    ]
    question = {
        "id": c["satisfied_by"]["intake_questions"][0],
        "type": "select",
        "text_en": c["requirement_en"],
        "help_en": help_en,
        "control_refs": [c["id"]],
    }
    question["options"] = options
    sections_map.setdefault("S-ART", []).append(question)

intake = {
    "intake": "pdpl-ksa-intake",
    "version": PACK_VERSION,
    "framework": "pdpl-ksa",
    "title_en": "PDPL-KSA self-assessment — controller obligations the scanner cannot evidence",
    "sections": [
        {"id": "S-ART", "title_en": "Personal Data Protection Law — controller obligations", "questions": qs}
        for _s, qs in sections_map.items()
    ],
}
intake_out = Path(__file__).parent.parent.parent / "intake" / "definitions" / "pdpl-ksa-intake.json"
intake_out.write_text(json.dumps(intake, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {intake_out} — {len(sections_map.get('S-ART', []))} questions")
