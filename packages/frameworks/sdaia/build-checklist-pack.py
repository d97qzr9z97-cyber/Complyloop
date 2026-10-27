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

# Scan controls where a CLEAN detector is not sufficient evidence, so the
# control also carries an intake question. The detector can still fail the
# control outright (a fired detector is a confirmed gap, no questionnaire
# needed); silence merely leaves it unassessed until the client answers.
#
# Criterion for staying pure-scan: the source question names the exact
# mechanism the detector inspects, so detector silence really does answer it —
#   PD.2  "necessary human intervention mechanisms"  -> no-human-checkpoint
#   PD.4  "abort or intervene in the system"         -> no-kill-switch
#   PD.18 "design a log mechanism for audit"         -> unlogged-model-call
#   DM.1  "are the end-users aware ... non-human"    -> missing-disclosure
#
# The five below ask about review, approval, or analysis PROCESSES that no
# scanner observes; crediting them on detector silence over-credits the client
# (§8 precision rule — a false "you are covered" is worse than a false finding):
#   PD.17 asks about National Data Management + PDP standards generally; the
#         detector only spots a foreign-region/gateway residency signal.
#   BV.1  asks whether behaviour was tested against adversarial conditions AND
#         the fallback plan tested; the detector only finds eval-ish test files.
#   BV.11 asks for stakeholder UAT sign-off before production; the detector
#         only sees whether model ids are version-pinned.
#   PID.3 asks whether the dataset was reviewed for personal data and whether
#         training minimizes it; the detector only inspects prompt text.
#   BV.12 asks for justification of sensitive attributes used in the MODEL;
#         the detector only inspects prompt text.
SCAN_NEEDS_INTAKE = {"PD.17", "BV.1", "BV.11", "PID.3", "BV.12"}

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

# --- Artifact-first intake (PLAN §0.5) -------------------------------------
# Asking one question per control means 58 questions, which is where people
# quit. Clients do not hold 58 separate answers — they hold a handful of
# documents, and each document evidences a cluster of controls. So the
# questionnaire asks about ARTIFACTS, and every control names the artifact that
# would evidence it.
#
# Consequence for scoring: a control's evidence channel is the document
# channel, not a per-control intake answer. A client declaring "we have an
# impact assessment" resolves the whole cluster to `partial` (half weight,
# flagged unverified — §0.5 item 3); only a human or Phase 2 doc analysis
# writing `satisfied` to the same channel lifts it. Claim and verdict share a
# channel deliberately: scoring takes the WORST state across channels, so a
# claim recorded in a different channel would cap the control forever and
# verification could never raise it.
#
# *** THIS MAPPING IS A COMPLIANCE JUDGEMENT AND IS NOT IN THE SOURCE. ***
# Annexure C names no artifacts. Each assignment below answers "if an assessor
# asked you to prove this question, what would you hand them?" — defensible,
# but authored here, not transcribed. It carries the same review burden as the
# weights (§9). The clustering also means ONE answer moves many controls:
# impact-assessment alone carries ~20 of the 75, so a single keystroke is
# load-bearing. The report itemizes which controls each answer moved so a
# reviewer can challenge the claim and see everything it touched.
ARTIFACT = {
    # Plan & Design
    "PD.1": "human-oversight-procedure", "PD.3": "ai-governance-policy",
    "PD.5": "data-protection-record", "PD.6": "ai-governance-policy",
    "PD.7": "training-record", "PD.8": "ai-governance-policy",
    "PD.9": "ai-governance-policy", "PD.10": "impact-assessment",
    "PD.11": "impact-assessment", "PD.12": "impact-assessment",
    "PD.13": "ai-governance-policy", "PD.14": "impact-assessment",
    "PD.15": "impact-assessment", "PD.16": "data-protection-record",
    "PD.17": "data-protection-record", "PD.19": "impact-assessment",
    "PD.20": "impact-assessment", "PD.21": "impact-assessment",
    "PD.22": "impact-assessment", "PD.23": "ai-governance-policy",
    "PD.24": "ai-system-inventory", "PD.25": "disclosure-notice",
    "PD.26": "impact-assessment", "PD.27": "data-protection-record",
    "PD.28": "data-protection-record",
    # Prepare Input Data
    "PID.1": "data-protection-record", "PID.2": "data-protection-record",
    "PID.3": "data-protection-record", "PID.4": "data-protection-record",
    "PID.5": "data-protection-record", "PID.6": "testing-record",
    "PID.7": "testing-record", "PID.8": "impact-assessment",
    "PID.9": "testing-record", "PID.10": "impact-assessment",
    "PID.11": "data-protection-record", "PID.12": "impact-assessment",
    "PID.13": "ai-system-inventory", "PID.14": "testing-record",
    # Build & Validate
    "BV.1": "testing-record", "BV.2": "incident-register",
    "BV.3": "incident-register", "BV.4": "disclosure-notice",
    "BV.5": "ai-system-inventory", "BV.6": "ai-system-inventory",
    "BV.7": "testing-record", "BV.8": "testing-record",
    "BV.9": "testing-record", "BV.10": "impact-assessment",
    "BV.11": "testing-record", "BV.12": "impact-assessment",
    "BV.13": "impact-assessment",
    # Deploy & Monitor
    "DM.2": "impact-assessment", "DM.3": "testing-record",
    "DM.4": "testing-record", "DM.5": "training-record",
    "DM.6": "impact-assessment", "DM.7": "disclosure-notice",
    "DM.8": "incident-register", "DM.9": "testing-record",
    "DM.10": "impact-assessment", "DM.11": "testing-record",
    "DM.12": "disclosure-notice", "DM.13": "impact-assessment",
    "DM.14": "impact-assessment", "DM.15": "incident-register",
    "DM.16": "ai-system-inventory", "DM.17": "incident-register",
    "DM.18": "disclosure-notice", "DM.19": "data-protection-record",
    "DM.20": "impact-assessment",
}

