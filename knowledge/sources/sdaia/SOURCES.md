# SDAIA source archive — provenance

Initial set retrieved 2026-07-19; the PDPL Implementing Regulations and NDMO
sources were retrieved 2026-12-13, after sdaia.gov.sa began serving those PDFs
directly. All titles are pdftotext-verified. Per PLAN.md §2.4, every control
citation must reference one of these archived documents, not a live URL.

| File | Document | Origin URL |
|---|---|---|
| `ai-ethics-principles-v2.pdf` | AI Ethics Principles (2025 edition). 7 principles × 4 lifecycle stages (Plan and Design / Prepare Input Data / Build and Validate / Deploy and Monitor); AI Risks 4-tier classification; Roles and Responsibilities (national + entity level). Spine of the sdaia-ethics pack. | https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf |
| `ai-adoption-framework-2024.pdf` | Artificial Intelligence Adoption Framework (maturity levels; score calibration + report language). | https://sdaia.gov.sa/en/SDAIA/about/Files/AIAdoptionFramework.pdf |
| `genai-guidelines-government-2024.pdf` | Generative AI Guidelines for Government. Appendix 2 is the 12-item checklist behind the `sdaia-genai` pack. | https://sdaia.gov.sa/en/SDAIA/about/Files/GenAIGuidelinesForGovernmentENCompressed.pdf |
| `genai-guidelines-public-2024.pdf` | Generative AI Guidelines for Public. | https://sdaia.gov.sa/en/SDAIA/about/Files/GenerativeAIPublicEN.pdf |
| `pdpl-english-2023.pdf` | Personal Data Protection Law, official English text (Royal Decree M/19 as amended by M/148, in force 14 Sep 2023). Spine of the pdpl-ksa pack (**built** — `packages/frameworks/pdpl-ksa`, 26 controls across Articles 4-41). | https://sdaia.gov.sa/en/SDAIA/about/Documents/Personal%20Data%20English%20V2-23April2023-%20Reviewed-.pdf |
| `pdpl-implementing-regulations-2023.pdf` | Implementing Regulation of the Personal Data Protection Law (27 pages). Operational rules behind the `pdpl-ir` pack: 30-day rights clock, notice content, consent records, processor clauses, 72-hour breach report, DPIA elements, DPO duties, RoPA fields (**built** — 22 controls). | https://sdaia.gov.sa/en/SDAIA/about/Documents/ImplementingRegulationPersonalDataProtectionLaw.pdf |
| `ndmo-data-management-pdpl-standards-2021.pdf` | NDMO Data Management and Personal Data Protection Standards, v1.5 (173 pages, 15 domains). Data Classification (DC) and Personal Data Protection (PDP) domains are the `ndmo` pack (**built** — 20 specifications); the other 13 domains are a stated gap. | https://sdaia.gov.sa/en/SDAIA/about/Documents/DataManagementPersonalDataProtectionStandards.pdf |
| `ndmo-data-classification-policy-2020.pdf` | NDMO Data Classification Policy (v1, 2020) — the four classification levels and handling rules referenced by DC.3.2. Interpretive source; the Standards are the control source. | https://sdaia.gov.sa/en/SDAIA/about/Documents/DataClassificationPolicy.pdf |
| `pdpl-transfer-risk-guideline-2025.pdf` | SDAIA Risk Assessment Guideline for Transferring Personal Data Outside the Kingdom (Feb 2025). Non-binding guidance supporting the Article 29 control. | https://sdaia.gov.sa/en/SDAIA/about/Documents/RisksTransferringDataOutsideKingdomEn.pdf |
| `pdpl-breach-procedural-guide-2024.pdf` | SDAIA Personal Data Breach Incidents Procedural Guide (Issue 1.0, Oct 2024). Operational guidance supporting the 72-hour breach control. | https://sdaia.gov.sa/en/SDAIA/about/Documents/PersonalDataBreachIncidents.pdf |
| `pdpl-controllers-guide-en.pdf` | SDAIA Guide to the Saudi PDPL for controllers/processors (interpretive aid, not citable as a control source on its own). | https://dgp.sdaia.gov.sa/wps/wcm/connect/f579bc32-fda8-47bd-bc6f-66b8cb77985c/ENG-Guide+to+the+saudi+PDP+law+for+controllersprocessors.pdf?MOD=AJPERES |

## Still missing

- **Official AI Ethics Self-Assessment questionnaire** — requires registration on
  the National Data Governance Platform (dgp.sdaia.gov.sa). Founder task; capture
  the full question set as the intake spec.
- **Sector-regulator rulebooks** (SAMA / CMA / CITC / MOH / NHIC) — not archived;
  `complyloop certify` lists them as gaps rather than inventing controls.
- **NDMO domains beyond DC and PDP** — the archived Standards contain all 15, but
  only the two product-relevant domains are scored. Adding a domain is a
  generator change, not a source problem.
- **EU and UAE sources** live in sibling directories: `../eu/SOURCES.md` (EU AI
  Act, archived from the Publications Office) and `../uae/SOURCES.md` (UAE PDPL,
  archived Arabic text with the reason no pack ships yet).
