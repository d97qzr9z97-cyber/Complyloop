#!/usr/bin/env python3
"""Generate the SDAIA checklist pack from Annexure C (milestone 1.3b).

Source: knowledge/sources/sdaia/ai-ethics-principles-v2.pdf, "Annexure C: AI
Ethics Checklist", pages 41-48. Transcribed from the rendered tables — the
PDF's column offsets shift between pages, so text extraction produced wrong
principle/binding attribution and silently dropped the entire PID phase.
Re-verify against the PDF pages, not against pdftotext, when updating.

The `Binding for Third-party` column is carried through to every control: it is
the filter that matters for vendors bidding on government AI work.
"""
import json
from pathlib import Path

PACK_VERSION = "2025.2"
URL = "https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf"
DOC = "SDAIA AI Ethics Principles (2025 edition)"
RETRIEVED = "2026-07-19"

PHASES = {
    "PD": ("plan_design", "Phase 1: Plan & Design"),
    "PID": ("prepare_input_data", "Phase 2: Prepare Input Data"),
    "BV": ("build_validate", "Phase 3: Build & Validate"),
    "DM": ("deploy_monitor", "Phase 4: Deploy & Monitor"),
}

PILLAR = {
    "Accountability & Responsibility": "accountability",
    "Fairness": "fairness",
    "Humanity": "humanity",
    "Privacy & Security": "privacy_security",
    "Reliability & Safety": "reliability_safety",
    "Social & Environmental Benefits": "social_benefit",
    "Transparency & Explainability": "transparency",
}

A_R = "Accountability & Responsibility"
FAI = "Fairness"
HUM = "Humanity"
PS = "Privacy & Security"
RS = "Reliability & Safety"
SEB = "Social & Environmental Benefits"
TE = "Transparency & Explainability"

