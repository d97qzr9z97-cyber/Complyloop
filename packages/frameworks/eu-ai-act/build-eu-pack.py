#!/usr/bin/env python3
"""Generate the EU AI Act pack from the archived Official Journal text.

Source: knowledge/sources/eu/ai-act-2024-1689.pdf — Regulation (EU) 2024/1689
of the European Parliament and of the Council of 13 June 2024 laying down
harmonised rules on artificial intelligence (Artificial Intelligence Act),
OJ L, 12.7.2024, 144 pages. Retrieved 2026-12-14 from the EU Publications
Office (CELEX 32024R1689, ELI http://data.europa.eu/eli/reg/2024/1689/oj).

Scope: the pack scores the obligations a product team can evidence — Chapter I
(AI literacy), Chapter II (prohibited practices), Chapter III Section 2 and 3
(high-risk requirements and the provider/deployer duties), Article 50
(transparency), Chapter V (general-purpose AI model providers), and Chapter IX
Sections 1-2 (post-market monitoring and serious-incident reporting). The
conformity-assessment machinery (notified bodies, CE marking, registration) is
included as far as the provider's own evidence goes; the third-party act stays
external and `complyloop certify` says so.

*** AUTHORED, NOT SOURCED *** — the Regulation fixes obligations but no
weights, artifact types, gates, owners or effort estimates. Those are
methodology decisions carrying the review burden in PLAN.md §9, and the pack
stays `status: "draft"` until a qualified reviewer signs off. Requirement text
is a close paraphrase of the cited article with the operative numbers kept
verbatim (10 years, 6 months, 15 days, 2 days, 10 days), not a substitute for
the article: every control links the source PDF.
"""
import json
from pathlib import Path

PACK_VERSION = "2024.1"
URL = "http://data.europa.eu/eli/reg/2024/1689/oj"
DOC = (
    "Regulation (EU) 2024/1689 (Artificial Intelligence Act), "
    "OJ L, 12.7.2024"
)
RETRIEVED = "2026-12-14"

PILLARS = [
    "prohibited_practices",
    "literacy",
    "high_risk_requirements",
    "provider_obligations",
    "deployer_obligations",
    "transparency",
    "gpai",
    "monitoring_incidents",
]

# Gates: the screen every product must pass before anything else, the risk
# management system the Section 2 requirements hang off, the quality management
# system a provider is examined on, and the incident clock.
GATES = {"PR-05", "RMF-09", "QMS-17", "INC-73"}

WEIGHT = {"core": 7, "standard": 5, "supporting": 3}