# The four pure-scan controls are evidenced by detector silence alone and get
# no artifact: PD.2 (human intervention), PD.4 (abort path), PD.18 (audit log),
# DM.1 (end-user disclosure). See the SCAN_NEEDS_INTAKE note for the criterion.
SCAN_ONLY = set(SCAN) - SCAN_NEEDS_INTAKE

# Gates cap the score at 49 while open. Deliberately few: the two foundations an
# assessor asks for first — who is accountable, and was impact assessed.
GATES = {"PD.3", "PD.14"}

# NOTE: an earlier revision restricted PD.14/19/20/21/27 to the "high" risk tier.
# That was proportionality invented on SDAIA's behalf — Annexure C has no risk-
# tier column, and every one of its 75 questions is addressed to the entity
# building the AI system regardless of tier. It also produced an incoherence:
# PD.14 was simultaneously the pack's joint-most-important control (a gate) and
# skippable for two of the three tiers. All controls now apply at every tier.
# The applicability machinery stays in the schema — if the official SDAIA
# self-assessment tool turns out to scope questions by tier, that is where the
# real mapping lands (founder task, §2.1).

EFFORT = {"scan": 5.0, "document": 3.0, "intake": 2.0}
REMEDIATION = {"scan": "code", "document": "document", "intake": "process"}

# --- Client-facing remediation content (milestone: report actionability) -----
# The report's biggest weakness was that every "action" was the SDAIA question
# restated. Each control now carries an imperative action, the concrete artifact
# that closes it, the acceptance criteria an assessor would accept, and the team
# that usually owns it. ACTION is authored for all 75; EVIDENCE overrides the
# artifact/acceptance for the scan + document controls (the ones clients hit
# first as confirmed gaps and gates). Intake controls derive artifact/acceptance.

