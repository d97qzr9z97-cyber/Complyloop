# SDAIA self-assessment questions are embedded in the public Ethics PDF

**Found 2026-07-19 while wiring milestone 1.2b.** Materially reduces (but does not
eliminate) the founder blocker in PLAN §2.1 / §0.

`knowledge/sources/sdaia/ai-ethics-principles-v2.pdf` carries a self-assessment
checklist in its **appendices** — not just narrative principles. Extractable with
`pdftotext`, it contains **61 distinct coded questions**:

| Prefix | Count | Lifecycle stage |
|---|---|---|
| `PD.n` | 28 | Plan and Design |
| `DM.n` | 20 | Deploy and Monitor |
| `BV.n` | 13 | Build and Validate |

Each question is tagged with the principle it serves (e.g. "Accountability &
Responsibility") and appears in the appendix tables with a Yes/No answer column.

Example (already used as the citation for control `SDAIA-ACC-04`):
- `PD.4` — "Did you design an operation and governance strategy to abort or
  intervene in the system when the system doesn't work in an intended way?"
- `PD.2` — "Does your AI system design prevent overconfidence in or overreliance
  on the AI system with necessary human intervention mechanisms?"

## Why this matters

1. **1.3b (full pack):** these 61 questions are a ready-made control skeleton
   already mapped to principle + lifecycle stage. Extract them alongside the
   narrative controls; they show what SDAIA actually asks entities to attest to.
2. **1.4 (intake):** `packages/intake/definitions/sdaia-intake.json` should be
   rebuilt around these ids (keep our `Q-*` ids as the internal key, add the
   SDAIA code — e.g. `PD.4` — as a `source_ref` so the report can cite it).
3. **Still a founder task:** this is the appendix checklist from the *published
   document*, which is not guaranteed identical to the live questionnaire on
   dgp.sdaia.gov.sa (the online tool may have been revised, scored, or extended).
   Registering and capturing the live question set remains the authoritative step;
   this appendix is the high-quality interim substitute.

## Extraction command

```bash
pdftotext knowledge/sources/sdaia/ai-ethics-principles-v2.pdf - \
  | grep -oE "^(PD|BV|DM)\.[0-9]+$" | sort -u
```
The question text follows its code on the next non-empty lines; the principle name
precedes it. Tables repeat across stage sections, so dedupe by code.