# (code, binding_for_third_party, principle, question verbatim)
Q = [
 ("PD.1", True, A_R, "Did you design the appropriate level of human oversight for the AI system and use case?"),
 ("PD.2", True, A_R, "Does your AI system design prevent overconfidence in or overreliance on the AI system with necessary human intervention mechanisms?"),
 ("PD.3", False, A_R, "Did you define human oversight processes with the appropriate KPIs and assign responsibility to the relevant parties?"),
 ("PD.4", False, A_R, "Did you design an operation and governance strategy to abort or intervene in the system when the system doesn't work in an intended way?"),
 ("PD.5", True, A_R, "Did you consider the liability and Data Subject protection requirements and take them into account?"),
 ("PD.6", False, A_R, "Did you define thresholds of the KPIs and did you put governance procedures or autonomous actions in place to trigger alternative/fallback plans?"),
 ("PD.7", False, A_R, "Did you provide training and education to help develop accountability practices?"),
 ("PD.8", False, A_R, "Did you ensure that the AI Ethics Governance structure is compliant with the proposed governance mechanism in the National AI Ethics Policy?"),
 ("PD.9", False, A_R, "Did you ensure that the AI Ethics Governance structure includes internal or external audit mechanisms?"),
 ("PD.10", True, FAI, "Did you establish a strategy or a set of procedures to avoid creating or reinforcing unfair bias in the AI system, covering both input data as well as for the algorithm design?"),
 ("PD.11", False, FAI, "Did you identify sensitive personal data attributes relating to persons or groups that are systematically or historically disadvantaged? If so, the permissible limit that makes the assessment fair or unfair must be determined."),
 ("PD.12", False, FAI, "Did you define fairness assessment KPIs?"),
 ("PD.13", False, FAI, "Did you consider a mechanism to include the participation of different stakeholders in the AI system's development and use?"),
 ("PD.14", True, HUM, "Did you conduct an impact analysis on how the AI system affects fundamental human rights and cultural values? Did you list any potential negative effects on fundamental human rights and cultural values and the solutions or recovery mechanisms?"),
 ("PD.15", True, HUM, "Did you put measures in place to ensure that the AI system does not lead to people being deceived or unjustifiably impaired in their freedom of choice?"),
 ("PD.16", True, PS, "Did you align your AI system with relevant standards or policies (for example, ISO, IEEE, Data Privacy Law) or widely adopted protocols for daily data management and governance?"),
 ("PD.17", True, PS, "Did you follow established protocols, processes, and procedures to manage and ensure proper data governance? Did you ensure that National Data Management and Personal Data Protection Standards are followed?"),
 ("PD.18", True, PS, "Did you ensure that data access control meets security, privacy, and compliance requirements? Did you design a log mechanism for audit and debug purposes?"),
 ("PD.19", False, RS, "Did you design a risk management strategy for your AI system? Did you include risk tiers, KPIs, risk assessment, and mitigation procedures?"),
 ("PD.20", True, RS, "Did you assess whether there is a likelihood that the AI system may cause damage or harm to users or third parties? Did you assess the potential damage, impacted audience, and severity?"),
 ("PD.21", True, RS, "Did you assess whether there is a likelihood that the AI system may unintentionally give wrong results or inaccurate predictions, fail or feed societal biases?"),
 ("PD.22", True, SEB, "Did you consider the potential impact or safety risk to the environment, living creatures, or society in addition to the Data Subjects?"),
 ("PD.23", True, TE, "Did you assess whether the system's business model is aligned with the organization's vision and mission as well as the code of conduct?"),
 ("PD.24", True, TE, "Did you design an interpretable AI system where the data, algorithms, outcomes, and decisions are transparent and explainable to the related parties?"),
 ("PD.25", True, TE, "Did you design User Experience with human psychology in mind to avoid the risk of confusion, confirmation bias, or cognitive fatigue?"),
 ("PD.26", True, FAI, "Was there any trade off assumption?"),
 ("PD.27", True, PS, "Have you established a measurement or assessment mechanism for privacy impact?"),
 ("PD.28", True, HUM, "Has the data management approach been reviewed based on human-centric values and according to data regulations within the KSA?"),

 ("PID.1", True, PS, "Is there an established mechanism that flags issues related to data privacy or protection in the process of data collection and processing?"),
 ("PID.2", False, PS, "Has the data been reviewed in terms of scope and categorization?"),
 ("PID.3", False, PS, "Has the data been reviewed to check if personal data is evident within the dataset? Is there an established mechanism that allows the AI model to train without or with minimal use of personal or sensitive data?"),
 ("PID.4", True, PS, "Is there an established mechanism that controls the usage of personal data (such as valid consent and the possibility to revoke, when applicable)?"),
 ("PID.5", True, PS, "Are there processes to ensure that AI systems are secure and keep information safe, confidential, and private, as well as the integrity of the processed information even under hostile or adversarial conditions?"),
 ("PID.6", False, PS, "Has the quality and source of the acquired data been assessed through set processes?"),
 ("PID.7", False, TE, "Has there been an assessment on whether an analysis can be performed post training and testing the data?"),
 ("PID.8", False, FAI, "Has diversity and inclusion of the dataset at hand been considered or reviewed?"),
 ("PID.9", False, A_R, "Is there an established mechanism that measures whether the integrity, quality, and accuracy of data collection and its sources have been evaluated and data is up to date?"),
 ("PID.10", True, FAI, "Has an analysis process been developed for the proxies of the sensitive features?"),
 ("PID.11", True, HUM, "Has the team evaluated the classification, processing, and access to data to ensure that it has been properly acquired?"),
 ("PID.12", True, HUM, "Have the data and AI models been validated to include respect for human rights, values, and cultural preferences in the Kingdom of Saudi Arabia?"),
 ("PID.13", True, SEB, "Did you classify the data using SDAIA recommendations? If you use other standards, please mention them."),
 ("PID.14", True, RS, "Are there appropriate procedures to measure the quality, accuracy, relevance, and credibility of a data sample when dealing with data sets for an AI model?"),

 ("BV.1", True, RS, "Has the behavior of the system been tested against unexpected situations and environments? Is there a defined fallback plan if the AI model encounters adversarial attacks or other unexpected situations? Have the fallback plans been tested and confirmed?"),
 ("BV.2", True, RS, "Are there defined processes that outline procedures to describe actions to be taken when an AI system fails in different contexts? Have the processes been tested?"),
 ("BV.3", True, RS, "Are there defined processes that outline procedures to describe when an AI system fails in different contexts? Have the processes been tested?"),
 ("BV.4", True, RS, "Is there an established mechanism of communication to assure the end-users of the system's reliability?"),
 ("BV.5", False, TE, "Are there clear and understandable definitions explaining why the outcomes of the AI system took a certain decision?"),
 ("BV.6", False, TE, "Has the model been built in a simple and interpretable manner?"),
 ("BV.7", False, TE, "Has an examination of the AI model's interpretability been successfully completed after the model's training?"),
 ("BV.8", False, FAI, "Has there been a research exercise done relating to the use of available technical tools to be able to improve the understanding of the data, model, and its performance?"),
 ("BV.9", False, FAI, "Are there established processes and quantitative analysis to test and monitor for potential biases and the overall fairness of the system during the development of the system? Are there mechanisms in place to protect any individuals or groups who might be disproportionately affected by negative implications?"),
 ("BV.10", False, SEB, "Are there any established mechanisms that assess whether the AI system encourages humans to develop attachment and empathy towards the system? Are there mechanisms that ensure that the AI systems' social interaction is simulated and that it has no capacity for 'feelings'?"),
 ("BV.11", True, A_R, "Have the stakeholders approved the successful tests and validated rounds of user acceptance testing prior to the production of AI models?"),
 ("BV.12", True, FAI, "Did you use any sensitive data/attributes in the model? If so, justify the use of sensitive personal data attributes or their proxies?"),
 ("BV.13", True, HUM, "Are there AI approaches and algorithms that allow and facilitate decision-making alignment with human rights and KSA's cultural values?"),

 ("DM.1", True, A_R, "In case of a chatbot or other communication systems, are the end-users aware that they are interacting with a non-human correspondent?"),
 ("DM.2", True, PS, "Has the team assessed the AI system's vulnerabilities to potential attacks, revelation of sensitive data, or breaking the confidentiality?"),
 ("DM.3", False, A_R, "Are there mechanisms to measure if the system is producing an unacceptable amount of inaccurate predictions?"),
 ("DM.4", False, RS, "Is there a set strategy in place to monitor and measure if the AI system is meeting the goals, purposes, and intended applications?"),
 ("DM.5", False, PS, "Are the persons who are accessing the data qualified with the necessary competences to understand the details of data protection requirements?"),
 ("DM.6", False, TE, "Are there mechanisms in place to assess the level of influence the AI system may have on end-users' decision-making?"),
 ("DM.7", False, TE, "Is there a process set in place, which is clear and explainable, to inform end-users of the reasons, criteria, and benefits behind the outcomes and results of the AI system? Are there clear steps of communication on how and to whom issues can be raised?"),
 ("DM.8", True, TE, "Is there a process set in place to collect and consider the end-users' feedback and adopt it into the system?"),
 ("DM.9", True, FAI, "Are there established processes and quantitative analysis to monitor biases and the overall fairness of the system during the deployment of the system?"),
 ("DM.10", False, FAI, "In the case of variability, did you establish a measurement or assessment mechanism of the potential impact of such variability on fundamental rights?"),
 ("DM.11", False, FAI, "Are there established mechanisms to ensure fairness in your AI systems?"),
 ("DM.12", False, FAI, "Is the information about the AI system accessible to end-users of assistive technologies?"),
 ("DM.13", True, SEB, "Are there established mechanisms to measure the social and environmental impact of the AI system's deployment and use?"),
 ("DM.14", True, A_R, "Are there established mechanisms to ensure the application of fundamental human rights?"),
 ("DM.15", True, A_R, "Are there established processes for third parties or workers to report potential vulnerabilities, risks, or biases in the AI system?"),
 ("DM.16", False, A_R, "Are there established mechanisms to demonstrate your compliance with the principles set out in this document?"),
 ("DM.17", True, A_R, "Are there established mechanisms that allow for redress in case of the occurrence of any harm or adverse impact?"),
 ("DM.18", True, A_R, "Are there established mechanisms that provide information to end-users/third parties about opportunities for redress?"),
 ("DM.19", True, PS, "Are there continuous monitoring techniques to ensure that the AI system maintains privacy and security?"),
 ("DM.20", True, HUM, "Are there periodic assessments of the deployed artificial intelligence systems to ensure the implementation of fundamental human rights and cultural values of the Kingdom?"),
]