ACTION = {
 "PD.1": "Design the level of human oversight appropriate to this system and use case, and document where a human can intervene.",
 "PD.2": "Add human-intervention mechanisms that prevent overconfidence in or overreliance on the AI system.",
 "PD.3": "Define human-oversight processes with named KPIs and assign responsibility for each to a specific role.",
 "PD.4": "Build an abort/override path (kill switch or feature flag) that lets an operator stop the system when it misbehaves.",
 "PD.5": "Assess the liability and Data-Subject-protection obligations for this system and record how each is met.",
 "PD.6": "Set KPI thresholds and define the governance triggers or automated fallbacks that fire when they are breached.",
 "PD.7": "Provide accountability training to the teams building and operating the system, and keep attendance records.",
 "PD.8": "Align the AI governance structure with the National AI Ethics Policy's governance mechanism.",
 "PD.9": "Add internal or external audit mechanisms to the AI governance structure.",
 "PD.10": "Establish procedures that prevent unfair bias in both the input data and the algorithm design.",
 "PD.11": "Identify sensitive attributes for historically disadvantaged groups and set the fairness threshold for each.",
 "PD.12": "Define fairness-assessment KPIs for the system.",
 "PD.13": "Set up a mechanism for diverse stakeholders to participate in the system's development and use.",
 "PD.14": "Conduct a human-rights and cultural-values impact assessment, listing negative effects and their mitigations.",
 "PD.15": "Put measures in place so the system does not deceive users or unjustifiably impair their freedom of choice.",
 "PD.16": "Align the system with the relevant standards and policies (ISO, IEEE, PDPL) for data management and governance.",
 "PD.17": "Keep inference within KSA data-residency requirements and follow the National Data Management and PDP standards.",
 "PD.18": "Enforce access control on data and add an audit/debug log around every model call.",
 "PD.19": "Produce a risk-management strategy with risk tiers, KPIs, assessment method, and mitigation procedures.",
 "PD.20": "Assess the likelihood and severity of harm to users or third parties and record the impacted audiences.",
 "PD.21": "Assess the likelihood the system gives wrong or inaccurate results, fails, or amplifies societal bias.",
 "PD.22": "Assess the safety and environmental impact on the environment, living creatures, and society beyond Data Subjects.",
 "PD.23": "Confirm the system's business model aligns with the organization's vision, mission, and code of conduct.",
 "PD.24": "Design the system to be interpretable so its data, algorithms, outcomes, and decisions are explainable to stakeholders.",
 "PD.25": "Design the UX around human psychology to avoid confusion, confirmation bias, and cognitive fatigue.",
 "PD.26": "Document any trade-off assumptions made in the design.",
 "PD.27": "Establish a privacy-impact measurement or assessment mechanism (DPIA).",
 "PD.28": "Review the data-management approach against human-centric values and KSA data regulations.",
 "PID.1": "Establish a mechanism that flags data-privacy and protection issues during collection and processing.",
 "PID.2": "Review the data for scope and correct categorization.",
 "PID.3": "Review the dataset for personal data and enable training with minimal or no personal/sensitive data.",
 "PID.4": "Establish controls over personal-data usage, including valid consent and the ability to revoke it where applicable.",
 "PID.5": "Establish processes that keep the system secure and information confidential, even under adversarial conditions.",
 "PID.6": "Assess the quality and source of acquired data through a defined process.",
 "PID.7": "Assess whether post-training analysis of the data can be performed.",
 "PID.8": "Review the dataset for diversity and inclusion.",
 "PID.9": "Establish a mechanism that verifies data integrity, quality, accuracy, and freshness across sources.",
 "PID.10": "Develop an analysis process for the proxies of sensitive features.",
 "PID.11": "Evaluate data classification, processing, and access to confirm the data was properly acquired.",
 "PID.12": "Validate that the data and models respect human rights, values, and KSA cultural preferences.",
 "PID.13": "Classify the data using SDAIA recommendations (or a named equivalent standard).",
 "PID.14": "Establish procedures to measure data quality, accuracy, relevance, and credibility for model datasets.",
 "BV.1": "Add evaluation tests for behavior under unexpected and adversarial conditions, with a tested fallback plan.",
 "BV.2": "Define and test the procedures for what happens when the AI system fails in different contexts.",
 "BV.3": "Define and test the procedures describing when the AI system fails in different contexts.",
 "BV.4": "Establish a mechanism that communicates the system's reliability to end-users.",
 "BV.5": "Provide clear definitions explaining why the system reached a given decision.",
 "BV.6": "Build the model in a simple, interpretable manner.",
 "BV.7": "Complete an interpretability examination of the model after training.",
 "BV.8": "Run a research exercise using available tools to improve understanding of the data, model, and performance.",
 "BV.9": "Establish quantitative processes to test and monitor bias and fairness during development, protecting affected groups.",
 "BV.10": "Add mechanisms that check whether the system induces human attachment, and make its lack of feelings clear.",
 "BV.11": "Pin model versions and get stakeholder sign-off on tests and user-acceptance rounds before promoting to production.",
 "BV.12": "Justify or remove any sensitive attributes (or their proxies) used by the model, and keep them out of prompts.",
 "BV.13": "Adopt AI approaches that align decision-making with human rights and KSA cultural values.",
 "DM.1": "Disclose to end-users that they are interacting with an AI, not a human, on every user-facing surface.",
 "DM.2": "Assess the system's vulnerabilities to attacks, sensitive-data leakage, and confidentiality breaches.",
 "DM.3": "Add monitoring that detects when the system produces an unacceptable rate of inaccurate predictions.",
 "DM.4": "Set a strategy to monitor whether the system meets its goals, purposes, and intended applications.",
 "DM.5": "Confirm everyone accessing the data has the competence to meet data-protection requirements.",
 "DM.6": "Add mechanisms to assess how much the system influences end-users' decision-making.",
 "DM.7": "Provide a clear, explainable process telling end-users the reasons behind outcomes and how to raise issues.",
 "DM.8": "Set up a process to collect end-user feedback and adopt it into the system.",
 "DM.9": "Establish quantitative monitoring of bias and fairness during deployment.",
 "DM.10": "Establish a mechanism to measure the impact of output variability on fundamental rights.",
 "DM.11": "Establish mechanisms that ensure fairness in the deployed system.",
 "DM.12": "Make information about the AI system accessible to users of assistive technologies.",
 "DM.13": "Establish mechanisms to measure the social and environmental impact of deployment and use.",
 "DM.14": "Establish mechanisms that ensure fundamental human rights are upheld in operation.",
 "DM.15": "Establish a channel for third parties or workers to report vulnerabilities, risks, or biases.",
 "DM.16": "Establish mechanisms that demonstrate compliance with these AI ethics principles.",
 "DM.17": "Establish mechanisms that provide redress when harm or adverse impact occurs.",
 "DM.18": "Establish mechanisms that inform end-users and third parties about redress opportunities.",
 "DM.19": "Add continuous monitoring that keeps privacy and security intact in production.",
 "DM.20": "Run periodic assessments of deployed systems to confirm human rights and KSA cultural values are upheld.",
}

