# CBUAE source archive — provenance

Initial law retrieved July 2026; the Enabling Technologies guidelines were
retrieved 2026-12-13 from the CBUAE rulebook. Titles and page counts are
pdfinfo/pdftotext-verified. Per PLAN.md §2.4, every control citation must
reference an archived document, not a live URL.

| File | Document | Origin URL |
|---|---|---|
| `federal-decree-law-6-2025-central-bank.pdf` | Federal Decree-Law No. (6) of 2025 on the Central Bank of the UAE (123 pages). Supplies the licensing, governance, reporting, examination and sanctions perimeter. Article 184 sets the one-year reconciliation deadline; the law itself contains no AI provisions. | `https://www.centralbank.ae` (rulebook/laws) |
| `enabling-technologies-guidelines-2021.pdf` | Guidelines for Financial Institutions Adopting Enabling Technologies (41 pages), issued 15 Nov 2021, status In-Force. Section 3, "Big Data Analytics and Artificial Intelligence (AI)", paragraphs 3.92–3.114, is the spine of the `cbuae-ai` pack (**built** — 23 paragraph-cited controls). | https://rulebook.centralbank.ae/sites/default/files/en_net_file_store/CBUAE_EN_2413_VER1.pdf |

## Why the AI pack cites the 2021 guidelines

PLAN.md §2.2 named a "February 2026 CBUAE guidance note" as the intended
source, but that note is not archived and could not be retrieved. The in-force
2021 guidelines carry the operative AI obligations with numbered clauses —
materiality, governance, design, management/monitoring, ethics and customer
protection — so the pack cites the text that exists. If the 2026 note is later
obtained, it becomes a separate source and can add or supersede controls; it
must not be described as already reviewed.

## Still missing

- **UAE PDPL** (Federal Decree-Law 45/2021) and its Executive Regulations — no
  pack; the policy overlap with PDPL-KSA is a Phase 3 factoring job (§7.2).
- **CBUAE Model Management Standards** — cross-referenced by the guidelines but
  not archived; model-validation controls are scored from the guidelines only.
- **Dubai AI Seal / UAE AI Ethics Self-Assessment** — accreditation and
  voluntary questionnaire; no source archived, so no pack and no claim.
