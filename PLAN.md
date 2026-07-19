# ComplyLoop — Build Plan

**Product:** AI governance evidence engine for the GCC. A client-side scanner detects AI usage
in a codebase, a server-side engine merges scan findings with intake answers and uploaded
documents, scores the client against regulatory frameworks (SDAIA first, then CBUAE and PDPL,
then EU AI Act), and generates the missing evidence documents (English + Arabic), each
self-checked against a rubric until it passes.

**This document is self-contained.** Any coding agent or engineer should be able to build the
product from this file alone. Read the whole file before starting any phase.

---

## 0. Current state & handoff (updated 2026-07-19)

**Repo:** private, github.com/d97qzr9z97-cyber/Complyloop, branch `main`.
Run `pnpm install && pnpm test && pnpm typecheck` first — **110 tests across 6 packages**
must pass before and after your changes. Node ≥20, pnpm 9 (via corepack).

⚠ **Uncommitted work on disk (as of 2026-07-19):** `packages/cli/`, `packages/intake/`,
and the 1.2b changes are untracked/unstaged — the last commit is `d009bba` (milestone 1.5).
Commit before branching off, or you will build on sand.

**Done (see §9 checklist for detail):** 1.0 monorepo + §4 schemas (`packages/shared`,
with JSON Schema export via `pnpm schemas:export`); 1.1 scanner decision = wrap
`@systima/comply` (`knowledge/notes/scanner-decision.md`); 1.2 first four detectors
(`packages/detectors` — engine-agnostic, consume `ScanContext`); 1.5 scoring engine
(`packages/scoring` — pure `score()`, golden + property tests); 1.4 intake module
(`packages/intake` — definition format, SDAIA intake JSON, resolver, markdown
renderer); CLI (`packages/cli` — `complyloop scan` emits the §4.1 findings file via
the wrapped engine; `complyloop score` prints the §5 1.6 terminal teaser); 1.2b
remaining four detectors (all 8 of §5 1.2 now built); 1.3a SDAIA sources archived
(`knowledge/sources/sdaia/SOURCES.md`); 5A.2 CBUAE deadline verified (§2.2);
**12-control** cited SDAIA stub pack (`packages/frameworks/sdaia/controls/`).

**Key wiring facts a new agent must know:**
- Detectors do NOT import the scan engine. They take `ScanContext` (files + AI call
  sites); `packages/cli/src/engine.ts` is the ONLY file importing `@systima/comply`
  and `translate.ts` converts its `ScanResult` (`AiUsageDetection[]`) into it. This
  isolation is deliberate — see 1.1 notes.
- Engine quirks (learned wiring the CLI): `@systima/comply` v0.3.1 only surfaces raw
  detections when a config declares covering scopes — discovery mode collapses them
  into one warning — so `engine.ts` synthesizes a catch-all config in a temp dir
  (never in the client tree). Detection `lineNumber` is the IMPORT line, not the
  exact call line. **FIXED 2026-07-19** — `translate.ts` no longer trusts
  `lineNumber`: `detectionsToCallSites()` searches each flagged file for an
  `INVOCATION` pattern and emits one `AiCallSite` per real call, so
  `ScanContext.callSites` now means *invocations only*. Import-level evidence
  moved to `ScanContext.aiFiles` (used by the repo-level detectors `no-eval-tests`
  and `missing-disclosure` via `aiFilesOf()`), so a repo whose call pattern we
  don't recognize still registers as using AI instead of vanishing.
  Was confirmed broken on `~/ops/career-ops/gemini-eval.mjs` (442 lines, import
  line 49, real call line 296 with logging at 283): 3 of 4 findings were false.
  After the fix `unlogged-model-call` correctly disappears and the rest anchor on
  line 296. That exact shape is pinned as a regression test in `translate.test.ts`.
  **Precision rule for `INVOCATION`:** generic members (`run`, `call`, `stream`)
  are deliberately excluded — a wrong call site becomes a wrong finding, while a
  missed exotic pattern only costs recall (§5 1.2).
- `score()` (packages/scoring) takes `{pack, profile, evidence}` where `evidence` has
  `detector_findings` (detector id → fired?), `intake` (question id → state), and
  `documents` (artifact type → state). Missing evidence resolves to `open`, never
  satisfied. Gates rank first in the gap plan. Output is schema-parsed internally.
- Fixture sources must not contain comments naming their violations — detector
  heuristics read nearby text (learned in 1.2, re-hit in 1.2b where `ui.ts`'s own
  comment contained "disclosure"). Violations are named only in the fixture README.
- Detector-heuristic lessons from 1.2b, worth reusing:
  (a) generic tokens false-positive on SDK paths — `chat` matched
  `client.chat.completions.create`, so `missing-disclosure` uses narrow UI tokens;
  (b) suppression tokens must be human-SPECIFIC — a bare `approve` is the *model*
  deciding (`result === "approve"`), not a person, so `no-human-checkpoint` requires
  human/manual/reviewer/escalation semantics; (c) camelCase identifiers have no word
  boundary before the inner word (`queueForHumanReview`), so those regexes drop the
  leading `\b` and go case-insensitive; (d) `data-residency-signal` only flags
  regions it positively recognizes as foreign — unknown strings are never flagged.