# Bespoke (artifact, acceptance) for scan + document controls.
EVIDENCE = {
 "PD.2": ("a human-in-the-loop checkpoint in the model-call path (review queue or approval gate)",
          "a reviewer or approval step is in scope of each production inference call and is exercised by a test"),
 "PD.4": ("a kill switch or feature flag guarding the model call",
          "a documented disable path (feature flag or env kill switch) wraps each production model call and is verified by a test"),
 "PD.17": ("an in-region (GCC) inference configuration, or a recorded residency exception",
           "no inference routes to a non-GCC region or global gateway without a recorded residency approval; confirmed on re-scan"),
 "PD.18": ("an audit log around every model call plus access controls on the data",
           "each production model call emits a structured audit log and the detector no longer fires on re-scan"),
 "PID.3": ("a prompt-construction path that excludes personal and sensitive identifiers",
           "no national-ID or date-of-birth-shaped identifiers reach prompts; confirmed on re-scan and covered by a test"),
 "BV.1": ("an evals/ suite exercising model behavior and adversarial cases",
          "at least one eval test covers model output and a fallback path, and is present on re-scan"),
 "BV.11": ("pinned model versions plus a dated stakeholder UAT sign-off record",
           "every model id is version-pinned and a dated sign-off record precedes production; confirmed on re-scan"),
 "BV.12": ("a written justification for any sensitive attribute used, or its removal",
           "sensitive attributes and their proxies are removed from prompts or justified in writing; confirmed on re-scan"),
 "DM.1": ("an AI-use disclosure on each user-facing surface (EN + AR)",
          "a disclosure string appears on every user-facing surface (not only inside prompts); confirmed on re-scan"),
 "PD.3": ("an approved AI governance policy naming the accountable owner and the oversight KPIs",
          "the policy is signed by the accountable executive, lists oversight KPIs, and is dated within the current review cycle"),
 "PD.7": ("a training and education record covering accountability practices",
          "attendance and syllabus are recorded and dated within the last 12 months"),
 "PD.8": ("an AI governance policy mapped to the National AI Ethics Policy",
          "the policy cites the National AI Ethics Policy governance mechanism and is approved"),
 "PD.14": ("a completed human-rights and cultural-values impact assessment",
           "the assessment lists negative effects and their mitigations and is signed off — not a placeholder or draft"),
 "PD.19": ("a risk-management strategy document",
           "it defines risk tiers, KPIs, an assessment method, and mitigations, and is approved"),
 "PD.20": ("a harm and impact assessment for users and third parties",
           "it records likelihood, severity, and impacted audiences, and has been reviewed"),
 "PD.27": ("a data privacy-impact assessment (DPIA)",
           "a DPIA exists, covers this system, and is dated within the current review cycle"),
 "PID.13": ("an AI system inventory entry carrying the data classification",
            "the dataset is classified per SDAIA recommendations (or a named standard) in the inventory"),
 "BV.9": ("a bias and fairness testing record from development",
          "quantitative bias tests are recorded with results and with mitigations for affected groups"),
 "DM.9": ("a deployment-phase fairness monitoring record",
          "quantitative bias and fairness monitoring runs in production with recorded results"),
 "DM.15": ("an incident register with a third-party reporting channel",
           "a reporting channel exists and the register captures reported vulnerabilities and risks"),
 "DM.16": ("a compliance-evidence record mapping controls to these principles",
           "an up-to-date control mapping demonstrates compliance with these principles"),
 "DM.17": ("a redress register and process",
           "a documented redress process exists and logged cases show it operating"),
}

