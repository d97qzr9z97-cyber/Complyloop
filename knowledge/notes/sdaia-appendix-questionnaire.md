# SDAIA self-assessment questions are embedded in the public Ethics PDF

**Found 2026-07-19 while wiring milestone 1.2b.** Materially reduces (but does not
eliminate) the founder blocker in PLAN §2.1 / §0.

`knowledge/sources/sdaia/ai-ethics-principles-v2.pdf` carries a self-assessment
checklist in its **appendices** — not just narrative principles. Extractable with
`pdftotext`, it contains **75 distinct coded questions** (an earlier note said 61 — that count came
from `pdftotext` and silently omitted the entire PID phase; see the warning below):

| Prefix | Count | Lifecycle stage |
|---|---|---|
| `PD.n` | 28 | Phase 1 — Plan & Design |
| `PID.n` | 14 | Phase 2 — Prepare Input Data |
| `BV.n` | 13 | Phase 3 — Build & Validate |
| `DM.n` | 20 | Phase 4 — Deploy & Monitor |

Each row also carries a **`Binding for Third-party` (Yes/No)** column — 44 of the 75
bind third parties. That subset is what a government entity demands of a vendor
bidding on an AI project, and it is carried onto every control as
`third_party_binding`.

⚠ **Extract by reading the rendered pages, not `pdftotext`.** Column offsets shift
between pages: three separate text-extraction attempts dropped the whole PID phase
and mis-assigned principles and binding values. The transcription now lives in
`packages/frameworks/sdaia/build-checklist-pack.py`.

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

Read pages 41-48 of the archived PDF directly (they render as clean tables) and update
the `Q` list in `packages/frameworks/sdaia/build-checklist-pack.py`, then re-run it —
it regenerates both the pack and the intake definition from that single source.