- `packages/cli/test/helpers.ts` `fakeEngine().walk()` hardcodes a fixture file
  list; add new fixture files there or the fake silently hides detectors.
- Findings may legitimately have no `system` (§4.1 makes it optional): e.g. a
  residency signal in a config file with no AI detection, or repo-level findings.
- Workspace packages export TS source directly (`main: ./src/index.ts`) — no build
  step needed for tests; `packages/shared` keeps a `build` script for later publishing.
- Timestamps are caller-supplied everywhere (determinism/reproducibility, §8.6).

**Next milestones, in order (nothing else blocks them):**
1. **1.6 report** — HTML→PDF from an `AssessmentResult`; layout spec in §5 1.6 and
   the scorecard mockup concept in §1.4/§1.5. (Terminal teaser already done in CLI.)
   Highest value now: it is the paid deliverable, and every upstream piece feeds it.
2. **1.3b full SDAIA pack** — mine `knowledge/sources/sdaia/*.pdf` (already archived)
   into ~60–120 controls; keep the stub pack's id scheme; consider a
   `lifecycle_stage` field (the source is organized as 7 principles × 4 stages).
   **Start from `knowledge/notes/sdaia-appendix-questionnaire.md`** — the ethics PDF's
   appendices contain SDAIA's own 61-question self-assessment checklist (PD/BV/DM
   codes), already mapped to principle + lifecycle stage. Reconcile
   `packages/intake/definitions/sdaia-intake.json` against those codes.
3. **1.7 e2e** — red→green on the fixture, wired into CI. Note the fixture now seeds
   all 8 detectors; a real-engine run scores **0/100 RED, 12 gaps, capped by
   SDAIA-ACC-01 + ACC-02**. The red→green script must therefore also supply intake
   answers and documents, not just fix code.
4. **Distribution** — DONE for local use: `packages/cli/bin/complyloop.mjs` is a
   launcher, installed with `ln -s .../packages/cli/bin/complyloop.mjs ~/.local/bin/complyloop`,
   so `complyloop scan .` works from any directory. It shells out to the local tsx
   because the workspace exports TS source with no build step — for npm publication,
   add a `tsc` build and point `bin` at `dist/main.js` instead.

**Founder-only open items:** register on dgp.sdaia.gov.sa and capture the official
self-assessment question set (**partially de-risked** — the published ethics PDF's
appendices already contain a 61-question checklist, see
`knowledge/notes/sdaia-appendix-questionnaire.md`; the live tool may differ, so the
capture is still the authoritative step); obtain PDPL Implementing Regulations
(download refused); human compliance review of the pack before any real client
(§2.4.5) — note two controls now cite PDPL, so the reviewer should be comfortable
with both the ethics framework and PDPL.

---

## 1. Product summary

### 1.1 The loop

```
discover → classify → score → gap plan → generate evidence → human review → re-scan → monitor
```

### 1.2 The three evidence sources

Regulatory controls are satisfied from three sources. No single source is sufficient
(the codebase covers only ~20–30% of controls in frameworks like SDAIA's):

| Source | Share of controls | Mechanism |
|---|---|---|
| Codebase & infra | ~20–30% | CLI scanner run by the client in their environment |
| Organizational facts | ~40% | Structured intake questionnaire |
| Documents | ~30–40% | Client uploads existing docs; engine scores them; engine generates missing ones |

### 1.3 The trust boundary (non-negotiable architecture rule)

- **Client side:** the scanner runs locally, source code NEVER leaves the client's
  environment. The scanner emits a findings file (JSON of control-mapped facts — file
  paths, counts, categories — no source snippets beyond a configurable ≤120-char context
  line the client can strip with `--no-context`).
- **Server side:** rubrics, control weights, scoring logic, and the evidence generator
  live server-side only. The CLI must never contain the full rubric — it is the moat and
  ships in no binary.

### 1.4 Scoring model

- Score 0–100 per framework. Zones: **red 0–49** ("not tender-ready"), **yellow 50–79**
  ("conditional"), **green 80–100** ("evidence-ready"). Never use the word "compliant"
  in output — always "evidence-ready". This is a legal-liability rule, not a style rule.
- Controls are grouped under the framework's own pillars (for SDAIA: its 7 AI Ethics
  Principles). Headline score = weighted roll-up of pillar sub-scores.