# Artifact phrase per document artifact type (fallback when not in EVIDENCE).
ARTIFACT_PHRASE = {
    "ai-governance-policy": "an approved AI governance policy",
    "training-record": "a training and education record",
    "impact-assessment": "a completed AI impact assessment",
    "data-protection-record": "a privacy and data-protection record",
    "ai-system-inventory": "an AI system inventory entry",
    "testing-record": "a bias and fairness testing record",
    "incident-register": "an incident and redress register",
}

OWNER_BY_ARTIFACT = {
    "ai-governance-policy": "governance",
    "training-record": "people",
    "impact-assessment": "legal",
    "data-protection-record": "privacy",
    "ai-system-inventory": "governance",
    "testing-record": "engineering",
    "incident-register": "operations",
}

OWNER_BY_PILLAR = {
    "privacy_security": "privacy",
    "fairness": "data_science",
    "accountability": "governance",
    "transparency": "product",
    "reliability_safety": "engineering",
    "humanity": "governance",
    "social_benefit": "governance",
}


def owner_for(source, artifact_types, pillar):
    if source == "scan":
        return "engineering"
    if source == "document":
        return OWNER_BY_ARTIFACT.get(artifact_types[0] if artifact_types else "", "governance")
    return OWNER_BY_PILLAR.get(pillar, "governance")


def artifact_for(code, source, artifact_types):
    if code in EVIDENCE:
        return EVIDENCE[code][0]
    if source == "scan":
        return "a code change plus evidence (log or test) demonstrating the control"
    if source == "document":
        return ARTIFACT_PHRASE.get(artifact_types[0] if artifact_types else "", "a written record")
    return "a documented process or record evidencing the control"


def acceptance_for(code, source, binding):
    if code in EVIDENCE:
        return EVIDENCE[code][1]
    base = {
        "scan": "the detector no longer fires on a re-scan and the change is covered by a test",
        "document": "the artifact exists, is approved by its owner, and is dated within the current review cycle",
        "intake": "the process is documented, an owner is named, and recent evidence (logs, minutes, or records) is attached",
    }[source]
    if binding:
        base += "; retained as tender evidence, since this control binds third parties"
    return base


def control(code, binding, principle, question):
    prefix, num = code.split(".")
    stage, phase_label = PHASES[prefix]
    # How the control is REMEDIATED — unchanged, and deliberately separate from
    # how it is evidenced. "Establish a stakeholder-participation mechanism" is
    # still a process change even though the artifact proving it is a policy;
    # relabelling it "document" would tell the client to write a file when they
    # need to change a practice.
    remediation = "scan" if code in SCAN else "document" if code in DOCUMENT else "intake"

    weight = 9 if code in GATES else 7 if binding else 5
    artifact_types = [ARTIFACT[code]] if code in ARTIFACT else []
    if not artifact_types and code not in SCAN_ONLY:
        raise SystemExit(f"control {code} has no artifact and is not pure-scan — it would be unevidenceable")
    if code in DOCUMENT and ARTIFACT.get(code) != DOCUMENT[code][0]:
        raise SystemExit(f"control {code}: ARTIFACT and DOCUMENT disagree on the artifact type")
    # The channel that can SATISFY it. `evidence_source` is a label only
    # (§0.3.3) — the worst state across every declared channel is what scores.
    source = "document" if artifact_types else "scan"
    if code not in ACTION:
        raise SystemExit(f"missing ACTION remediation text for control {code}")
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
            # No per-control questions: the questionnaire is artifact-first
            # (see the ARTIFACT note). A hybrid still carries BOTH a detector
            # and an artifact — scoring takes the worst across every channel,
            # so a fired detector fails it whatever the client declares.
            "intake_questions": [],
            "artifact_types": artifact_types,
        },
        "applicability": {
            "risk_tiers": ["high", "limited", "minimal"],
            "system_kinds": ["ml_model", "llm_api", "agent", "other"],
        },
        "weight": weight,
        "gate": code in GATES,
        "effort_days": EFFORT[remediation],
        "remediation_type": REMEDIATION[remediation],
        "remediation_en": f"Evidence SDAIA checklist question {code}: {question}",
        "action_en": ACTION[code],
        "artifact_en": artifact_for(code, remediation, artifact_types),
        "acceptance_en": acceptance_for(code, remediation, binding),
        "owner_role": owner_for(remediation, artifact_types, PILLAR[principle]),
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

# The per-control intake definition is GONE (PLAN §0.5, artifact-first). It
# asked 58 questions — one per control — which is where clients quit. Controls
# now declare the artifact that evidences them and the CLI asks about those
# instead. Nothing regenerates `definitions/sdaia-intake.json`; it was deleted
# with this change rather than left to rot as a second source of truth.