# Controls the scanner can evidence directly. Everything else is intake or document.
SCAN = {
    "PD.2": ["no-human-checkpoint"],
    "PD.4": ["no-kill-switch"],
    "PD.17": ["data-residency-signal"],
    "PD.18": ["unlogged-model-call"],
    "PID.3": ["pii-in-prompt"],
    "BV.1": ["no-eval-tests"],
    "BV.11": ["unpinned-model"],
    "BV.12": ["pii-in-prompt"],
    "DM.1": ["missing-disclosure"],
}

# Controls whose natural evidence is a written artifact.
DOCUMENT = {
    "PD.3": ["ai-governance-policy"],
    "PD.7": ["training-record"],
    "PD.8": ["ai-governance-policy"],
    "PD.14": ["impact-assessment"],
    "PD.19": ["impact-assessment"],
    "PD.20": ["impact-assessment"],
    "PD.27": ["data-protection-record"],
    "PID.13": ["ai-system-inventory"],
    "BV.9": ["testing-record"],
    "DM.9": ["testing-record"],
    "DM.15": ["incident-register"],
    "DM.16": ["ai-system-inventory"],
    "DM.17": ["incident-register"],
}

# Gates cap the score at 49 while open. Deliberately few: the two foundations an
# assessor asks for first — who is accountable, and was impact assessed.
GATES = {"PD.3", "PD.14"}

# High-risk-only controls. Everything else applies at every tier.
HIGH_ONLY = {"PD.14", "PD.19", "PD.20", "PD.21", "PD.27"}