- **Gate controls:** designated controls (e.g. "no impact assessment exists for a
  high-impact system", "no accountable AI owner named") cap the total score at 49
  regardless of other points, until cleared.
- Gap plan is ranked by points-per-effort: each open control shows `+N points`,
  estimated effort, and remediation type (`document — generated by engine` or
  `code fix — PR-able`).

### 1.5 Business model context (informs build priorities)

Free CLI + free headline score → paid full report (~$3–7k) → paid readiness engagement
($25–60k: generated evidence pack + code fixes + re-scan to green) → monitoring retainer
($1.5–4k/mo). First engagements are run manually by the founder with the pipeline running
locally; the web platform is Phase 2+. Build order follows revenue order.

**Positioning vs. official self-assessment tools:** both SDAIA (National Data Governance
Platform) and the UAE (ai.gov.ae / Digital Dubai) offer free self-assessment questionnaires
that output a self-graded score. ComplyLoop does not compete with these — it is positioned
as the thing that makes the self-assessment survivable: "the official tool tells you what
to claim; ComplyLoop makes the claims true and provable." The free scan's hook is the
delta between the client's self-declared score and their evidence-backed score
("your self-assessed 85 is an evidence-backed 46"), not a standalone score.

---

## 2. Knowledge base — where the regulatory content comes from

**Rule:** every control in a framework pack must cite its primary source (document title,
section/article, publication date, URL). A control without a citation is a bug.
All URLs below were live as of July 2026 — re-verify at build time; SDAIA reorganizes
its site periodically. Archive every source PDF into `knowledge/sources/` (see §3)
so the rubric is reproducible even if URLs die.

### 2.1 SDAIA (Saudi Arabia) — Phase 1

| Source | What it provides | Where |
|---|---|---|
| **AI Ethics Principles** (v2, 2025 update) | The 7 principles + implementation controls scaled by risk tier. This is the spine of the SDAIA pack. | `https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf` |
| **AI Adoption Framework** (Sept 2024) | 4 maturity levels; useful for score calibration and report language. | `https://sdaia.gov.sa/en/SDAIA/about/Files/AIAdoptionFramework.pdf` |
| **AI Ethics Self-Assessment tool** | The official questionnaire on the National Data Governance Platform. Its question list defines what evidence SDAIA actually asks for — mirror its structure in the intake module. Requires registration; capture the question set manually. | `https://dgp.sdaia.gov.sa` → services → AI Ethics Assessment |
| **Generative AI Guidelines** (2024, one for government, one for public) | Gen-AI-specific controls (disclosure, acceptable use, data handling). | sdaia.gov.sa publications page |
| **PDPL + Implementing Regulations** | Personal-data controls that AI systems inherit (lawful basis, cross-border transfer, breach notification). Enforced by SDAIA; fines up to SAR 5M. | `https://sdaia.gov.sa` and `https://dgp.sdaia.gov.sa` (PDPL self-assessment service) |
| **NDMO Data Governance standards** | Data classification/quality standards government entities and their vendors must meet; AI systems inherit them. | National Data Management Office publications via sdaia.gov.sa |

Secondary/context sources (not citable as controls, useful for interpretation):
law-firm client alerts on PDPL enforcement, the SDAIA accreditation scheme pages, and
Saudi "Year of AI 2026" announcements. A dedicated Saudi AI law is expected ~2027 —
the pack schema must make adding it cheap.

### 2.2 CBUAE (UAE) — Phase 3

| Source | What it provides | Where |
|---|---|---|
| **CBUAE Guidance on AI** (Feb 2026 guidance note) | Controls for all licensed UAE financial institutions: governance, model risk management, oversight, third-party AI. The spine of the CBUAE pack. | `https://www.centralbank.ae` → rulebook (`rulebook.centralbank.ae`) |
| **UAE PDPL** (Federal Decree-Law 45/2021) + Executive Regulations | Personal-data controls. | UAE Legislation portal / `https://u.ae` |
| **UAE Charter for the Development & Use of AI** + national AI Ethics Principles | National AI principles the self-assessment tools grade against. | `https://ai.gov.ae` |
| **UAE AI Ethics Self-Assessment Tool** (AI Office + Digital Dubai variant, beta) | Voluntary, non-binding questionnaire scoring fairness/accountability/transparency/explainability. Mirror its question structure in the UAE intake, exactly as with SDAIA's tool. | `https://ai.gov.ae/aiethics-self-assessment/`, `https://www.digitaldubai.ae/self-assessment` |
| **Dubai AI Seal** (Dubai Centre for AI) | Accreditation with six tiers (E–S); **required for companies partnering on UAE/Dubai government AI projects** — the UAE mirror of SDAIA accreditation gating tenders. Evaluation criteria (activities, AI staffing, projects, partnerships) define a second buyer trigger and evidence checklist. | `https://dub.ai/en/ai-seal/` |
| CBUAE Model Management Standards & existing risk-management standards | Model-risk controls that predate the AI guidance and are cross-referenced by it. | rulebook.centralbank.ae |

**✓ Verified against primary text (July 2026)** — Federal Decree-Law No. (6) of 2025
(issued 8 Sept 2025, in force day after Gazette publication; repeals the 2018 Central Bank
law). Archived at `knowledge/sources/cbuae/federal-decree-law-6-2025-central-bank.pdf`.
- **Article 184:** all persons subject to the law must reconcile their positions within
  **one (1) year of entry into force** → deadline ≈ mid-September 2026. The Board may
  extend the period.
- **Sanctions article:** administrative fines on a violating LFI up to **AED 1,000,000,000**,
  plus base-rate penalties, 10× funds involved, and personal fines on Authorized Individuals.
- **Critical nuance:** the law itself contains **no AI provisions**. The Art. 184 deadline
  covers reconciliation with the law generally; AI obligations come from the Feb 2026
  guidance note (a supervisory/examination expectation backed by the same sanctions
  machinery). Pitch precisely: "Art. 184 reconciliation is due September; the AI guidance
  note is what examiners test your governance against." Never claim a statutory
  "AI compliance deadline" — vendor blogs overstating this will be corrected by
  clients' lawyers; precision is the differentiator.

### 2.3 EU AI Act — Phase 3 (pack only, lowest priority)

| Source | What it provides | Where |
|---|---|---|
| **Regulation (EU) 2024/1689** full text, esp. Articles 5–50 + Annexes III/IV | Risk classes, high-risk obligations, technical-documentation requirements. High-risk obligations apply from Aug 2026. | `https://artificialintelligenceact.eu` (explorer) and EUR-Lex |
| EU AI Act Compliance Checker | Official-adjacent questionnaire logic to mirror. | `https://artificialintelligenceact.eu/assessment/eu-ai-act-compliance-checker/` |
| `systima-ai` open-source repos | Already map code findings to EU AI Act articles — reuse their mapping as a starting point. | `https://github.com/systima-ai` |

### 2.4 Knowledge-base construction protocol (applies to every framework)

1. Download and archive every primary source PDF into `knowledge/sources/<framework>/`.
2. Extract every requirement into a **control** record (schema in §4.2). One requirement
   = one control. Cite section/article.
3. Classify each control's `evidence_source`: `scan` | `intake` | `document`.
4. Assign `pillar`, `weight` (1–10), `gate` (bool), `effort` (days, rough), and for
   `document` controls the `artifact_type` it maps to (see §4.3).
5. Have the pack reviewed by a human with compliance knowledge before it scores a real
   client. Mark unreviewed packs `status: draft` and print a draft watermark on reports.
6. Log framework-version: packs are versioned (`sdaia-ethics@2025.1`); a report records
   which pack version scored it.

---

## 3. Repository layout

Monorepo, TypeScript, pnpm workspaces. (TypeScript because the chosen scanner
foundation `@systima/comply` is TS; see §5.1.)

```
complyloop/
├── PLAN.md                     # this file
├── packages/
│   ├── cli/                    # `complyloop` CLI — the only client-side artifact
│   ├── detectors/              # GCC-specific detectors layered on the scan engine
│   ├── frameworks/             # framework packs (SDAIA, PDPL-KSA, CBUAE, PDPL-UAE, EUAIA)
│   ├── scoring/                # scoring engine: weights, gates, zones, roll-up
│   ├── intake/                 # questionnaire definitions + answer ingestion
│   ├── docanalysis/            # uploaded-document classification & rubric scoring
│   ├── generator/              # evidence-pack generation + self-check loop (EN/AR)
│   ├── report/                 # scorecard + gap plan rendering (HTML/PDF, EN/AR)
│   └── shared/                 # types, schemas (zod), findings format
├── knowledge/
│   ├── sources/<framework>/    # archived primary-source PDFs (git-lfs)
│   └── notes/                  # extraction notes, open questions per framework
├── apps/
│   └── platform/               # Phase 2 web app (upload, vault, dashboard)
└── e2e/
    └── fixtures/               # synthetic "client" repos for end-to-end tests
```

Conventions: conventional commits; files ≤800 lines; new behavior gets tests (vitest);
zod validation at every system boundary (findings files, intake answers, pack files are
all external input); no secrets in code — env vars validated at startup.

---

## 4. Core data contracts (build these first — everything hangs off them)

All schemas defined in `packages/shared` with zod, exported as both TS types and JSON
Schema (so non-TS tools can validate).

### 4.1 Findings file (CLI output → platform input)

```jsonc
{
  "complyloop_findings": "1.0",          // format version
  "scan": { "tool_version": "0.3.0", "started_at": "...", "repo_label": "acme/backend",
             "commit": "abc123", "file_count": 1240, "context_included": true },
  "systems": [                            // detected AI systems (grouped findings)
    { "id": "sys-1", "label": "credit-scoring-v2", "kind": "ml_model|llm_api|agent|other",
      "frameworks_detected": ["openai", "sklearn"], "entry_points": ["src/scoring/model.py"] }
  ],
  "findings": [
    { "id": "f-001",
      "detector": "unlogged-model-call",   // detector id, stable across versions
      "system": "sys-1",
      "severity": "high|medium|low|info",
      "locations": [{ "path": "src/api/score.ts", "line": 88 }],
      "count": 14,
      "context": "optional ≤120-char line, stripped by --no-context",
      "data": {}                            // detector-specific structured payload
    }
  ]
}
```

### 4.2 Control (the unit of every framework pack)

```jsonc
{
  "id": "SDAIA-ACC-03",
  "framework": "sdaia-ethics", "pack_version": "2025.1",
  "pillar": "accountability",             // one of the framework's pillars
  "title_en": "An accountable owner is designated for each AI system",
  "title_ar": "...",
  "requirement_en": "full requirement text, paraphrased",
  "citation": { "doc": "SDAIA AI Ethics Principles v2", "section": "4.6.2",
                "url": "https://...", "retrieved": "2026-07-20" },
  "evidence_source": "scan|intake|document",
  "satisfied_by": {
    "detectors": ["..."],                 // if scan: detector ids whose absence/presence satisfies it
    "intake_questions": ["Q-ACC-01"],     // if intake
    "artifact_types": ["governance-policy"] // if document
  },
  "applicability": { "risk_tiers": ["high","limited"], "system_kinds": ["ml_model","llm_api"] },
  "weight": 8,                             // 1–10
  "gate": true,                            // caps score at 49 while open
  "effort_days": 3,
  "remediation_type": "document|code|process",
  "remediation_en": "one-paragraph action description",
  "status": "draft|reviewed"
}
```

### 4.3 Artifact types (what the generator can produce)

Initial set — every `document` control maps to one of these:
`ai-governance-policy`, `ai-system-inventory`, `impact-assessment`,
`human-oversight-procedure`, `testing-record`, `incident-register`,
`vendor-register`, `data-protection-record`, `disclosure-notice`,
`training-record`. Each artifact type has: a template outline, a set of required
inputs (facts from scan/intake), and a **generation rubric** (checklist the
self-check loop scores drafts against, ≥0.9 pass threshold).

### 4.4 Assessment result

```jsonc
{
  "client": "...", "pack": "sdaia-ethics@2025.1", "assessed_at": "...",
  "inputs": { "findings_file": "sha256:...", "intake_id": "...", "documents": ["..."] },
  "score": 46, "zone": "red", "capped_by_gates": ["SDAIA-ACC-07"],
  "pillars": [{ "pillar": "accountability", "score": 31, "max": 100 }],
  "controls": [{ "id": "SDAIA-ACC-03", "state": "open|partial|satisfied|not_applicable",
                 "points_available": 9, "evidence": ["f-001", "doc-4", "Q-ACC-01"] }],
  "gap_plan": [{ "control": "SDAIA-ACC-03", "points": 9, "effort_days": 1,
                 "remediation_type": "document", "rank": 1 }]
}
```

---

## 5. Phase 1 — SDAIA scanner + score + report (the sellable MVP)

**Goal:** `complyloop scan` runs on a client repo, the founder runs the assessment
pipeline locally (no web platform), and out comes the SDAIA readiness report:
score/zone, pillar breakdown, gate warnings, ranked gap plan, PDF in English
(Arabic in 1.6). This is enough to run paid engagements manually.

**Definition of done for the phase:** a synthetic client repo in `e2e/fixtures/` goes
from red (46) to green (84) purely by applying the gap plan's remediations, and every
score change is explained by named controls.

### 1.0 Foundation (do first)

- Scaffold the monorepo (§3), CI (lint, typecheck, vitest), and `packages/shared`
  with the four schemas in §4. Acceptance: schemas round-trip zod ⇄ JSON Schema;
  fixture files validate.

### 1.1 Scanner foundation evaluation

- Clone `https://github.com/systima-ai/comply` (npm `@systima/comply`, Apache 2.0)
  and `https://github.com/ark-forge/mcp-eu-ai-act` (MIT, reference only).
- Verify the Apache 2.0 license covers the detection engine itself, not just a CLI
  shell. **Decision point:** if the programmatic API exposes AST-level detections →
  wrap it as a dependency in `packages/cli`. If the engine is too EU-coupled or the
  license boundary is unfavorable → build a minimal own engine on `web-tree-sitter`
  (imports + call-chain for the top 15 AI frameworks is enough for MVP; Systima's
  detector list is the spec). Record the decision in `knowledge/notes/scanner-decision.md`.
- Acceptance: running the chosen engine on a fixture repo yields framework detections
  mapped into the §4.1 findings format.

### 1.2 GCC detectors (`packages/detectors`)

Detectors beyond generic framework detection, each emitting stable detector ids:

| Detector | What it finds | Feeds controls about |
|---|---|---|
| `unlogged-model-call` | model API calls with no logging in call chain | auditability |
| `pii-in-prompt` | personal-data-shaped identifiers flowing into prompt/inference inputs | PDPL, privacy |
| `no-human-checkpoint` | automated decision paths with no human-approval branch | human oversight |
| `unpinned-model` | model ids/versions not pinned | reliability |
| `no-eval-tests` | absence of test files exercising model outputs | testing/reliability |
| `data-residency-signal` | cloud SDK regions / endpoints outside KSA or UAE | data residency |
| `missing-disclosure` | user-facing AI surfaces (chat UI, generated content) with no disclosure string | transparency |
| `no-kill-switch` | no feature-flag/disable path around model calls | safety |

Heuristic precision over recall: a false "finding" in a sales report is worse than a
miss. Each detector ships with fixture-based tests (positive + negative cases).
Acceptance: precision ≥0.9 on fixtures.

### 1.3 SDAIA framework pack (`packages/frameworks/sdaia`) — **the moat, largest work item**

- Execute §2.4 against the §2.1 sources. Expect roughly 60–120 controls across the
  7 pillars (fairness, privacy & security, humanity, social benefit, transparency,
  accountability, reliability & safety) + a PDPL-KSA overlay pack (~20–40 controls)
  since Saudi engagements always bundle PDPL.
- Include the official self-assessment questionnaire structure as the skeleton for
  the intake definitions (§1.4 below).
- Mark the pack `status: draft` until human-reviewed; reports from draft packs carry
  a visible "methodology draft" watermark.
- Acceptance: every control validates against §4.2; every control has a citation;
  ≥1 control exists per pillar per evidence_source where the source material supports it;
  gate controls list reviewed and justified in `knowledge/notes/sdaia-gates.md`.

### 1.4 Intake module (`packages/intake`)

- Questionnaire definition format (sections, question types: boolean / select /
  multi / text / file-reference, conditional visibility, `control_refs`).
- SDAIA intake mirroring the official self-assessment flow + the organizational
  controls the scanner can't see. Target ≤45 min to complete.
- MVP delivery: a markdown/CLI-form questionnaire the founder walks through with the
  client on a call; answers saved as a validated JSON file. No web UI yet.

### 1.5 Scoring engine (`packages/scoring`)

- Pure functions: `(findings, intake_answers, document_scores, pack) → assessment_result`
  per §4.4. Deterministic, no LLM in the scoring path.
- Implements applicability filtering (controls not applicable to the client's system
  kinds/risk tiers are excluded from the denominator), weights, gate caps, zones,
  and the points-per-effort gap ranking.
- Acceptance: property tests (score monotonically non-decreasing as controls close;
  gates cap correctly; N/A controls don't dilute), plus a golden-file test on the
  e2e fixture.

### 1.6 Report (`packages/report`)

- HTML → PDF (playwright print). Layout: headline score + zone bar with marker,
  gate warning banner, 7 pillar cards, ranked gap list (each row: +points, action,
  pillar, citation id, effort, remediation type), footer "top N of M actions,
  full plan reaches X in ~Y weeks".
- English first; Arabic (RTL) version in this phase if capacity allows, otherwise
  first item of Phase 2. All strings externalized from day one (`en.json`/`ar.json`).
- Terminal summary in the CLI shows headline score + zone + top 3 gaps only
  (the teaser); the full report is generated by the founder-run pipeline (the paywall).

### 1.7 End-to-end proof

- Build `e2e/fixtures/acme-fintech/`: a synthetic Node/Python repo with seeded
  violations (unlogged OpenAI calls, PII in prompts, no eval tests, us-east-1
  endpoints) + a filled intake + 2 sample documents (one passing, one failing).
- Script the red→green journey; wire into CI.
- Run the pipeline against 2–3 real repos you own to shake out false positives.

**Phase 1 sequencing note:** 1.3 (the pack) is independent of 1.1/1.2 (the scanner)
and is the long pole — start both streams in parallel. 1.5 needs 1.3's schema but can
develop against a stub pack of ~10 controls.

---

## 5A. Parallel track — CBUAE mini-pack (manual, no tooling)

**Why:** the CBUAE guidance note (Feb 2026) explicitly expects licensed FIs to self-assess
and close gaps, and a possible **Sept 16, 2026 regularization deadline** (verify — see §2.2
warning) puts exchange houses, finance companies, and payment providers in gap-analysis
mode *now* — before Phase 1 tooling can exist. This track captures that demand as pure
founder-led service revenue that funds the build. It must not delay Phase 1 engineering.

**Scope (deliberately tool-free):**
1. Extract the CBUAE guidance note's requirements into a checklist document
   (~30–60 items: governance framework, board accountability, annual bias testing,
   security/privacy-by-design, third-party AI due diligence, consumer human-review
   rights, disclosure). Use the §4.2 control schema in a spreadsheet/markdown so it
   converts directly into the Phase 3 CBUAE pack later — nothing is throwaway.
2. Verify the Sept 16 deadline against the CBUAE law's primary text (founder task).
3. Offer: "CBUAE AI gap assessment" — founder-led, checklist-driven, fixed-fee,
   2-week turnaround, deliverable is a gap report + prioritized remediation list.
   Target buyers: smaller LFIs (exchange houses, finance companies, insurtechs) that
   can't afford Big 4 on an 8-week clock.
4. Any documents drafted for these clients follow the §8 rules (draft watermark,
   human sign-off, "evidence-ready" language) even without the generator.

**Exit:** after the deadline wave, the checklist becomes the seed of the Phase 3.1
CBUAE pack and the engagement letters/templates become platform fixtures.

---

## 6. Phase 2 — evidence generator + document analysis + minimal platform

**Goal:** the engine closes the gaps it finds. This turns the diagnostic into the
$25–60k engagement product.

### 2.1 Document analysis (`packages/docanalysis`)

- Ingest PDF/DOCX (English + Arabic), classify into an artifact type (§4.3), score
  against that artifact's rubric with an LLM judge, emit per-control
  `satisfied|partial|open` with quoted evidence spans.
- Every LLM judgment records model, prompt version, and rubric version. A human
  reviewer can override any judgment; overrides are stored and outrank the model.

### 2.2 Evidence generator (`packages/generator`)

- For each open `document` control: draft the artifact from its template outline +
  client facts (scan findings, intake answers) → self-check against the generation
  rubric → revise → repeat until ≥0.9 or 5 iterations (then flag for human).
- Bilingual: generate English, then produce Arabic as a *parallel authored version*
  reviewed against the same rubric — not a machine-translation pass. Regulatory
  Arabic register matters; budget a bilingual compliance reviewer for sign-off.
- Hard rule carried into the product: generated documents are **drafts** until a
  named human approves them; every artifact footer records generation metadata and
  approver. Never emit an artifact claiming legal compliance.

### 2.3 Code-fix remediations

- For the top code detectors (logging, model pinning, disclosure strings,
  kill-switch flags): generate patch files/PR descriptions the client applies.
  Start with the 3 highest-frequency detectors only.

### 2.4 Minimal platform (`apps/platform`)

Only what engagements need: authenticated findings-file upload, document vault,
intake as a web form, assessment history with score chart, report download.
Web UI in EN + AR. No self-serve billing yet — invoicing is manual.

### 2.5 Monitoring (retainer mechanics)

- Scheduled re-scan via a client-side cron/CI job posting findings files;
  score-delta alerts ("new AI usage detected in repo X — 3 new open controls").
  GitHub App read-only integration is optional here, not before.

---

## 7. Phase 3 — CBUAE + PDPL-UAE packs, then EU AI Act

**Goal:** prove the framework-pack abstraction: adding a framework = authoring a pack
+ (maybe) a few detectors, with zero engine changes.

- **3.1 CBUAE pack** from §2.2 sources: model-risk-management controls, board
  accountability, third-party AI register. New detectors likely needed:
  model-validation artifacts, champion/challenger patterns. Buyer: smaller UAE FIs
  (exchange houses, finance companies, insurtechs).
- **3.2 PDPL-UAE pack** — heavy overlap with PDPL-KSA; factor shared controls into a
  `pdpl-common` base with per-jurisdiction overlays.
- **3.3 Multi-framework reporting:** one scan, N scores ("71 CBUAE / 38 EU AI Act")
  — the cross-sell screen.
- **3.4 EU AI Act pack**, seeded from systima-ai's article mappings. Lowest priority:
  most crowded space; exists mainly to serve GCC companies selling into the EU.
- **3.5 Continuous regulatory watch:** a recurring job that checks source URLs for
  document changes and opens a "pack update needed" issue. The Saudi AI law
  (expected ~2027) lands as `sdaia-ai-law@vX` — a new pack, not a rewrite.

---

## 8. Cross-cutting rules (all phases)

1. **Language discipline:** output says "evidence-ready", "readiness score",
   "gap" — never "compliant/compliance achieved". Engagement letters (business side)
   scope liability; the product must not undermine them.
2. **Human-in-the-loop:** risk classifications and generated artifacts require named
   human sign-off. The system records who approved what and when.
3. **Determinism where it counts:** scoring is pure-function deterministic. LLMs are
   allowed only in document analysis, generation, and intake assistance — always
   rubric-checked, always logged (model, prompt version, output hash).
4. **Client data:** findings files and documents are engagement-confidential. No
   client data in fixtures or prompts to third-party models without the engagement
   contract permitting it; support fully-local model options later for sensitive clients.
5. **Testing:** vitest unit tests per package; golden-file tests for scoring and
   report; fixture-repo e2e in CI. Target ≥80% coverage on `scoring`, `frameworks`
   validation, and `shared`.
6. **Versioning:** packs, detectors, findings format, and rubrics are all versioned;
   an assessment is reproducible from its recorded versions.

## 9. Suggested milestone order (checklist)

- [x] 5A.2 Verify CBUAE deadline against primary text — DONE July 2026, see §2.2 (Art. 184: one year from entry into force ≈ mid-Sept 2026; law has no AI provisions — AI obligations are in the Feb 2026 guidance note)
- [ ] 5A.1 CBUAE guidance-note checklist (parallel, non-blocking)
- [x] 1.0 Monorepo + schemas + CI — DONE July 2026; pushed to private repo github.com/d97qzr9z97-cyber/Complyloop, CI green (pnpm workspace; §4 contracts as zod in `packages/shared` with 21 tests + JSON Schema export; 10-control cited SDAIA stub pack validating in `packages/frameworks/sdaia`; seeded-violation fixture skeleton; GitHub Actions CI)
- [x] 1.1 Scanner decision — DONE July 2026: WRAP `@systima/comply` (full engine confirmed Apache 2.0 incl. scanners, call-chain tracer, classifier, 39-framework JSON knowledge file; no proprietary fencing). See `knowledge/notes/scanner-decision.md`
- [ ] 1.3a SDAIA sources archived + extraction notes — IN PROGRESS July 2026: AI Ethics Principles (2025) PDF archived at `knowledge/sources/sdaia/ai-ethics-principles-v2.pdf`; document structure mapped (7 principles × 4 lifecycle stages: Plan and Design / Prepare Input Data / Build and Validate / Deploy and Monitor, + AI Risks 4-tier classification + Roles and Responsibilities); all 10 stub-pack citations replaced with verified section references. Also archived (see `knowledge/sources/sdaia/SOURCES.md`): AI Adoption Framework, Gen-AI Guidelines (government + public), PDPL official English text, PDPL controllers/processors guide. Remaining: PDPL Implementing Regulations (download refused — obtain via SDAIA/NDMO channels), NDMO standards, and the official self-assessment questionnaire (requires platform registration — founder task)
- [x] 1.2 First 4 detectors — DONE July 2026: `packages/detectors` (engine-agnostic; consumes a ScanContext of files + AI call sites, so the CLI feeds it from @systima/comply behind the translator). 15 tests incl. negative/precision cases + fixture run. Note: fixture sources must not contain comments naming their own violations — detector heuristics read nearby text (fixed in score.ts)
- [ ] 1.3b SDAIA pack draft (all controls, cited, validated)
- [x] 1.4 SDAIA intake definition — DONE July 2026: `packages/intake` (questionnaire definition format: boolean/select/text with explicit per-option states, no conditional visibility yet — YAGNI until the official questionnaire is captured; `definitions/sdaia-intake.json` organizational-control questions keyed to the stub pack's `intake_questions`; `resolveAnswers()` fails closed — unanswered/unknown/wrong-typed → open; `crossCheckWithPack()` for CI; `renderMarkdown()` founder-walkthrough form). 22 tests incl. resolve→`score()` integration proving answers move intake-sourced controls. Remaining: reconcile against the official SDAIA self-assessment question set once captured (founder task, §2.1)
- [x] 1.5 Scoring engine — DONE July 2026: `packages/scoring`, pure deterministic `score()` (applicability filtering, half-weight partials, gate caps with gates ranked first in gap plan, points-per-effort ranking, schema-parsed output). 10 tests: golden cases on stub pack + properties (monotonicity, N/A non-dilution, missing-evidence-is-open, determinism)
- [x] CLI scan + teaser — DONE July 2026: `packages/cli` (`complyloop scan` wraps pinned `@systima/comply` 0.3.1 behind `engine.ts` — the only engine-importing file; synthesizes a catch-all config in tmp because discovery mode hides raw detections; translates to `ScanContext`, runs detectors, zod-validates the §4.1 file before writing; `--no-context` strips context lines. `complyloop score` maps findings→evidence, defaults risk tier to high (fail closed), hashes the findings file into §4.4 `inputs`, prints the teaser: headline + zone + gate cap + top-3 gaps). 17 tests (fake-engine DI against the real fixture + detectors; teaser goldens incl. intake flow-through); real-engine smoke run on the fixture produced the expected 4 findings + red/19 capped teaser. Remaining: bin packaging for distribution (runs via `pnpm --filter @complyloop/cli complyloop` for now)
- [ ] 1.6 Report EN (HTML→PDF; terminal teaser already done in CLI)
- [x] 1.2b Remaining 4 detectors — DONE July 2026: `no-human-checkpoint`, `no-kill-switch`, `data-residency-signal`, `missing-disclosure` (20 new tests, ≥1 negative case each). Two had no control to move, so the stub pack gained `SDAIA-PRI-02` (data residency, cited to **PDPL Article 29** transfer conditions) and `SDAIA-ACC-04` (abort/intervene strategy, cited to the ethics PDF's appendix questions **PD.4** and **PD.2**) → 12 controls. Fixture extended with `src/config.ts` (foreign region) and its README rewritten as the violation↔detector table; real-engine run now yields all 8 findings and a 0/100 RED teaser with 12 gaps
- [ ] 1.7 Fixture repo red→green e2e in CI
- [ ] Human review of SDAIA pack → `status: reviewed`, watermark off
- [ ] → first real engagement (founder-run pipeline)
- [ ] Phase 2 items in §6 order
- [ ] Phase 3 items in §7 order