# suffix, pillar, article, paragraph, weight class, title, requirement, action,
# artifact, artifact phrase, acceptance, owner, effort, remediation,
# evidence source, detectors
ROWS = [
    (
        "LIT-04", "literacy", 4, "Article 4", "standard",
        "Article 4 — AI literacy of staff and other persons dealing with the system",
        "Providers and deployers must take measures to ensure, to their best extent, a sufficient level of AI literacy of their staff and other persons dealing with the operation and use of AI systems on their behalf, taking into account their technical knowledge, experience, education and training and the context of use, and considering the persons or groups on whom the systems are used.",
        "Run role-based AI literacy training, record completion per person, and refresh it when the system or its context changes.",
        "training-record",
        "a training matrix by role with completion evidence and a refresh date",
        "every person operating or using the system has a completion record, the curriculum matches their role, and a refresh is scheduled",
        "people", 2, "process", "document", [],
    ),
    (
        "PR-05", "prohibited_practices", 5, "Article 5(1)(a)–(h)", "core",
        "Article 5(1) — Screen the product against every prohibited practice",
        "The following are prohibited: (a) subliminal, manipulative or deceptive techniques that materially distort behaviour and cause or are likely to cause significant harm; (b) exploiting vulnerabilities due to age, disability or social/economic situation to distort behaviour causing significant harm; (c) social scoring leading to detrimental or unfavourable treatment in unrelated contexts or unjustified treatment disproportionate to the behaviour; (d) risk assessment of natural persons to predict criminal offence based solely on profiling or personality traits; (e) untargeted scraping of facial images to build or expand facial-recognition databases; (f) inferring emotions in the workplace or education institutions, except for medical or safety reasons; (g) biometric categorisation to deduce race, political opinions, trade-union membership, religious or philosophical beliefs, sex life or sexual orientation; (h) real-time remote biometric identification in publicly accessible spaces for law-enforcement purposes, subject to the narrow exhaustively listed exceptions.",
        "Run and record a documented screen of the intended purpose and use against each of points (a)–(h), and stop or redesign anything that falls in scope.",
        "ai-governance-policy",
        "a prohibited-practices screen covering points (a)–(h) with a conclusion and a stop/redesign decision where needed",
        "all eight points are addressed with reasons, the conclusion is dated and signed, and any in-scope use has a recorded stop or redesign",
        "legal", 3, "document", "document", [],
    ),
    (
        "RMF-09", "high_risk_requirements", 9, "Article 9(1)–(10)", "core",
        "Article 9 — Continuous risk management system across the lifecycle",
        "A risk management system must be established, implemented, documented and maintained for high-risk AI systems as a continuous iterative process planned and run throughout the entire lifecycle, with regular systematic review and updating. It must cover: (a) identification and analysis of known and reasonably foreseeable risks to health, safety or fundamental rights in the intended use; (b) estimation and evaluation under intended use and reasonably foreseeable misuse; (c) evaluation of risks from post-market monitoring data under Article 72; and (d) adoption of appropriate, targeted risk management measures. Residual risk per hazard and overall must be judged acceptable, with elimination/reduction by design first, then mitigation and control, then information and training. Systems must be tested against prior-defined metrics and probabilistic thresholds before placing on the market, and consideration given to adverse impact on persons under 18 and other vulnerable groups.",
        "Maintain a living risk register with the four required steps, residual-risk acceptance, and pre-market testing against predefined thresholds.",
        "impact-assessment",
        "a lifecycle risk management record with the four steps, residual-risk acceptance and dated pre-market test results",
        "every identified hazard has an owner and a measure, residual risk is explicitly accepted, and tests reference predefined thresholds",
        "governance", 5, "document", "document", [],
    ),
    (
        "DG-10", "high_risk_requirements", 10, "Article 10(1)–(5)", "core",
        "Article 10 — Data and data governance for training, validation and testing sets",
        "Training, validation and testing data sets for high-risk systems that train models must meet data governance practices covering: design choices; collection processes and data origin, and for personal data the original purpose of collection; annotation, labelling, cleaning, updating, enrichment and aggregation; assumptions about what the data measure; availability, quantity and suitability assessment; examination for biases that could affect health and safety, harm fundamental rights or lead to prohibited discrimination; measures to detect, prevent and mitigate those biases; and identification of data gaps and how to address them. Sets must be relevant, sufficiently representative, and as free of errors and complete as possible for the intended purpose, with appropriate statistical properties, and must account for the specific geographical, contextual, behavioural or functional setting.",
        "Document the data-governance record per data set, including bias examination and mitigation, representativeness testing and a gap plan.",
        "testing-record",
        "a data-governance record per training/validation/test set with bias findings, representativeness results and a gap plan",
        "every data set has provenance, bias examination and mitigation, a representativeness test against the served population, and tracked gaps",
        "data_science", 5, "document", "document", [],
    ),
    (
        "TD-11", "high_risk_requirements", 11, "Article 11(1)", "core",
        "Article 11 — Technical documentation drawn up before market entry and kept current",
        "The technical documentation of a high-risk AI system must be drawn up before the system is placed on the market or put into service, kept up to date, and written so as to demonstrate that the system meets the Section 2 requirements and to give national competent authorities and notified bodies the information needed to assess conformity. It must contain at least the elements of Annex IV. SMEs and start-ups may use the simplified form the Commission provides, which notified bodies must accept.",
        "Produce the Annex IV technical documentation set before release, and put it under change control so it stays current.",
        "ai-system-inventory",
        "a technical documentation set covering Annex IV, under version control, linked from the inventory",
        "the documentation exists before market entry, covers the Annex IV elements, and every change to the system updates it",
        "engineering", 5, "document", "document", [],
    ),
    (
        "LOG-12", "high_risk_requirements", 12, "Article 12(1)–(3)", "standard",
        "Article 12 — Automatic recording of events (logs) over the system's lifetime",
        "High-risk AI systems must technically allow the automatic recording of events (logs) over the lifetime of the system, at a level of traceability appropriate to the intended purpose, recording events relevant for identifying situations that may present a risk under Article 79(1) or a substantial modification, facilitating post-market monitoring under Article 72, and monitoring operation under Article 26(5). For systems in Annex III point 1(a), logging must at minimum record the start and end time of each use, the reference database checked, the input data that produced a match, and the identity of the natural persons who verified the results.",
        "Instrument the system to log the required events automatically, including the Annex III 1(a) fields where applicable.",
        "testing-record",
        "a logging specification plus a sample log showing the required events and fields",
        "logs are generated automatically without a code change to record, a sample shows the required events, and retention is configured",
        "engineering", 3, "code", "scan", ["unlogged-model-call"],
    ),
    (
        "TR-13", "high_risk_requirements", 13, "Article 13(1)–(3)", "standard",
        "Article 13 — Transparency and instructions for use for deployers",
        "High-risk AI systems must be designed so their operation is sufficiently transparent to let deployers interpret the output and use it appropriately. They must be accompanied by instructions for use in an appropriate digital format, containing concise, complete, correct, clear, relevant, accessible and comprehensible information, including at least: provider identity and contact details and, where applicable, the authorised representative; characteristics, capabilities and limitations of performance (intended purpose; accuracy levels, metrics, robustness and cybersecurity tested and expected, with circumstances affecting them; known or foreseeable circumstances leading to risks under Article 9(2); capabilities to explain output; performance for specific groups; input-data specifications; information to interpret output); pre-determined changes and performance; human oversight measures under Article 14; computational and hardware resources, expected lifetime and maintenance; and, where relevant, mechanisms to collect, store and interpret logs under Article 12.",
        "Ship instructions for use that cover every Article 13(3) item, and keep them versioned with the system.",
        "disclosure-notice",
        "instructions for use covering Article 13(3)(a)–(f), versioned with the system release",
        "every required item is present, the accuracy and robustness figures match the test record, and the document version matches the deployed system",
        "product", 3, "document", "document", [],
    ),
    (
        "HO-14", "high_risk_requirements", 14, "Article 14(1)–(5)", "core",
        "Article 14 — Human oversight that is effective and can intervene",
        "High-risk AI systems must be designed, including with appropriate human-machine interface tools, so they can be effectively overseen by natural persons during use, to prevent or minimise risks to health, safety or fundamental rights. Oversight must be commensurate with the risks, level of autonomy and context, through measures built into the system and/or measures the deployer implements. Assigned overseers must be enabled to understand capacities and limitations and monitor operation including anomalies and unexpected performance; remain aware of automation bias; correctly interpret output; decide not to use the system or to disregard, override or reverse its output; and intervene or stop the system through a stop button or similar procedure that brings it to a halt in a safe state. For Annex III point 1(a) systems, no action may be taken on an identification unless separately verified and confirmed by at least two natural persons with the necessary competence, training and authority.",
        "Implement the five oversight capabilities, name the overseers, and test the override and stop paths.",
        "human-oversight-procedure",
        "an oversight procedure with named overseers, the five capabilities, and a test record for override and stop",
        "all five capabilities are demonstrated, the stop path is tested, and the two-person verification applies where Annex III 1(a) does",
        "product", 4, "code", "scan", ["no-human-checkpoint"],
    ),
    (
        "AR-15", "high_risk_requirements", 15, "Article 15(1)–(5)", "core",
        "Article 15 — Accuracy, robustness and cybersecurity",
        "High-risk AI systems must achieve an appropriate level of accuracy, robustness and cybersecurity and perform consistently in those respects throughout their lifecycle. The levels of accuracy and the relevant accuracy metrics must be declared in the accompanying instructions of use. Systems must be as resilient as possible to errors, faults or inconsistencies arising in the system or its environment, through technical and organisational measures such as redundancy, backup or fail-safe plans; systems that continue to learn must address feedback-loop risk of biased outputs influencing future inputs. Systems must be resilient against unauthorised third-party attempts to alter use, outputs or performance, with AI-specific measures where appropriate against data poisoning, model poisoning, adversarial examples or model evasion, confidentiality attacks and model flaws.",
        "Test accuracy against declared metrics, run adversarial and robustness tests, and record the results against the instructions for use.",
        "testing-record",
        "a robustness and accuracy test record with declared metrics, adversarial tests and results",
        "accuracy figures in the instructions match the test record, adversarial tests are recorded, and resilience measures are implemented",
        "security", 4, "process", "scan", ["no-eval-tests"],
    ),
    (
        "PO-16", "provider_obligations", 16, "Article 16", "standard",
        "Article 16 — Provider obligations at market entry",
        "Providers of high-risk AI systems must: (a) ensure the systems meet the Section 2 requirements; (b) indicate their name, registered trade name or mark, and contact address on the system or its packaging or documentation; (c) have a quality management system under Article 17; (d) keep the documentation under Article 18; (e) keep automatically generated logs under Article 19 where under their control; (f) undergo the relevant conformity assessment under Article 43 before market entry; (g) draw up an EU declaration of conformity under Article 47; (h) affix the CE marking under Article 48; (i) comply with registration obligations under Article 49(1); (j) take corrective actions and provide information under Article 20; (k) on reasoned request demonstrate conformity to a national competent authority; and (l) ensure accessibility under Directives (EU) 2016/2102 and (EU) 2019/882.",
        "Keep a provider-obligation checklist with owner and evidence for each of points (a)–(l).",
        "vendor-register",
        "a provider-obligation checklist with a named owner and evidence link per point",
        "all twelve points have an owner and an evidence link, and the checklist is reviewed at each release",
        "governance", 4, "document", "document", [],
    ),
    (
        "QMS-17", "provider_obligations", 17, "Article 17(1)–(2)", "core",
        "Article 17 — Documented quality management system with the thirteen required elements",
        "Providers must put in place a quality management system, documented systematically in written policies, procedures and instructions, covering at least: (a) a regulatory-compliance strategy including conformity assessment and modification management; (b) design, design control and design verification; (c) development, quality control and quality assurance; (d) examination, test and validation before, during and after development, with frequency; (e) technical specifications and standards, and means to meet requirements where harmonised standards are not applied in full; (f) data management systems and procedures across acquisition, collection, analysis, labelling, storage, filtration, mining, aggregation and retention; (g) the Article 9 risk management system; (h) post-market monitoring under Article 72; (i) serious-incident reporting under Article 73; (j) handling of communication with authorities, notified bodies, customers and other parties; (k) record-keeping of all relevant documentation; (l) resource management including security of supply; and (m) an accountability framework for management and staff. Implementation must be proportionate to the provider's size but never below the required rigour.",
        "Write the QMS with all thirteen elements, approve it, and map each element to its operating record.",
        "ai-governance-policy",
        "an approved QMS document covering elements (a)–(m) with a record per element",
        "all thirteen elements are present and approved, each points to a live record, and the scope statement justifies proportionality",
        "governance", 6, "document", "document", [],
    ),
    (
        "DK-18", "provider_obligations", 18, "Article 18(1)", "standard",
        "Article 18 — Ten-year documentation retention",
        "The provider must keep at the disposal of national competent authorities, for 10 years after the system is placed on the market or put into service: (a) the Article 11 technical documentation; (b) the Article 17 QMS documentation; (c) documentation of changes approved by notified bodies where applicable; (d) decisions and documents issued by notified bodies where applicable; and (e) the Article 47 EU declaration of conformity.",
        "Put the five record classes under a retention rule of at least 10 years and verify retrievability.",
        "data-protection-record",
        "a retention schedule plus a retrieval test for the five record classes",
        "all five classes exist, retention is configured to 10 years, and a retrieval test was performed",
        "governance", 2, "process", "document", [],
    ),
    (
        "LR-19", "provider_obligations", 19, "Article 19(1)", "supporting",
        "Article 19 — Log retention of at least six months",
        "Providers must keep the automatically generated logs referred to in Article 12(1), to the extent under their control, for a period appropriate to the intended purpose of the system and at least six months, unless Union or national law, in particular data-protection law, provides otherwise.",
        "Set log retention to at least six months and document any legal reason for a shorter or longer period.",
        "data-protection-record",
        "a log-retention setting plus the legal basis for the chosen period",
        "retention is configured and observed in a sample, and any deviation from six months cites the law that requires it",
        "security", 2, "process", "document", [],
    ),
    (
        "CA-20", "provider_obligations", 20, "Article 20(1)–(2)", "standard",
        "Article 20 — Corrective action and information duties",
        "A provider that considers or has reason to consider a high-risk system it placed on the market is not in conformity must immediately take the necessary corrective action to bring it into conformity, withdraw it, disable it or recall it, as appropriate, and inform distributors and, where applicable, deployers, the authorised representative and importers. Where the system presents a risk within Article 79(1), the provider must immediately investigate the causes, in collaboration with the reporting deployer where applicable, and inform the market surveillance authorities and, where applicable, the notified body that issued the certificate, of the nature of the non-compliance and any corrective action taken.",
        "Wire withdrawal, disable and recall into the incident runbook, with a named notifier for authorities and distributors.",
        "incident-register",
        "a corrective-action procedure with withdrawal/disable/recall paths and a notification log",
        "each path has a named owner, a non-conformity record shows the action taken, and authority notification is evidenced",
        "operations", 3, "process", "document", [],
    ),
    (
        "CO-21", "provider_obligations", 21, "Article 21(1)–(2)", "supporting",
        "Article 21 — Cooperation with competent authorities",
        "On a reasoned request, providers must give a competent authority all information and documentation necessary to demonstrate conformity with the Section 2 requirements, in a language easily understood by the authority and in an official language of the Union as indicated by the Member State concerned, and must give access to the automatically generated logs under Article 12(1) to the extent the logs are under their control.",
        "Keep an evidence pack that can answer an authority request, including log access, in the required language.",
        "data-protection-record",
        "an authority-response pack with documentation, log access and translation arrangements",
        "the pack answers each Section 2 requirement, log access is demonstrated, and a language plan covers the Member State",
        "governance", 2, "process", "document", [],
    ),
    (
        "VC-25", "provider_obligations", 25, "Article 25(1)(a)–(c)", "standard",
        "Article 25 — When a distributor, importer, deployer or third party becomes a provider",
        "A distributor, importer, deployer or other third party becomes a provider of a high-risk AI system for the purposes of this Regulation where they: (a) put their name or trademark on a high-risk system already placed on the market or put into service; (b) make a substantial modification to a high-risk system; or (c) modify the intended purpose of an AI system, including a general-purpose AI system, that has not been classified as high-risk, in a way that makes it high-risk. In those cases the party must comply with the provider obligations, and the original provider must no longer be considered the provider for that system.",
        "Assess every rebrand, modification and purpose change against Article 25, and record the provider-role decision.",
        "impact-assessment",
        "a value-chain assessment per change with the resulting provider-role decision",
        "each material change has a dated decision, and a role shift triggers the full provider obligation set",
        "legal", 2, "document", "document", [],
    ),
    (
        "DPL-26", "deployer_obligations", 26, "Article 26(1)–(4)", "core",
        "Article 26 — Deployer use, oversight assignment and input-data control",
        "Deployers must take appropriate technical and organisational measures to use high-risk systems in accordance with the instructions for use; assign human oversight to natural persons with the necessary competence, training and authority and the necessary support; and, to the extent they exercise control over the input data, ensure the input data is relevant and sufficiently representative in view of the intended purpose.",
        "Record use-per-instructions, name the competent overseers, and test input-data relevance and representativeness where the deployer controls it.",
        "human-oversight-procedure",
        "a deployment record with the instructions followed, named overseers and an input-data assessment",
        "the deployment matches the instructions, overseers are named with their competence, and input-data suitability is evidenced",
        "operations", 3, "document", "document", [],
    ),
    (
        "MON-26", "deployer_obligations", 26, "Article 26(5)", "core",
        "Article 26(5) — Monitor operation and suspend on risk",
        "Deployers must monitor the operation of the high-risk system on the basis of the instructions for use and, where relevant, inform providers under Article 72. Where they have reason to consider that use in accordance with the instructions may result in a risk within Article 79(1), they must inform the provider or distributor and the relevant market surveillance authority without undue delay and suspend use. Where they identify a serious incident, they must immediately inform the provider, then the importer or distributor and the market surveillance authorities; if the provider cannot be reached, Article 73 applies mutatis mutandis.",
        "Put monitoring, suspension and escalation into the operating procedure with a named escalation path.",
        "incident-register",
        "a monitoring and suspension procedure plus a log of risk signals and escalations",
        "monitoring is scheduled, suspension is a documented step with an owner, and an escalation record names the notified parties",
        "operations", 3, "process", "document", [],
    ),
    (
        "DLR-26", "deployer_obligations", 26, "Article 26(6)", "supporting",
        "Article 26(6) — Deployer log retention of at least six months",
        "Deployers must keep the automatically generated logs of the high-risk system, to the extent under their control, for a period appropriate to the intended purpose and at least six months, unless Union or national law, in particular personal-data law, provides otherwise.",
        "Configure deployer-side retention to at least six months and document it.",
        "data-protection-record",
        "a retention configuration record with the legal basis for any deviation",
        "retention is set and observed, and any shorter period is justified by the applicable law",
        "security", 2, "process", "document", [],
    ),
    (
        "WK-26", "deployer_obligations", 26, "Article 26(7)", "supporting",
        "Article 26(7) — Inform workers and their representatives before workplace use",
        "Before putting a high-risk AI system into service or using it at the workplace, employers must inform workers' representatives and the affected workers that they will be subject to the use of the system, in accordance with the rules and procedures laid down in Union and national law and practice on information of workers and their representatives.",
        "Notify representatives and affected workers before go-live, and keep the notice and its acknowledgements.",
        "disclosure-notice",
        "a worker notice with the date, recipients and acknowledgement records",
        "the notice precedes first use, covers affected workers and representatives, and acknowledgements are retained",
        "people", 2, "process", "document", [],
    ),
    (
        "PN-26", "deployer_obligations", 26, "Article 26(11)", "standard",
        "Article 26(11) — Tell natural persons they are subject to the system",
        "Deployers of high-risk AI systems referred to in Annex III that make decisions or assist in making decisions related to natural persons must inform those natural persons that they are subject to the use of the high-risk AI system. For law-enforcement uses, Article 13 of Directive (EU) 2016/680 applies instead.",
        "Tell each affected person, at the point of decision or before it, that a high-risk system is involved, and make the message accessible.",
        "disclosure-notice",
        "a published notice present at every decision point with accessibility evidence",
        "the notice is reachable at each decision surface, names the system use and is accessible",
        "product", 2, "document", "scan", ["missing-disclosure"],
    ),
    (
        "FRIA-27", "deployer_obligations", 27, "Article 27(1)–(4)", "core",
        "Article 27 — Fundamental rights impact assessment before first use",
        "Deployers that are bodies governed by public law or private entities providing public services, and deployers of the systems in Annex III points 5(b) and (c), must perform a fundamental rights impact assessment before first use of the high-risk system. It must contain: (a) a description of the processes in which the system will be used; (b) the period and frequency of intended use; (c) the categories of natural persons and groups likely to be affected; (d) the specific risks of harm to those categories, taking into account the provider's Article 13 information; (e) a description of the human oversight measures; and (f) the measures to be taken if the risks materialise, including internal governance and complaint mechanisms. The assessment is notified to the market surveillance authority, and complements rather than replaces a data protection impact assessment.",
        "Run the FRIA with all six elements, notify the authority, and keep it current when the use changes.",
        "impact-assessment",
        "a FRIA with the six elements, an authority notification record and a review date",
        "all six elements are present, the notification is evidenced, and a change to the use triggers an update",
        "legal", 4, "document", "document", [],
    ),
    (
        "CONF-43", "provider_obligations", 43, "Article 43(1)–(3)", "standard",
        "Article 43 — Conformity assessment before market entry",
        "For high-risk systems listed in Annex III point 1, the provider must follow the internal control procedure in Annex VI, which does not provide for the involvement of a notified body. For systems in Annex III points 2–8, the provider may choose either the Annex VI internal control procedure or the Annex VII procedure based on assessment of the quality management system and technical documentation with the involvement of a notified body. Where the technical documentation shows the provider has applied harmonised standards covering all relevant requirements, the assessment may use those standards. The assessment must be repeated where the system is substantially modified.",
        "Decide and record which conformity route applies, run it, and trigger re-assessment on substantial modification.",
        "testing-record",
        "a conformity-assessment record naming the route, the standards applied and the re-assessment triggers",
        "the chosen route is justified by the Annex point, the applied standards are listed, and modification triggers are documented",
        "governance", 4, "process", "document", [],
    ),
    (
        "DECL-47", "provider_obligations", 47, "Article 47(1)", "standard",
        "Article 47 — EU declaration of conformity",
        "The provider must draw up a written, machine-readable, signed EU declaration of conformity for each high-risk AI system, kept at the disposal of the national competent authorities for 10 years after the system is placed on the market or put into service. It must state that the relevant Section 3 obligations are met and contain the information set out in Annex V. Where other Union law also requires a declaration, a single declaration covering all applicable acts may be drawn up.",
        "Produce the Annex V declaration, sign it, and retain it with the technical documentation.",
        "data-protection-record",
        "a signed, machine-readable Annex V declaration retained with the technical file",
        "the declaration contains the Annex V elements, is signed and versioned, and retention matches the 10-year rule",
        "governance", 3, "document", "document", [],
    ),
    (
        "REG-49", "provider_obligations", 49, "Article 49(1)", "supporting",
        "Article 49 — Registration in the EU database before market entry",
        "Before placing a high-risk system on the market or putting it into service, the provider (and, for public-authority deployers, the deployer) must register the system in the EU database referred to in Article 71, entering the Annex VIII information for the system category, and keep the entry up to date. Registration does not substitute for the conformity assessment.",
        "Register the system and keep the Annex VIII entry current, with an owner for updates.",
        "ai-system-inventory",
        "a registration record with the Annex VIII fields and a named update owner",
        "the entry exists before market entry, covers the Annex VIII fields, and is updated when the system changes",
        "governance", 2, "process", "document", [],
    ),
    (
        "CHAT-50", "transparency", 50, "Article 50(1)", "core",
        "Article 50(1) — Tell people they are interacting with an AI system",
        "Providers must ensure that AI systems intended to interact directly with natural persons are designed and developed so that the natural persons concerned are informed they are interacting with an AI system, unless this is obvious from the point of view of a reasonably well-informed, observant and circumspect natural person, taking into account the circumstances and context of use. The obligation does not apply to systems authorised by law to detect, prevent, investigate or prosecute criminal offences, subject to safeguards, unless those systems are publicly available to report a criminal offence.",
        "Disclose AI interaction at the first point of contact on every directly interacting surface.",
        "disclosure-notice",
        "a published AI-interaction disclosure visible before or at the first interaction",
        "every direct-interaction surface shows the disclosure before the user acts, and the wording is distinguishable from surrounding text",
        "product", 2, "document", "scan", ["missing-disclosure"],
    ),
    (
        "SYN-50", "transparency", 50, "Article 50(2)", "standard",
        "Article 50(2) — Mark synthetic audio, image, video and text as machine-readable",
        "Providers of AI systems, including general-purpose AI systems, that generate synthetic audio, image, video or text content must ensure the outputs are marked in a machine-readable format and are detectable as artificially generated or manipulated. The technical solutions must be effective, interoperable, robust and reliable as far as technically feasible, taking into account the specificities and limitations of the content type, implementation costs and the state of the art. The obligation does not apply where the system performs an assistive function for standard editing, does not substantially alter the input or its semantics, or is authorised by law for criminal offences.",
        "Embed machine-readable provenance marking in generated outputs and verify it survives the product's export paths.",
        "testing-record",
        "a provenance-marking implementation plus a detection test on exported outputs",
        "every generative output carries a detectable mark, and a test shows it survives export and common transformations",
        "engineering", 3, "code", "document", [],
    ),
    (
        "DEEP-50", "transparency", 50, "Article 50(4)", "standard",
        "Article 50(4) — Disclose deep fakes and AI-generated public-interest text",
        "Deployers of an AI system that generates or manipulates image, audio or video content constituting a deep fake must disclose that the content has been artificially generated or manipulated. The obligation does not apply to law-enforcement use authorised by law; where the content is part of an evidently artistic, creative, satirical, fictional or analogous work, the disclosure is limited to disclosing the existence of generated content in a way that does not hamper display or enjoyment. Deployers that generate or manipulate text published to inform the public on matters of public interest must disclose that the text is artificially generated or manipulated, unless the use is law-enforcement-authorised or the content underwent human review or editorial control with an identified person holding editorial responsibility.",
        "Disclose at publication for every deep fake and public-interest synthetic text, and record the editorial-control decision where the exemption is used.",
        "disclosure-notice",
        "a publication disclosure record per output, plus editorial-control evidence where the exemption is relied on",
        "every in-scope output is disclosed at publication, and each exemption has a recorded editorial decision",
        "product", 2, "document", "document", [],
    ),
    (
        "GPAI-53", "gpai", 53, "Article 53(1)(a)–(d)", "core",
        "Article 53 — General-purpose AI model provider duties",
        "Providers of general-purpose AI models must: (a) draw up and keep up to date the model's technical documentation, including its training and testing process and evaluation results, containing at least the Annex XI information, for the AI Office and national competent authorities on request; (b) draw up, keep up to date and make available to providers of AI systems who intend to integrate the model, information and documentation that lets them understand the model's capabilities and limitations and meet their obligations, containing at least Annex XII; (c) put in place a copyright-compliance policy, including identifying and complying with reservations of rights under Article 4(3) of Directive (EU) 2019/790; and (d) draw up and make publicly available a sufficiently detailed summary of the training content, using the AI Office template. Open-source model providers with publicly available parameters are exempt from (a) and (b) unless the model has systemic risk.",
        "Assemble the Annex XI documentation, the Annex XII integrator pack, a copyright policy and a public training-content summary.",
        "ai-system-inventory",
        "a GPAI documentation set covering Annex XI, Annex XII and the public training summary, plus the copyright policy",
        "all four outputs exist and are current, the training summary uses the AI Office template, and the open-source exemption is justified in writing where used",
        "governance", 5, "document", "document", [],
    ),
    (
        "SYS-55", "gpai", 55, "Article 55(1)(a)–(d)", "standard",
        "Article 55 — Additional duties for general-purpose AI models with systemic risk",
        "In addition to Articles 53 and 54, providers of general-purpose AI models with systemic risk must: (a) perform model evaluation in accordance with standardised protocols and tools reflecting the state of the art, including conducting and documenting adversarial testing to identify and mitigate systemic risks; (b) assess and mitigate possible systemic risks at Union level, including their sources, from development, placing on the market or use; (c) keep track of, document and report without undue delay to the AI Office and, as appropriate, national competent authorities, relevant information about serious incidents and possible corrective measures; and (d) ensure an adequate level of cybersecurity protection for the model and the physical infrastructure of the model.",
        "Run and record standardised evaluations and adversarial tests, then maintain the systemic-risk assessment and incident reporting path.",
        "testing-record",
        "an evaluation and adversarial-testing record with the systemic-risk assessment and incident log",
        "the evaluations use a recognised protocol, adversarial testing is documented, and a systemic-risk register names each mitigation",
        "security", 4, "process", "document", [],
    ),
    (
        "PM-72", "monitoring_incidents", 72, "Article 72(1)–(3)", "standard",
        "Article 72 — Post-market monitoring system and plan",
        "Providers must establish and document a post-market monitoring system proportionate to the nature of the AI technologies and the risks of the high-risk system. It must actively and systematically collect, document and analyse relevant data on performance throughout the system's lifetime, which may come from deployers or other sources, to evaluate continuous compliance with the Section 2 requirements, including where relevant the interaction with other AI systems. The system must be based on a post-market monitoring plan that is part of the Annex IV technical documentation.",
        "Adopt a monitoring plan inside the technical documentation, and run the data collection and analysis on schedule.",
        "testing-record",
        "a post-market monitoring plan and a dated monitoring report against it",
        "the plan is part of the technical file, collection runs on schedule, and findings feed the risk register",
        "data_science", 3, "document", "document", [],
    ),
    (
        "INC-73", "monitoring_incidents", 73, "Article 73(1)–(6)", "core",
        "Article 73 — Serious-incident reporting within 15, 2 or 10 days",
        "Providers of high-risk systems placed on the Union market must report any serious incident to the market surveillance authorities of the Member States where it occurred, immediately after establishing a causal link or its reasonable likelihood and in any event no later than 15 days after becoming aware. For a widespread infringement or a serious incident under Article 3(49)(b), the report must be immediate and no later than 2 days after awareness. Where a person has died, the report must follow immediately after the provider or deployer established or suspected a causal relationship, and no later than 10 days after awareness. An incomplete initial report may be followed by a complete one. The provider must then investigate without delay, including a risk assessment and corrective action, and must not alter the system in a way that affects the evaluation of causes before informing the authorities.",
        "Put the three clocks into the incident runbook with named filers, and test the reporting path.",
        "incident-register",
        "an incident runbook with the 15/2/10-day clocks, named filers and a tested report path",
        "the runbook states all three deadlines with owners, a drill records the elapsed time, and the investigation step is documented",
        "security", 3, "process", "document", [],
    ),
]