EFFORT = {"scan": 5.0, "document": 3.0, "intake": 2.0}
REMEDIATION = {"scan": "code", "document": "document", "intake": "process"}


def control(code, binding, principle, question):
    prefix, num = code.split(".")
    stage, phase_label = PHASES[prefix]
    source = "scan" if code in SCAN else "document" if code in DOCUMENT else "intake"
    qid = f"Q-{prefix}-{int(num):02d}"

    weight = 9 if code in GATES else 7 if binding else 5
    return {
        "id": f"SDAIA-{prefix}-{int(num):02d}",
        "framework": "sdaia-ethics",
        "pack_version": PACK_VERSION,
        "pillar": PILLAR[principle],
        "lifecycle_stage": stage,
        "third_party_binding": binding,
        # SDAIA's own wording is kept verbatim: an assessor reading the report
        # sees the question they will be asked, not our paraphrase of it.
        "title_en": question if len(question) <= 120 else question[:117].rsplit(" ", 1)[0] + "...",
        "requirement_en": question,
        "citation": {
            "doc": DOC,
            "section": f"Annexure C: AI Ethics Checklist, AI System Lifecycle {phase_label}, question {code} (Principles column: {principle}; Binding for Third-party: {'Yes' if binding else 'No'})",
            "url": URL,
            "retrieved": RETRIEVED,
        },
        "evidence_source": source,
        "satisfied_by": {
            "detectors": SCAN.get(code, []),
            "intake_questions": [qid] if source == "intake" else [],
            "artifact_types": DOCUMENT.get(code, []),
        },
        "applicability": {
            "risk_tiers": ["high"] if code in HIGH_ONLY else ["high", "limited", "minimal"],
            "system_kinds": ["ml_model", "llm_api", "agent", "other"],
        },
        "weight": weight,
        "gate": code in GATES,
        "effort_days": EFFORT[source],
        "remediation_type": REMEDIATION[source],
        "remediation_en": f"Evidence SDAIA checklist question {code}: {question}",
        "status": "draft",
    }


pack = {
    "framework": "sdaia-ethics",
    "pack_version": PACK_VERSION,
    "name_en": "SDAIA AI Ethics Principles (2025) — Annexure C checklist, all 75 questions across the 4 lifecycle phases",
    "pillars": ["fairness", "privacy_security", "humanity", "social_benefit", "transparency", "accountability", "reliability_safety"],
    "status": "draft",
    "controls": [control(*q) for q in Q],
}

out = Path(__file__).parent / "controls" / "sdaia-ethics.json"
out.write_text(json.dumps(pack, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {out} — {len(pack['controls'])} controls")

# --- intake definition, generated from the same source so the two cannot drift ---
SECTION_TITLES = {
    "plan_design": "Phase 1 — Plan & Design",
    "prepare_input_data": "Phase 2 — Prepare Input Data",
    "build_validate": "Phase 3 — Build & Validate",
    "deploy_monitor": "Phase 4 — Deploy & Monitor",
}
SECTION_ID = {"plan_design": "S-PD", "prepare_input_data": "S-PID",
              "build_validate": "S-BV", "deploy_monitor": "S-DM"}

sections = {}
for c in pack["controls"]:
    if c["evidence_source"] != "intake":
        continue
    stage = c["lifecycle_stage"]
    sections.setdefault(stage, []).append({
        "id": c["satisfied_by"]["intake_questions"][0],
        "type": "select",
        "text_en": c["requirement_en"],
        "help_en": f"SDAIA Annexure C · {c['citation']['section'].split('question ')[1].split(' ')[0]}"
                   + (" · binding for third parties" if c["third_party_binding"] else ""),
        "control_refs": [c["id"]],
        "options": [
            {"value": "yes", "label_en": "Yes — in place and evidenced", "state": "satisfied"},
            {"value": "partial", "label_en": "Partially — started, or in place but not evidenced", "state": "partial"},
            {"value": "no", "label_en": "No", "state": "open"},
        ],
    })

intake = {
    "intake": "sdaia-intake",
    "version": PACK_VERSION,
    "framework": "sdaia-ethics",
    "title_en": "SDAIA AI Ethics self-assessment (Annexure C) — questions the scanner cannot evidence",
    "sections": [
        {"id": SECTION_ID[s], "title_en": SECTION_TITLES[s], "questions": qs}
        for s, qs in sections.items()
    ],
}
intake_out = Path(__file__).parent.parent.parent / "intake" / "definitions" / "sdaia-intake.json"
intake_out.write_text(json.dumps(intake, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {intake_out} — {sum(len(s['questions']) for s in intake['sections'])} questions")
