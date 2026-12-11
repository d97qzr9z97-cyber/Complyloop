# ComplyLoop Provisional Compliance Review

**Review type:** source-grounded engineering and methodology review

**Status:** provisional; not a legal opinion, accreditation, certification, or
qualified compliance sign-off

**Prepared:** 2026-08-17

## Purpose

This packet makes the current product safe to demonstrate to investors while
preserving the distinction between:

- what the archived regulatory sources say;
- what ComplyLoop has implemented as an assessment method; and
- what still requires an independent compliance reviewer or founder evidence.

The product must continue to say **evidence-ready**, **readiness assessment**,
and **methodology draft**. It must not say compliant, certified, approved, or
legally sufficient.

## Evidence Reviewed

- `knowledge/sources/sdaia/ai-ethics-principles-v2.pdf`
- `knowledge/sources/sdaia/pdpl-english-2023.pdf`
- `knowledge/sources/sdaia/pdpl-controllers-guide-en.pdf`
- `knowledge/sources/sdaia/genai-guidelines-government-2024.pdf`
- `knowledge/sources/sdaia/genai-guidelines-public-2024.pdf`
- `knowledge/sources/sdaia/ai-adoption-framework-2024.pdf`
- `knowledge/sources/sdaia/SOURCES.md`
- `packages/frameworks/sdaia/controls/sdaia-ethics.json`
- `packages/frameworks/pdpl-ksa/controls/pdpl-ksa.json`
- `packages/docanalysis/rubrics/*.json`
- `packages/scoring/DESIGN.md`

## Provisional Determinations

### SDAIA pack

The pack is provisionally suitable for a **draft evidence-readiness
demonstration** because:

- it contains the 75 Annexure C control rows represented by the current pack;
- each control has a primary source citation;
- lifecycle stage, pillar, applicability, weight, remediation, and status are
  structurally validated;
- artifact-backed controls are reachable from rubric criteria;
- the pack remains fail-safe `status: draft`.

The following are methodology decisions, not direct quotations from the source,
and require review before client reliance:

- the 9/7/5 weight scheme;
- the choice of PD.3 and PD.14 as the only score gates;
- the detector-to-control mappings, especially `unpinned-model` to BV.11;
- treating detector silence as evidence for any hybrid control;
- the control-to-artifact mapping and its cluster-level scoring impact.

### PDPL-KSA pack

The pack is provisionally suitable for an **AI-system-focused PDPL overlay
demonstration**, not a general PDPL compliance assessment. This boundary must
remain visible in every demo.

The following remain provisional methodology decisions:

- the selected article coverage and activity-gated article set;
- the gate selection and gate weights;
- the distinction between AI-system evidence and organization-wide personal-data
  processing obligations;
- the treatment of cross-border transfer evidence pending the implementing and
  data-transfer regulations.

The archived PDPL text is not a substitute for the missing Implementing
Regulations, Data Transfer Regulations, or NDMO standards.

## Control-to-Artifact Review Method

The current mapping is considered **traceable but not independently validated**.
For each mapping, the provisional reviewer should verify all three links:

1. The pack control states the obligation and cites the primary source.
2. The artifact rubric criterion explicitly lists the control ID in
   `control_refs`.
3. The artifact outline and required inputs contain enough structure to test the
   obligation without treating a document title or declaration as evidence.

The repository's rubric tests currently enforce links (1) and (2) mechanically.
Link (3) remains a professional judgment. In particular, an artifact answer
can move many controls at once, so a client-facing reviewer must be able to
challenge each control individually. Per-control verdicts now reach scoring;
the artifact roll-up remains a conservative floor.

## Rubric Review Position

The ten rubrics are suitable for a demo as **reviewable draft rubrics**. They
must not be represented as assessor-approved criteria.

Current safeguards are appropriate:

- required criteria cap an artifact at `partial` when missing;
- lexical judging can show that a topic was addressed but cannot certify
  adequacy;
- model judging is opt-in and capped at `partial` in the CLI;
- every judgement stores analyzer, prompt version, rubric version, timestamp,
  output hash, and evidence spans;
- human entries outrank analyzed and declared entries.

The IA-02 criterion remains a review item because the seed corpus is too small
to establish reliable cue coverage. Do not lift the local-model ceiling based
on the current corpus.

## Demo-Safe Claims

The presenter may say:

- “ComplyLoop scans locally and produces a reproducible evidence-readiness
  assessment.”
- “The tool separates what is evidenced from what the organization claims.”
- “The report shows which controls are open, partial, or satisfied under the
  current draft methodology.”
- “The local model is optional, locally executed, hash-verified, and unable to
  certify a document by default.”
- “The current packs are source-grounded drafts awaiting qualified review.”

The presenter must not say:

- “The customer is compliant.”
- “The report is a certification.”
- “The pack is approved by SDAIA, NDMO, or a regulator.”
- “The score is a legal determination.”
- “The local model has been validated on production documents.”

## Review Handoff

An independent reviewer should receive this packet plus:

- the two pack JSON files;
- the ten rubric JSON files;
- the source archive and extraction notes;
- the generated sample report in English and Arabic;
- the evaluation output and its stated limitations;
- the red-to-green E2E fixture results;
- the open questions listed in `PLAN.md §0.6` and `§9`.

The reviewer should either approve or amend the methodology decisions, record
their name and date, and only then change pack/rubric status to `reviewed`.