def control(
    suffix, pillar, article, section, weight_class, title, requirement, action,
    artifact, artifact_en, acceptance, owner, effort, remediation, evidence, detectors,
):
    return {
        "id": f"EUAI-{suffix}",
        "framework": "eu-ai-act",
        "pack_version": PACK_VERSION,
        "pillar": pillar,
        "title_en": title,
        "requirement_en": requirement,
        "citation": {
            "doc": DOC,
            "section": f"{section} — {title.split('— ', 1)[1]}",
            "url": URL,
            "retrieved": RETRIEVED,
        },
        "evidence_source": evidence,
        "satisfied_by": {
            "detectors": detectors,
            "intake_questions": [],
            "artifact_types": [artifact],
        },
        "applicability": {
            "risk_tiers": ["high", "limited", "minimal"],
            "system_kinds": ["ml_model", "llm_api", "agent", "other"],
        },
        "weight": WEIGHT[weight_class],
        "gate": suffix in GATES,
        "effort_days": effort,
        "remediation_type": remediation,
        "remediation_en": f"Evidence EU AI Act Article {article}: {title.split('— ', 1)[1]}.",
        "action_en": action,
        "artifact_en": artifact_en,
        "acceptance_en": acceptance,
        "owner_role": owner,
        "status": "draft",
    }


pack = {
    "framework": "eu-ai-act",
    "pack_version": PACK_VERSION,
    "name_en": (
        "EU Artificial Intelligence Act (Regulation (EU) 2024/1689) — 30 article-cited "
        "controls across prohibited practices, literacy, high-risk requirements, provider "
        "and deployer duties, transparency, GPAI and incident reporting"
    ),
    "pillars": PILLARS,
    "status": "draft",
    "controls": [control(*row) for row in ROWS],
}

out = Path(__file__).parent / "controls" / "eu-ai-act.json"
out.write_text(json.dumps(pack, indent=2, ensure_ascii=False) + "\n")
print(f"wrote {out} — {len(pack['controls'])} controls")
