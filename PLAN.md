# ComplyLoop — Build Plan

**Product:** AI governance evidence engine for the GCC. A client-side scanner detects AI usage
in a codebase, a server-side engine merges scan findings with intake answers and uploaded
documents, scores the client against regulatory frameworks (SDAIA first, then CBUAE and PDPL,
then EU AI Act), and generates the missing evidence documents (English + Arabic), each
self-checked against a rubric until it passes.

**This document is self-contained.** Any coding agent or engineer should be able to build the
product from this file alone. Read the whole file before starting any phase.

---

## 0. Current state & handoff (updated 2026-08-16)

> This section is the handoff. It is restructured, not appended to — git log is
> the changelog, this is the *state*. Keep it scannable: if it grows past ~200
> lines again, compress it.

**Repo:** private, github.com/d97qzr9z97-cyber/Complyloop. Work on a branch,
never `main` directly; work on a branch and merge through a PR. The release
branch `feat/cli-ux-and-1.7-e2e` was merged to `main`, the public default branch.

> **Engine agent — start here.** All three items this block used to name are
> now done: `npx` packaging (§0.5.6), the findings-file summary (§0.5.7), and
> **document adequacy** (§0.5.8 / §6 2.1), and §0.5 item 4 (report i18n) landed
> earlier the same day. **Multi-framework scoring is done engine-side** (§7.3,
> §9): `scoreMulti()` in `packages/scoring` + `complyloop score --pack a --pack b`
> give one scan, N independent scores, and one deduplicated work plan — measured
> on the two shipped packs, **101 open controls → 23 actions, 6 of them closing
> gaps in both frameworks**. The per-framework numbers are untouched
> `score()` output. What is left of §7.3 is the report's two-gauge LAYOUT, which
> is the reserved visual surface (`packages/report` CSS/layout): hand it to
> Claude Code + Fable — `MultiAssessment` (in `.complyloop/multi-assessment.json`
> and `schemas-json/multi-assessment.schema.json`) is the data it renders. Nothing
> else in §7.3 needs engine work. The next engine item is otherwise blocked on
> the real graded corpus (§9), which is not an agent task.
> Before touching docanalysis, read **§0.7**: what it does, what it measured,
> and the four named limits left open (PDF/DOCX extraction, per-control
> verdicts not reaching scoring, the missing `docs` usage line, the CLI model
> flag).
> The two pack sign-offs and the control→artifact mapping are **not yours** —
> they need a qualified compliance reviewer (§0.6). Everything else in §0.6 is
> already decided; do not relitigate it.
> Visual surfaces (`packages/cli/src/ui`, `packages/report` CSS/layout,
> `apps/platform`) are reserved for Claude Code + Fable; you own the report's
> data and i18n string *contents*, not its look. See CLAUDE.md.

Run `pnpm install`, then **`pnpm test && pnpm typecheck` before AND after every
change** — 16 packages, ~690 tests, all must stay green (1 PDF test is opt-in via
`RUN_PDF_TESTS=1`). Node ≥20, pnpm 9 via corepack. `MODEL.md` covers which model
tier to build with.

---

### CLI conversational agent & onboarding UX (built on this branch)

`complyloop` is the only client-side surface a user touches. It is now a
zero-knowledge, yes/no onboarding entry point — not a command you must learn.
This is the headline UX and the bulk of the work on this branch.

- **No-args `complyloop`** greets the user, explains two modes (dry run vs AI
  agent), asks only yes/no, and auto-downloads the baked-in local model if needed
  — the user **never names or chooses a model** (`DEFAULT_LOCAL_MODEL =
  qwen3-4b-instruct-q4_k_m`). Resolves the §0.7 open limit "the CLI model flag":
  the model is now internal, not a flag the user passes.
- **`complyloop assist [path]`** is the local-LLM agent. It scans, then drives a
  step-by-step conversation: clarify findings → confirm held documents → draft
  the missing ones. It shows a "thinking" spinner, streams replies word by word in
  **purple**, highlights the score / maturity zone / artifact names in **bold
  cyan**, prints a readable **table of all required documents** (purpose + a
  plain hint on who usually prepares each), and renders its questions in a
  distinct **yellow block** so questions read separately from statements. Supports
  `--resume` (continue a paused session), `--watch` (re-run on repo changes), and
  `--large` (extra spacing for small terminals).
- **Where-am-I detection:** `packages/cli/src/project-state.ts` reads the
  `.complyloop` dir and lets the agent continue from the user's last step instead
  of replaying every step.
- **Files:** `packages/cli/src/assist.ts` (agent loop + executor + system
  prompt), `packages/cli/src/main.ts` (onboarding + dispatch),
  `packages/cli/src/ui/{theme,stream,spinner,progress}.ts`,
  `packages/cli/src/project-state.ts`, and
  `packages/cli/src/model/{chat,command,probe,registry}.ts` (local model +
  download). Tests: `packages/cli/test/assist.test.ts`,
  `packages/cli/test/project-state.test.ts`.
- **Status:** implemented; **212 CLI tests + full monorepo `pnpm typecheck`
  green**; merged to `main` (via PR, 2026-10-26). Scoring and renderers are
  untouched (still engine-side, pure/deterministic).
- **Live path verified (2026-10-26)**: the real node-llama-cpp path (pinned
  model resolve → in-process inference → structured JSON reply) was exercised
  on a machine with the model installed via `RUN_LIVE_MODEL_TESTS=1 vitest run
  test/live-model-smoke.test.ts` — passing in ~4s. The test now carries an
  explicit 300s timeout so the 2.5 GB model load doesn't trip vitest's 5s
  default. The valid model alias is `qwen3-4b-instruct-q4_k_m` (not
  `default`).

### SMB action plan & endpoint inventory (2026-12-13)

The product is now usable by a small business without a compliance team:

- **`complyloop plan [findings]`** writes `.complyloop/action-plan.md` (and a
  matching `.json`): a prioritized checklist of (1) code issues with file/line
  and a plain-language fix, (2) endpoints to review, (3) documents to create or
  obtain, (4) governance/process actions, and (5) the top actions ranked by
  points, gates and effort. It is deterministic and needs no model.
- **Endpoint inventory:** the scan now discovers application routes and flags
  the ones whose files carry AI or personal-data evidence, plus nearby auth /
  rate-limit signals. Supported shapes: Express/Fastify, Next.js App and Pages
  routers, FastAPI/Flask, Django `urls.py`, Spring, ASP.NET, Go routers, Rust
  (Axum/Actix), Rails, Laravel and Swift Vapor. Routes are SCOPE evidence; they
  never reach `score()`. Source scanning covers TS/JS, Python, Go, Java/Kotlin,
  Ruby, PHP, C#, Rust and Swift.
- **Local model:** default Qwen3 4B Instruct 2507 Q4_K_M (2.50 GB) is the
  smallest reliable document judge we tested. Qwen3 1.7B Q4_K_M (1.28 GB) was
  evaluated and rejected for shipping: on the fixture impact assessment it
  scored 0/11 criteria vs 6/11 for the 4B. Low-hardware users should omit
  `--local-model` and use the deterministic lexical judge. The pinned 4B is
  SHA-256 verified; the deterministic path needs no model.

### 0.1 Strategy — one product, local-first, zero network (revised 2026-07-29)

**Build the whole product. Tiering is a packaging decision, deferred.**
(Founder call, 2026-07-29, superseding the free/paid split that shaped the
2026-07-26 revision.) Nothing in the code, the plan, or the report should gate
a feature behind a tier, and no work item should be deferred on the grounds
that "a server would make it paid". Build it; split it later if it is worth
splitting.

**Update 2026-12-11 — free, public, open source.** The software is released as a
free public GitHub repository under **Apache-2.0** (`LICENSE`, `NOTICE`). There
is no paid tier, no pricing page, and no feature gate. This settles the earlier
"split it later" question for the software itself: any future revenue is
services/engagements around the free tool, not a paywall in the code.

What survives from the earlier decision, because it was never about tiers:

- **Local-first, zero network, zero telemetry.** No API keys, no phone-home, no
  analytics. Traction is read from GitHub signals and inbound conversation.
- **The full rubric ships client-side.** The packs derive from public PDFs; the
  durable moat is *maintenance* (regulatory watch, re-review as SDAIA revises),
  the human sign-off, and engagement delivery. Do not "fix" this back.
- **The trust boundary (§1.3) is untouched and non-negotiable.** Source code
  never leaves the client machine.

**Consequence for the still-unbuilt §6 work.** Document *adequacy* judging and
evidence *generation* need a model. They are no longer deferred, but they must
not silently break zero-network: build them so the model is **pluggable and
opt-in** — a local model, or a key the client supplies deliberately — never on
by default, and never fed anything but the documents the client points at.

**What is reachable today** (measured on a real repo, not estimated):

| Evidence available | SDAIA coverage | SDAIA score | PDPL coverage |
|---|---:|---:|---:|
| Scan only | 12.6% | withheld | 5.4% |
| Scan + declared documents | **100%** | **48 evidenced / 94 self-declared** | 82.7% |
| + verified documents | 100% | up to 100 | 100% |

The middle row is the product's argument in one line: 48 is what is evidenced,
94 is what the client claims, and the 46-point gap is what a review resolves.

---

### 0.2 What is built

| Package | State |
|---|---|
| `shared` | §4 contracts as zod + JSON Schema export (`pnpm schemas:export`). Findings file, Control, FrameworkPack, AssessmentResult, DocumentsFile. |
| `detectors` | All 8 GCC detectors + HTTP/gateway AI discovery + call-site classification + personal-data, document and application-endpoint discovery. Engine-agnostic. |
| `frameworks/sdaia` | **75 cited controls**, all of Annexure C. Generated by `build-checklist-pack.py`. `status: draft`. |
| `frameworks/pdpl-ksa` | **26 Article-cited controls** (Articles 4–41). Generated by `build-pdpl-pack.py`. `status: draft`. |
| `scoring` | Pure deterministic `score()`. Multi-channel resolution, gate caps, coverage gating, fractional points. |
| `intake` | **Artifact-first questionnaire** (`artifacts.ts`) — asks about the documents a client holds, derived from the pack, ~9 questions for SDAIA. Plus the per-question machinery (schema, resolver, walk) still used by PDPL's 5 activity-gated articles. |
| `report` | Deterministic HTML renderer + Playwright PDF. EN + AR stub. Action cards, scope, trajectory, coverage. |
| `docanalysis` | **Document adequacy** (§6 2.1). Ten authored artifact rubrics as reviewable JSON (`status: draft`), extraction, content-based classification, a zero-network lexical judge and an opt-in `modelJudge`. Verdicts carry quoted spans + the §8.3 audit trail. See §0.7. |
| `cli` | `scan` / `score` / `plan` / `report` / `docs` + the no-args guided wizard. Framework picker, scope advisor, prioritized action plan. The only client-side artifact. |

**e2e:** `packages/cli/test/e2e.test.ts` proves a fixture repo goes red → green
only when code fixes and accepted documents land together — a weak impact
assessment keeps the PD-14 gate capped however clean the code is.

---

### 0.3 Architecture rules — do not break these

1. **Scoring is pure and deterministic.** No LLM, no clock, no randomness in
   `packages/scoring` or the renderers. Timestamps are caller-supplied. An
   assessment must be reproducible from its recorded versions.
2. **Detectors never import the scan engine.** They take a `ScanContext`.
   `packages/cli/src/engine.ts` is the ONLY file importing `@systima/comply`;
   `translate.ts` converts its output.
3. **A control resolves to the WORST state across every channel it declares.**
   `evidence_source` is only the *primary label* now — it does not decide what
   gets scored. A clean detector cannot credit a requirement broader than what
   it checked.
4. **Propose, never decide.** Applicability (does PDPL apply?) is proposed with
   evidence and confirmed by a human. `applies` defaults to TRUE in every
   branch; only an explicit human "no" removes a framework. A scan can prove
   personal data IS processed and can never prove it is not.
5. **Missing evidence is never satisfaction.** Unanswered → `open` with
   `open_reason: "unassessed"`, distinct from `confirmed_gap`.
6. **A declaration is never satisfaction.** The questionnaire is artifact-first
   (§0.5): a client says which documents they hold, and that resolves the whole
   cluster to `partial` — half weight, flagged unverified. Nothing the client
   can type reaches `satisfied`; only a detector, a human, or document analysis
   does. The tool has not read the document and must not pretend to. What the
   client *claims* is reported separately as `self_declared_score`, which never
   drives the zone.
7. **A claim and its verdict share an evidence channel.** Declarations go in
   the DOCUMENT channel because that is where document analysis writes its
   verdict. Recording the claim in a different channel would pin the control at
   `partial` forever under the worst-across rule (rule 3) — verification could
   never lift it.
8. **Detectors favour precision over recall** — except `discoverPersonalData`,
   which deliberately inverts it (a false positive costs one confirmation
   click; a false negative wrongly exempts a client from a statute). That
   inversion is documented at the top of the module and nowhere else.
9. **The trust boundary.** Source code never leaves the client machine. The
   findings file carries only control-mapped facts plus optional ≤120-char
   context lines, strippable with `--no-context` — and that flag strips
   personal-data context too, enforced in the schema.
10. **Language discipline.** Never "compliant"; always "evidence-ready". Tests
   fail on the word. Draft packs render a watermark (fail-safe: `!== "reviewed"`).
11. **Terminal box/column math uses `visibleWidth()`, never `String.length`** —
   ANSI escapes inflate `.length`. A non-TTY test runner makes picocolors a
   no-op, so colored output cannot be asserted by rendering; drive the width
   helpers directly with literal `\x1b[..m` strings.

---

### 0.4 Hard-won traps (each cost real debugging)

- **Pack extraction:** transcribe from the *rendered PDF pages*, never
  `pdftotext` — column offsets shift between pages and silently dropped the
  entire PID phase (14 questions) across three attempts.
- **Engine `lineNumber` is the IMPORT line, not the call line.** `translate.ts`
  re-finds real invocation lines; anchoring windows on imports produced 3 false
  findings out of 4 on a real repo.
- **Fixture sources must not contain comments naming their violations** —
  detector heuristics read nearby text. Violations are named only in the README.
- **`packages/cli/test/helpers.ts` `fakeEngine().walk()` hardcodes a file list.**
  Add new fixture files there or the fake silently hides detectors.
- **`runScan` writes `outFile` but does not mkdir its parent.** Callers must.
- **Generic tokens false-positive on SDK paths** (`chat` matched
  `client.chat.completions.create`). Suppression tokens must be human-specific:
  a bare `approve` is the *model* deciding, not a person.
- **camelCase has no word boundary before the inner word** (`queueForHumanReview`)
  — those regexes drop the leading `\b` and go case-insensitive.
- **Two sources of truth drift.** PDPL gate-ness was once in both a `GATES` set
  and a per-row weight class; demoting a gate left a stale weight 9 behind. Gate
  weight is now derived from `GATES` alone.
- **A test can pass off the wrong string.** A gate-banner assertion was satisfied
  by text emitted by the "Where to start" hint. Assert on the specific line.
- **A lexical judge's miss is not an absence.** Cue matching is decent evidence
  FOR a criterion and weak evidence against it: the fixture's thorough impact
  assessment matched 20% of its cues (it phrases things as an assessor does, not
  as the rubric does) and was scored a confirmed gap, dropping the evidenced
  score 44 → 29. Any rubric-matching judge must be bounded on BOTH sides — see
  `lexicalFloor` and §0.7.
- **Cues must not be substrings of common words.** `uat` matched "eval**uat**e",
  `shap` matched "shape", `lime` matched "climate", `ropa` matched "Eu**ropa**".
  Same class as the generic-token trap above, one level up. A test floors cue
  length at 5 characters; prefer phrases.

---

### 0.5 Next work, in order

1. ~~**Interactive intake**~~ and ~~**adaptive intake**~~ — superseded by
   artifact-first (below). The 58-question walk existed, worked, and was the
   wrong product: 58 questions is where people quit, and trimming it with
   conditional visibility only reached 57. Both are done and gone.

2. ~~**Artifact-first intake**~~ — DONE (2026-07-29). **The questionnaire now
   asks about DOCUMENTS, not controls.** Clients do not hold 78 separate
   answers; they hold a handful of documents, each evidencing a cluster of
   controls. Measured: **SDAIA 58 → 9 questions, PDPL 20 → 11** (6 artifact + 5
   activity), coverage **100% / 82.7%**, and the scan pre-fills candidates it
   found in the repo.

   Mechanics: every non-pure-scan control names an artifact in
   `satisfied_by.artifact_types` (authored in the build scripts — a compliance
   judgement, flagged for review in §9). `packages/intake/src/artifacts.ts`
   derives the questionnaire from the pack and writes a `DocumentsFile`; the
   CLI's `artifact-runner.ts` owns readline. Per-control `intake_questions` are
   gone except PDPL's five activity-gated articles, where no document can
   answer "do you process Health Data?".

   **What one keystroke now moves:** impact-assessment alone carries 22 of
   SDAIA's 75 controls. The blast radius is real and deliberate — each question
   states how many controls it covers, and the report itemizes them so a
   reviewer can challenge one claim and see everything it touched.

3. ~~**Score ceiling**~~ — DECIDED (2026-07-29), **show both numbers**.
   Declarations resolve to `partial`, so half-weight arithmetic tops a fully-
   declaring client out near 48/red. Rather than let a self-attestation reach
   `satisfied` (which would let anyone type their way to "evidence-ready" and
   gut §8.1), `score()` emits **`self_declared_score`** alongside `score`: the
   headline if every partial were accepted in full. Measured on the director's
   chair — **SDAIA 48 evidenced / 94 self-declared**, PDPL 39 / 49. The report
   and the CLI panel render both, labelled, and the zone always follows the
   evidenced number. That gap is §1.5's sales conversation, and it is now real
   output rather than an aspiration.

   PDPL stops at 49 for a better reason than arithmetic: the residency detector
   fired, ART-29 is a gate, and no declaration can wave away a code finding.

4. ~~**Report still says "answer the intake"**~~ — DONE (2026-07-29); `en.json`
   now reads "Tell us which documents you already hold" and stale Arabic was
   dropped so it falls back to English. Original note kept for the record:
   artifact-first changed the questionnaire but not the report's copy.
   `packages/report/i18n/en.json` still carries `start_step1_title`
   ("Answer the intake questionnaire"), `start_step1_body`,
   `start_step1_body_none`, `trajectory_intake` ("Intake answered") and
   `not_scoreable_body` ("answer the intake and supply the documents below") —
   all written for the 58-question walk that no longer exists. `intake_id_label`
   is still right for PDPL's five activity questions, but the primary action a
   client is being pointed at is now "tell us which documents you hold".
   Mirror the CLI, which already says "Answer the evidence questions"
   (`packages/cli/src/ui/scorecard.ts`). Update `ar.json` in step. This is
   string CONTENT, which is the engine agent's to change; the layout around it
   is not.

5. **Self-declared documents → `partial`** — DONE as part of item 2; it is the
   resolution rule for every artifact answer, not a separate feature.

6. ~~**`npx` packaging**~~ — DONE. `tsc` build, `bin` launcher runs
   `dist/main.js`, every workspace package publish-ready.

7. ~~**Findings-file summary + handoff moment**~~ — DONE. Printed after scan and
   before score/report; counts derived from the file, and it states what the
   file does NOT contain. Deliberately NOT auto-upload:
   that would make ComplyLoop a Processor under the very law it scores (PDPL
   Arts. 8/19/20/31) and would cost the zero-telemetry claim. Upload belongs to
   a contracted engagement (§6 2.5), not a free tool.

8. ~~**Document adequacy**~~ — DONE (2026-07-29). `packages/docanalysis` +
   `complyloop docs`. See §6 2.1 for the design and §0.7 for what it did to the
   two numbers. Remaining pieces are named there, not here.

### 0.7 Document adequacy — what it actually does, and its limits

`packages/docanalysis` reads a document the client points at, classifies it
against the ten §4.3 artifact rubrics, applies that artifact's rubric, and emits
per-control `satisfied|partial|open` with quoted spans. The verdict is written
to the **document channel** — the same one a declaration uses (§0.3.7) — so it
can move a control that a claim alone pinned at `partial`.

**Two judges, and the difference is the design.**

| | built-in `lexicalJudge` | opt-in `modelJudge` |
|---|---|---|
| Network | none, ever | whatever the caller wires |
| Ceiling | `partial` — a cue match proves a subject was RAISED, not MET | `satisfied` |
| Floor | will not report `open` above 10% coverage | unbounded |
| Reachable from | `complyloop docs` (default) | library only, `modelJudge({ client })` |

The package contains no endpoint, no fetch, and no key lookup. `modelJudge`
takes a `(prompt) => Promise<string>` the caller supplies, so with nothing wired
there is nothing to call — zero-network holds by construction, not by policy.
Only the document text is ever put in the prompt (§1.3).

**The asymmetry that cost a real measurement, and is now the load-bearing rule.**
A lexical judge's positive finding is decent evidence; its negative finding is
weak — the absence of the cue phrases we happened to author is not the absence
of the requirement. Measured: the acme fixture's *thorough* impact assessment
matched only 20% of its cues (it phrases things as an assessor would, not as the
rubric does) and was reported `open`, taking the evidenced score from **44 to
29**. The tool would have told a client that reading their good document made
them worse off — a false finding in a client report, which §0.3.8 ranks above a
miss. `lexicalFloor` now bounds the judge on both sides. Regression pinned in
`packages/docanalysis/test/analyze.test.ts`.

**The `self_declared_score` defect this created, and its fix.** Promoting every
`partial` to `satisfied` was correct only while every partial in the document
channel was a self-declaration. A judged partial is not a claim awaiting
verification — it IS the verification, and it came back short. `DocumentEntry`
now records provenance (`declared` / `analyzed` / `human`), scoring promotes
only `declared`, and the schema forbids a `declared` entry from ever being
`satisfied` (§0.3.6 at the type level rather than in the questionnaire's option
list). Backward compatible: the bare-string shorthand normalizes to `declared`.

**Measured (see §0.1's table for the baseline).**

| Run | evidenced | self-declared |
|---|---:|---:|
| the director's chair — all 10 artifacts declared | 48 | 94 |
| acme fixture — all declared | 44 | 87 |
| acme fixture — after reading its 2 real documents | 44 | **49** |

The claimed number collapsing 87 → 49 is the feature: two gate documents were
read, both fell short of their rubric, and no claim can wave that away. The
evidenced number is unchanged because `partial` earns half weight either way —
lifting it needs a model or a human, which is exactly what the ceiling says.

**On the director's chair specifically: nothing to read.** 790 markdown/text
files, **zero** classified confidently as any of the ten artifacts (best
near-miss 0.15, floor 0.25). Its docs are engineering docs. So document adequacy
leaves 48/94 untouched there — which is the honest answer, not a failure: the
repo holds no compliance artifacts, and the tool declines to pretend otherwise.
That is also why the 46-point gap is real rather than a modelling artifact.

**Named limits, for the next agent.**
- **PDF and DOCX are not bundled.** §6 2.1 names them; `extractText` ships
  markdown and plain text and throws `UnsupportedFormatError` on the rest rather
  than scoring an unread file as a gap. Plug one in with `registerExtractor` —
  deliberately the caller's dependency, so no parser or spawned process ships
  behind the client's back.
- **Per-control verdicts now reach scoring.** `DocumentAnalysis.per_control` is
  persisted and loaded into a control-keyed evidence map. The scorer preserves
  the conservative artifact-level floor while avoiding unrelated criteria
  dragging every referenced control down. The rule is documented in
  `packages/scoring/DESIGN.md` and remains subject to independent methodology
  review.
- ~~`complyloop docs` absent from usage text~~ — DONE.
- ~~The CLI has no model flag~~ — DONE, and then measured. See §0.8.

### 0.8 The local model — decided, built, measured, and capped (2026-07-31)

**Decided by the founder:** a local model is acceptable because no client data
leaves the machine. Verified, not assumed: the only network call is the weights
download, the pinned SHA-256 matches the real HuggingFace file (checked against
a live 2.50 GB fetch), and inference runs in-process. `packages/docanalysis`
still contains no endpoint, fetch or key lookup; the network path lives in
`packages/cli/src/model/` behind `--local-model`, off by default.

**Then it was benchmarked, and it lost to the free lexical judge.** Against a
hand-graded ground truth on the three acme documents (30 criterion judgements):

| judge | accuracy | false positives | `met` verdicts with a verifiable quote |
|---|---:|---:|---:|
| lexical (built in, 0s) | **23/30** | 3 | 11/11 |
| Qwen3-4B, all criteria in one prompt | 20/30 | 5 | 4/15 (27%) |
| Qwen3-4B, one criterion per prompt | 21/30 | 4 | 9/11 (82%) |

Three things came out of this, all now in the code:

1. **The prompt was the bug, not the model.** `MODEL_PROMPT_VERSION` is now
   `rubric-judge-2026.2` and asks ONE criterion per call. The accuracy movement
   is noise — a merely reworded per-criterion prompt scored 23/30 on the same
   weights — but the quote yield tripled, and that is not noise. Under the old
   prompt **11 of 15 `met` verdicts shipped with empty evidence spans**: a model
   juggling eleven judgements paraphrases instead of copying, the paraphrase
   fails the verbatim check, and the client got a verdict with nothing behind
   it. An unquotable verdict is an unauditable one (§8.3).
2. **The model is capped at `partial`** — `LOCAL_MODEL_MAX_STATE` in
   `packages/cli/src/docs.ts`. At 21/30 with 4 false positives it credited a
   551-byte stub as "a completed assessment, not an unfilled template", with a
   verbatim quote. Crediting a bad document inflates a client's score, which
   §0.3.8 ranks above a miss. Lifting the cap needs corpus evidence, not a code
   change.
3. **Documents are now chunked** (`packages/docanalysis/src/chunk.ts`). The
   fixtures are ~2 KB so nothing ever overflowed the 16k context and the gap
   went unnoticed; a real 40-page policy would have silently lost its tail, and
   every requirement evidenced in the final pages would have been reported as a
   confirmed gap. Splits on blank lines only — a boundary through a sentence
   would destroy the verbatim quote the judge verifies.

**The evaluation harness is the durable part** (`packages/docanalysis/src/eval.ts`,
corpus in `eval/cases.json`, `pnpm --filter @complyloop/docanalysis eval`). It
tracks accuracy, false positives, quote yield, and per-criterion failure rates
across cases — that last one is the rubric-bug detector, and it earned its place
immediately by isolating **IA-02** as the corpus's weakest criterion. Both graded
impact assessments name the sensitive attributes outright and judges still miss
it; it is REQUIRED, so every miss caps the artifact. That is a rubric-wording
problem for the §0.6 reviewer, not a judge problem.

**The corpus is not yet sufficient and says so in its own file.** Three
synthetic documents, 5.4 KB, two of ten artifact types, one grader. Nothing in
it exercises chunking at realistic length. Any model comparison run against it
is measuring the prompt and the corpus as much as the model. **Building a real
graded corpus — redacted client or public-sector documents, realistic length,
all ten artifact types, graded by someone with compliance standing — is the
prerequisite for lifting the cap and for the §6 2.2 generator**, whose
self-check loop scores its own drafts with this same judge.

### 0.6 Decisions taken, and what is still open

**Settled 2026-07-29** (founder delegated these — recorded so they are not
relitigated, and so a reviewer can see they were chosen, not defaulted):

- **Tiering deferred; build everything.** See §0.1.
- **Pillar weighting: keep emergent.** SDAIA Accountability is 23.9% of the
  score and Social Benefit 5.5% because Annexure C asked 18 vs 4 questions.
  Keeping it is faithful to the source; equalising would be us re-weighting
  SDAIA's own emphasis without a mandate. Revisit only if a reviewer objects.
- **Core/support weight ratio stays 7:5** (binding worth 1.4× non-binding).
  Nothing has come up that argues for widening it; widening would push gap
  plans toward tender-relevant controls first, which is a sales preference,
  not a compliance one.
- **`SCOREABLE_MIN_COVERAGE` stays 0.5.** One named constant, still tunable.
- **Score ceiling: show both numbers**, not a two-step declaration. See §0.5.3.
- **Shipping the packs client-side** — accepted; revisit if a competitor forks.
- **Shell aliases** (`scan`/`score`/`report` in `~/.zshrc`): recommend dropping
  them for the `complyloop` launcher — they shadow common tooling and are
  untracked machine-local state. Not changed for you; it is your shell.

**Still open — these genuinely need a human, and no delegation covers them:**

- **Human compliance review of all seven packs** → `status: reviewed`, watermark
  off. **Blocking for any real client.** A self-audit can verify faithfulness
  to the sources (done) but cannot bless the judgement calls. Focus areas in §9.
- **The control→artifact mapping** — authored here, named in no source
  document, and higher-leverage than the weights: impact-assessment alone
  carries 22 of SDAIA's 75 controls, so one client answer moves 22 at once.
  Same reviewer.
- **Does SDAIA accreditation require PDPL evidence in the same submission?**
  Not answerable from the archived PDFs; decides whether the two-framework
  bundle is a convenience or the default.
- **Founder-only data:** register on dgp.sdaia.gov.sa and capture the official
  self-assessment question set (largely de-risked — Annexure C is the shipped
  pack). The PDPL Implementing Regulations and the NDMO Standards are now
  archived and shipped as packs; sector-regulator rulebooks and the PDPL
  transfer/registration rules that require registration remain founder work.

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
| Documents (declared) | ~70–80% | The client says which documents they hold; each resolves its control cluster to `partial` (unverified) |
| Documents (verified) | same set | A human or document analysis reads them and upgrades `partial` → `satisfied`, or rejects them |

> **REVISED 2026-07-29.** The middle row used to read "Organizational facts
> ~40% — structured intake questionnaire". Artifact-first (§0.5) folded those
> into the document channel: a process question and the document evidencing it
> are the same claim, and asking once per control cost 78 questions. Only PDPL's
> five activity-gated articles remain genuine questions.

### 1.3 The trust boundary (non-negotiable architecture rule)

- **Client side:** the scanner runs locally, source code NEVER leaves the client's
  environment. The scanner emits a findings file (JSON of control-mapped facts — file
  paths, counts, categories — no source snippets beyond a configurable ≤120-char context
  line the client can strip with `--no-context`).
- **Server side:** the evidence generator and document-adequacy judging live server-side
  only (they need an LLM and a rubric library).

> **REVISED 2026-07-26 (§0.1).** The second bullet originally read "rubrics, control
> weights, and scoring logic live server-side only; the CLI must never contain the full
> rubric — it is the moat." That is **suspended for the free local-first tier**: the packs,
> weights, and scoring engine now ship client-side so the tool runs with zero API calls.
> The first bullet — *source code never leaves the client machine* — is unchanged and
> remains non-negotiable. It is now stronger, in fact: with no network calls at all,
> nothing leaves unless the client chooses to send the findings file themselves.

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

**REVISED 2026-07-29 — one product; tiering is a later packaging decision (§0.1).**

**Update 2026-12-11:** the software is free and open source (Apache-2.0); the
revenue shape below, if pursued, is optional services around the free tool, not
a software price or feature gate.

Build the whole thing and ship it free. Do not gate features, and do not defer
work because it "would be paid". When there is something worth charging for,
split it then — with usage to point at instead of a guess.

The revenue shape that is still expected, unchanged in substance: a founder-run
readiness engagement ($25–60k: generated evidence pack + code fixes + re-scan to
green), then a monitoring retainer ($1.5–4k/mo). What sells it is the delta
below, not a paywall.

**The hook, now real output rather than an aspiration.** A client declares the
documents they hold and the tool reports two numbers: *"48 / 100 evidenced —
your own declarations add up to 94, and the 46-point gap is documents nobody
has read."* Declarations resolve to `partial` (half weight, unverified); only a
real review upgrades them. Measured on a live repo, not modelled. That gap is
the entire sales conversation, and it costs nothing to produce.

**Why the earlier "sell the report" model was dropped:** a scan alone reaches
12.6% coverage on SDAIA and 5.4% on PDPL, so there was no meaningful free score
to tease with. The score needs the client's own evidence, and asking for it is
just questions — nothing worth paywalling.

**Positioning vs. official self-assessment tools:** both SDAIA (National Data Governance
Platform) and the UAE (ai.gov.ae / Digital Dubai) offer free self-assessment questionnaires
that output a self-graded score. ComplyLoop does not compete with these — it is positioned
as the thing that makes the self-assessment survivable: "the official tool tells you what
to claim; ComplyLoop makes the claims true and provable."

**The hook, now reachable locally:** a client self-declares their documents, so the
tool can show *"your self-declared score is 71 — and here is which of those claims
has actual evidence behind it."* Self-declared documents resolve to `partial`
(half weight, flagged unverified); only a real review upgrades them. That delta is
the sales conversation, produced by the free tool with no server involved.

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
| **PDPL + Implementing Regulations** | Personal-data controls that AI systems inherit (lawful basis, cross-border transfer, breach notification, 30-day rights clock, DPIA, RoPA, 72-hour breach report). Enforced by SDAIA; fines up to SAR 5M. Both instruments are archived and shipped as cited packs. | `https://sdaia.gov.sa` and `https://dgp.sdaia.gov.sa` (PDPL self-assessment service) |
| **NDMO Data Management and PDP Standards** (v1.5) | Data classification (Top Secret/Secret/Confidential/Public) and personal-data protection standards that public entities and government-data partners must meet. The DC and PDP domains ship as a pack; the other 13 domains are named as a gap. | `https://sdaia.gov.sa/en/SDAIA/about/Documents/DataManagementPersonalDataProtectionStandards.pdf` |

Secondary/context sources (not citable as controls, useful for interpretation):
law-firm client alerts on PDPL enforcement, the SDAIA accreditation scheme pages, and
Saudi "Year of AI 2026" announcements. A dedicated Saudi AI law is expected ~2027 —
the pack schema must make adding it cheap.

### 2.2 CBUAE (UAE) — Phase 3

| Source | What it provides | Where |
|---|---|---|
| **CBUAE Guidance on AI** (Feb 2026 guidance note) | Controls for all licensed UAE financial institutions: governance, model risk management, oversight, third-party AI. Named as the intended spine — **not retrieved** (no archived copy after repeated attempts). | `https://www.centralbank.ae` → rulebook (`rulebook.centralbank.ae`) |
| **CBUAE Enabling Technologies guidelines** (15 Nov 2021, in force) | Section 3, Big Data Analytics and AI, paragraphs 3.92–3.114: materiality, governance, design, management/monitoring, ethics and customer protection. **Shipped** as the `cbuae-ai` pack. | https://rulebook.centralbank.ae/sites/default/files/en_net_file_store/CBUAE_EN_2413_VER1.pdf |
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
  covers reconciliation with the law generally; the AI obligations currently shipped
  are the in-force 2021 Enabling Technologies guidelines (§3 AI). The Feb 2026 guidance
  note remains unarchived; when obtained it can add or supersede controls. Pitch precisely: "Art. 184 reconciliation is due September; the AI guidance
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
│   ├── frameworks/             # framework packs (SDAIA, SDAIA-GenAI, PDPL-KSA,
│   │                           #  PDPL-IR, NDMO, CBUAE, EU AI Act; PDPL-UAE not built)
│   ├── scoring/                # scoring engine: weights, gates, zones, roll-up
│   ├── intake/                 # artifact-first questionnaire + answer ingestion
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

> **AUTHORED 2026-07-29** as `packages/docanalysis/rubrics/<artifact-type>.json`
> — one file per type, carrying `outline`, `required_inputs` and weighted
> `criteria`. Every criterion cites the pack controls it encodes
> (`control_refs`), so a reviewer can diff it against the source checklist
> question instead of taking it on trust; a test fails on a citation that does
> not resolve, and on a pack control routed to an artifact whose rubric says
> nothing about it. **These are compliance judgements and all ship
> `status: draft`** — same reviewer as the control→artifact mapping (§0.6, §9).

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

### 1.4 Intake module (`packages/intake`) — **superseded, see §0.5**

> **AS BUILT (2026-07-29) it is artifact-first**, not the per-control
> questionnaire specified below. `artifacts.ts` derives ~9 questions from the
> pack — one per document a client might hold — and writes a `DocumentsFile`.
> Conditional visibility was built and removed; it had no case left. The
> per-question machinery survives for PDPL's five activity-gated articles.
> The original spec is kept below for the record only.

- ~~Questionnaire definition format (sections, question types: boolean / select /
  multi / text / file-reference, conditional visibility, `control_refs`).~~
- ~~SDAIA intake mirroring the official self-assessment flow + the organizational
  controls the scanner can't see. Target ≤45 min to complete.~~
- ~~MVP delivery: a markdown/CLI-form questionnaire the founder walks through with the
  client on a call; answers saved as a validated JSON file.~~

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

### 2.1 Document analysis (`packages/docanalysis`) — **BUILT 2026-07-29, see §0.7**

- Ingest (English + Arabic), classify into an artifact type (§4.3), score
  against that artifact's rubric, emit per-control `satisfied|partial|open` with
  quoted evidence spans. **As built:** markdown/plain text ship natively; PDF and
  DOCX plug in via `registerExtractor` so no parser dependency is bundled.
  Classification runs on the document's own content and PROPOSES — an ambiguous
  match raises rather than resolving, because scoring a document against the
  wrong rubric reports a gap the client does not have.
- Every judgment records analyzer, prompt version, rubric version and output
  hash (§8.3) — required by the schema, so an untraceable verdict cannot be
  written. A human reviewer can override any judgment; overrides are stored and
  outrank the model (`PROVENANCE_RANK`, enforced in `mergeDocumentEntries`).
- **Zero-network by default.** The built-in judge is lexical and local, capped
  at `partial`. The model path is an adapter over a caller-supplied function —
  no endpoint, no fetch, no key lookup in the package.
- The ten artifact rubrics are DATA (`packages/docanalysis/rubrics/*.json`), each
  criterion citing the pack controls it encodes, all `status: draft` pending the
  §9 review.

### 2.2 Evidence generator (`packages/generator`) — **BUILT IN PART 2026-12-13**

**As built (both halves):**
1. Deterministic, zero-network template drafting. For each artifact the selected
   pack requires, one Markdown DRAFT from the shipped rubric's outline, carrying
   the controls it closes, citations quoted verbatim, a reviewer checklist, scan
   facts when a findings file exists, and a blank named-approver block.
2. Opt-in model revise loop (`--revise --allow-model`). Transport-agnostic via
   `@complyloop/inference`: an OpenAI-compatible endpoint (key + model + base from
   env) or a local command harness (stdin→stdout, no shell). Each rewrite is a
   CANDIDATE: it is accepted only if the DRAFT banner and approval block survive
   AND rubric coverage improves under the lexical judge (which is capped at
   `partial`); otherwise the template stays and the rejection is recorded. Assisted
   artifacts carry a visible MODEL-ASSISTED banner and the index records transport,
   baseline and final coverage per artifact.
   Only drafts, citations and scan facts are sent — never source files. The
   notices are printed before the run, and nothing is enabled by default.
**Still open:** the parallel authored Arabic version (needs a bilingual reviewer,
not a machine translation).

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

### 2.4 Minimal platform (`apps/platform`) — **NOT BUILT**

Status 2026-12-13: no `apps/` tree exists. The CLI is the whole client-side
surface. The scope below stands; it is an application build, not a pack or
engine change, and nothing in the current repo claims otherwise.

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

- **3.1 CBUAE pack — BUILT 2026-12-13** (`packages/frameworks/cbuae-ai`, 23
  paragraph-cited controls from the 2021 Enabling Technologies guidelines:
  materiality, governance, design, management/monitoring, ethics, customer
  protection). Two controls map to shipped detectors (`no-kill-switch`,
  `missing-disclosure`); the rest are document-evidenced. Buyer: smaller UAE FIs
  (exchange houses, finance companies, insurtechs). The Feb-2026 guidance note is
  still unarchived — if obtained it can add or supersede controls.
- **3.2 PDPL-UAE pack — BLOCKED on an English text (2026-12-14).** Heavy overlap
  with PDPL-KSA; the plan is to factor shared controls into a `pdpl-common` base
  with per-jurisdiction overlays. The official Arabic text of Federal Decree-Law
  45/2021 is now archived (`knowledge/sources/uae/pdpl-federal-decree-law-45-2021.pdf`,
  17 pp, retrieved through the `u.ae` asset route), but it is Arabic-only and the
  PDF's glyph order does not extract cleanly. `uaelegislation.gov.ae` returns 403
  and the AI Office page is behind a Cloudflare block. The pack ships once an
  official English translation exists or someone transcribes the rendered pages
  line by line; building it from a garbled extraction would risk misstating the
  law, which the citation rule forbids. Executive Regulations are not yet issued.
- **3.3 Multi-framework reporting:** one scan, N scores ("71 CBUAE / 38 EU AI Act")
  — the cross-sell screen. **ENGINE DONE (2026-11-05)** — see §9: `scoreMulti()`
  and `complyloop score --pack a --pack b` produce `MultiAssessment` (per-framework
  scores + one deduplicated action plan). Only the renderer is outstanding.
- **3.4 EU AI Act pack — BUILT 2026-12-14** (`packages/frameworks/eu-ai-act`,
  32 article-cited controls). EUR-Lex's web front end returns a bot challenge (HTTP
  202, empty body), but the EU Publications Office cellar resource
  (`publications.europa.eu/resource/celex/32024R1689`) serves the official OJ PDF
  and XHTML, which are archived under `knowledge/sources/eu/`. Coverage: AI
  literacy, prohibited practices, high-risk requirements, provider/deployer duties,
  Article 50 transparency, GPAI (incl. systemic risk) and post-market monitoring /
  incident reporting. Not covered: harmonised standards, implementing-act templates
  and national implementing law — stated in the pack gap notes.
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
- [x] 5A.1 CBUAE checklist — DONE 2026-12-13: shipped as the `cbuae-ai` pack (23 paragraph-cited controls, §3 3.92–3.114 of the in-force 2021 Enabling Technologies guidelines). The Feb-2026 note named in §2.2 was never retrievable; the pack cites the rulebook text that exists.
- [x] 1.0 Monorepo + schemas + CI — DONE July 2026; pushed to private repo github.com/d97qzr9z97-cyber/Complyloop, CI green (pnpm workspace; §4 contracts as zod in `packages/shared` with 21 tests + JSON Schema export; 10-control cited SDAIA stub pack validating in `packages/frameworks/sdaia`; seeded-violation fixture skeleton; GitHub Actions CI)
- [x] 1.1 Scanner decision — DONE July 2026: WRAP `@systima/comply` (full engine confirmed Apache 2.0 incl. scanners, call-chain tracer, classifier, 39-framework JSON knowledge file; no proprietary fencing). See `knowledge/notes/scanner-decision.md`
- [x] 1.3a SDAIA sources archived + extraction notes — DONE (archive complete 2026-12-13; two founder-only items remain below): AI Ethics Principles (2025) PDF archived at `knowledge/sources/sdaia/ai-ethics-principles-v2.pdf`; document structure mapped (7 principles × 4 lifecycle stages: Plan and Design / Prepare Input Data / Build and Validate / Deploy and Monitor, + AI Risks 4-tier classification + Roles and Responsibilities); all 10 stub-pack citations replaced with verified section references. Also archived (see `knowledge/sources/sdaia/SOURCES.md`): AI Adoption Framework, Gen-AI Guidelines (government + public), PDPL official English text, PDPL controllers/processors guide. PDPL Implementing Regulations and the NDMO Standards were later downloaded, archived and shipped as `pdpl-ir` and `ndmo` packs. Remaining: the official self-assessment questionnaire (requires platform registration — founder task) and sector-regulator rulebooks
- [x] 1.2 First 4 detectors — DONE July 2026: `packages/detectors` (engine-agnostic; consumes a ScanContext of files + AI call sites, so the CLI feeds it from @systima/comply behind the translator). 15 tests incl. negative/precision cases + fixture run. Note: fixture sources must not contain comments naming their own violations — detector heuristics read nearby text (fixed in score.ts)
- [x] 1.3b SDAIA pack draft — DONE July 2026: all **75** Annexure C checklist questions (PD.1-28, PID.1-14, BV.1-13, DM.1-20) as cited controls, generated by `packages/frameworks/sdaia/build-checklist-pack.py`. Adds `lifecycle_stage` and `third_party_binding` to the Control schema. Pack version 2025.2; old 12-control stub deleted and every reference repointed. Intake definition (53 questions) is generated from the same source so the two cannot drift.
      **Extraction warning:** transcribe from the rendered PDF pages, NOT pdftotext — column offsets shift between pages, which silently dropped the entire PID phase (14 questions) and mis-assigned principles in three separate attempts.
      **Open follow-ups:** (a) with 75 controls the gap plan is 64-75 items at ~+2 pts each — the 1.6 report needs grouping (by phase/pillar or quick-win clusters), since a flat top-3 at +2 pts does not motivate a buyer the way +11 did on the 12-control pack; (b) weights are heuristic (gate 9 / third-party-binding 7 / other 5) and need the human compliance review; (c) `unpinned-model` is mapped to BV.11 by inference, not by explicit source wording — re-check during review.
- [x] 1.4 SDAIA intake definition — DONE July 2026: `packages/intake` (questionnaire definition format: boolean/select/text with explicit per-option states, no conditional visibility yet — YAGNI until the official questionnaire is captured; `definitions/sdaia-intake.json` organizational-control questions keyed to the stub pack's `intake_questions`; `resolveAnswers()` fails closed — unanswered/unknown/wrong-typed → open; `crossCheckWithPack()` for CI; `renderMarkdown()` founder-walkthrough form). 22 tests incl. resolve→`score()` integration proving answers move intake-sourced controls. Remaining: reconcile against the official SDAIA self-assessment question set once captured (founder task, §2.1)
- [x] 1.5 Scoring engine — DONE July 2026: `packages/scoring`, pure deterministic `score()` (applicability filtering, half-weight partials, gate caps with gates ranked first in gap plan, points-per-effort ranking, schema-parsed output). 10 tests: golden cases on stub pack + properties (monotonicity, N/A non-dilution, missing-evidence-is-open, determinism)
- [x] CLI scan + teaser — DONE July 2026: `packages/cli` (`complyloop scan` wraps pinned `@systima/comply` 0.3.1 behind `engine.ts` — the only engine-importing file; synthesizes a catch-all config in tmp because discovery mode hides raw detections; translates to `ScanContext`, runs detectors, zod-validates the §4.1 file before writing; `--no-context` strips context lines. `complyloop score` maps findings→evidence, defaults risk tier to high (fail closed), hashes the findings file into §4.4 `inputs`, prints the teaser: headline + zone + gate cap + top-3 gaps). 17 tests (fake-engine DI against the real fixture + detectors; teaser goldens incl. intake flow-through); real-engine smoke run on the fixture produced the expected 4 findings + red/19 capped teaser. Remaining: bin packaging for distribution (runs via `pnpm --filter @complyloop/cli complyloop` for now)
- [x] 1.6 Report EN (HTML→PDF) — DONE July 2026: `packages/report` — pure
      deterministic HTML renderer `(AssessmentResult, FrameworkPack, locale) →
      string` (`src/layout.ts`, ≤800 lines, no framework/CDN/fonts/telemetry, all
      CSS inline). Layout per §5 1.6: header (client + pack + assessed_at +
      methodology + inputs), headline readiness score with a 3-segment zone bar
      (red 0–49 "not tender-ready", yellow 50–79 "conditional", green 80–100
      "evidence-ready") + marker at the score, gate-warning banner when
      `capped_by_gates` is non-empty (named by **SDAIA question code** parsed
      from `citation.section`, e.g. "PD.3", not the internal id), one card
      per **derived** `pack.pillars` entry (not hardcoded to SDAIA's seven),
      priority-actions table (rank, +points, action + remediation text, pillar,
      source question code, effort days, remediation type, gate/binding badges),
      **third-party-binding priority view** (44 of 75 SDAIA controls bind third
      parties — the screen a vendor bidding on Saudi government work needs),
      **gap overview grouped by SDAIA lifecycle stage** with per-stage subtotals
      (open count, points available, effort days, binding-open count), third-party
      callout, footer "Top N of M actions shown · full plan reaches X/100 in ~Y
      weeks · pack status: methodology {draft|reviewed} · client-confidential".
      PDF via Playwright `print-to-PDF` isolated behind `src/pdf.ts`. i18n +
      RTL: all strings externalized to `i18n/en.json` / `i18n/ar.json` from day
      one; `<html dir>` set from locale; `ar.json` is a stub this phase with
      per-key English fallback. Hard rules enforced: **no `new Date()` in the
      renderer** (determinism), **no "compliant" anywhere** (§8.1 negative
      test), and the "methodology DRAFT" watermark renders whenever
      `pack.status !== "reviewed"` (fail safe — not `=== "draft"`). 19 HTML
      tests + 1 opt-in PDF test (`RUN_PDF_TESTS=1` keeps the default suite off
      Chromium's 300 MB download). CLI `complyloop report <findings.json>
      [--pack] [--intake] [--intake-def] [--risk-tier] [--client]
      [--out path] [--format html|pdf|both] [--locale en|ar]` (negated flags
      declared explicitly — node:util parseArgs has no `--no-x`). Sample at
      `packages/report/sample/sdaia-report.html` (worst-evidence SDAIA pack →
      0/100 RED, 75 gaps, top 10 of 75, reaches 77/100 in ~38 weeks; regenerate
      with `pnpm --filter @complyloop/report sample`). CLI tests pass argv +
      RTL + `--out` redirection; end-to-end smoke via the local
      `complyloop` launcher confirms a real scan → report round-trip.
- [x] 1.2b Remaining 4 detectors — DONE July 2026: `no-human-checkpoint`, `no-kill-switch`, `data-residency-signal`, `missing-disclosure` (20 new tests, ≥1 negative case each). Two had no control to move, so the stub pack gained `SDAIA-PRI-02` (data residency, cited to **PDPL Article 29** transfer conditions) and `SDAIA-ACC-04` (abort/intervene strategy, cited to the ethics PDF's appendix questions **PD.4** and **PD.2**) → 12 controls. Fixture extended with `src/config.ts` (foreign region) and its README rewritten as the violation↔detector table; real-engine run now yields all 8 findings and a 0/100 RED teaser with 12 gaps
- [x] **CLI UX enhancements (Jul 20):** progress bars stay visible (clearOnComplete: false, ✓ summaries); rich ASCII gauge panel in scorecard; interactive wizard (`complyloop` no args → guided flow); natural-language defaults (`.complyloop/findings.json`); shell aliases (`scan`/`score`/`report`)
- [x] **Review + hardening of the UX pass (Jul 20)** — ANSI-aware box width math (colored gauge panel was ragged), 7 wizard tests via the existing DI seams, fail-fast `scanPath` validation, dead code removed from `progress.ts`. CLI 43 → 60 tests; full suite + typecheck green. **Open:** the `~/.zshrc` aliases `scan`/`score`/`report` are untracked machine-local state and shadow common tooling — namespace them (`cl-scan`) or drop them in favour of the `complyloop` launcher (founder decision, deliberately not changed by the review)
- [x] 1.7 Fixture repo red→green e2e in CI — DONE July 2026: `packages/cli/test/e2e.test.ts` (4 tests). `runScore`/`runReport` gained an optional `documentsPath` → zod-validated `DocumentsFile` (`packages/shared/documents.ts`). Fixture ships `intake-answers.json` (53 answers) + `documents-red.json`/`documents-green.json` + human-readable `docs/` samples. Green case builds a clean repo in tmp so all 8 detectors go silent; reaching green needs code fixes + full intake + both gate docs together (code-only or docs-only stays red/yellow). Asserts the green **zone** (≥80) and per-control open→satisfied deltas, plus an anti-gaming test (a `partial` impact-assessment keeps PD-14 capped even with clean code + full intake). Deterministic. e2e runs inside the default `pnpm test` gate (no separate CI step — that keeps the red→green proof in the local before/after check). Follow-ups: `docs/*.md` are illustrative only (real doc analysis is Phase 2 §2.1); ~~`inputs.documents` stores a raw path, not a hash~~ — DONE (2026-11-05): the documents file is recorded as `inputs.documents` (path) **plus `inputs.documents_hash`** (sha256 of its bytes), so two assessments at the same path are distinguishable when the file is edited between runs (§8.6). 2 CLI tests
- [x] PDPL-KSA overlay pack — DONE (this session): `packages/frameworks/pdpl-ksa`, 26 Article-cited controls, gates on ART-20 (breach notification) + ART-29 (cross-border transfer, now its own control instead of only reachable via SDAIA-PD-17). See §0 for full detail. Ran end-to-end via the existing `--pack`/`--intake-def` flags with zero CLI code changes; found and fixed a real `open_reason` bug in `loadIntake` along the way. 26 new tests (233 total across 8 packages)
- [x] Self-review of both packs against primary sources — DONE (this session): 75/75 SDAIA controls verified exact (requirement text, pillar, binding flag, lifecycle stage) against Annexure C pp.41-48; 26/26 PDPL citations verified against Articles 1-43. Six defensibility gaps found and fixed (multi-channel resolution, 5 scan→hybrid controls, HIGH_ONLY removal, PDPL gate swap + weight criterion, N/A restriction, ART-09/ART-29 text) — see §0. **This is not the sign-off**: it verifies faithfulness to the sources and internal coherence, not that the judgement calls are the right ones
- [ ] Human review of SDAIA pack → `status: reviewed`, watermark off. **Focus areas** (the calls a self-audit cannot bless): the 9/7/5 weight scheme; PD.3 + PD.14 as the only gates; the pure-scan vs hybrid split (does detector silence really answer PD.2/PD.4/PD.18/DM.1?); `unpinned-model` mapped to BV.11 by inference, not source wording
- [ ] Human review of PDPL-KSA pack → `status: reviewed`, watermark off (same reviewer per §0; needs both AI-ethics and PDPL familiarity). **Focus areas**: ART-05 + ART-29 as gates (vs ART-20); the core-7/support-5 criterion and ART-08's promotion; whether {23,24,25,26,28} is the complete set of activity-gated articles; and that the pack is scoped to AI systems, not to all personal-data processing
- [x] Scope advisor (Slice 1 of the one-stop shop) — DONE (this session): personal-data discovery + document discovery + `proposeScope()`, wired into the wizard so the framework picker is evidence-informed. Establishes the **propose-never-decide** rule for applicability and the one deliberate inversion of precision-over-recall. See §0
- [x] **Interactive intake in the wizard** — DONE (2026-07-26). `packages/intake/src/interactive.ts` walks a definition through an injected `ask` (pure, testable); `packages/cli/src/intake-runner.ts` owns readline, prompt rendering and the answers file. Answers persist **per framework** at `.complyloop/intake-answers-<framework>.json` (one shared file would resolve one framework's answers against another's definition). Resume skips what is answered; `q` stops early and keeps everything answered so far; a skipped question stays **unassessed, never a "no"**; an unrecognised keystroke is discarded rather than guessed. Starting a fresh questionnaire is opt-IN (Enter must not drop someone 58 questions deep), continuing a partial one is opt-OUT. Verified live: the director's chair went 12.6% → **82% coverage** and produced a real 49/100, correctly cap-bound by PD.3 + PD.14. 48 new tests (298 total)
- [x] ~~Adaptive intake~~ — built then REMOVED the same day, superseded by artifact-first. It cut 58 → 57; conditional visibility had no case left once per-control questions were gone, and unused visibility logic in a compliance engine is a liability (it is exactly what silently scores a control later). Recoverable from git if activity gating is ever blessed. Original entry: `ask_when` conditional visibility in the intake schema (the YAGNI deferred in 1.4 above), `packages/intake/src/visibility.ts`, generated into both definitions by the build scripts, threaded scan→intake through the wizard. Two rule kinds: `scan_silent` (a fired detector on a hybrid control is already a confirmed gap — no answer can lift it, so the question is dropped) and `answer` (activity gating; validated against forward references, self-reference, cycles, and values the gating question cannot produce). **The rule the whole module exists to protect: a hidden question is never an answered one** — it stays absent from the answers file and resolves `open`/`unassessed`, asserted directly and against both shipped definitions. Rules fail towards asking: no scan, an absent detector, or a silent one all keep the question. Verified on the director's chair — 58 → 57 questions, coverage 81.9%, score **49/red capped by PD.3 + PD.14, unchanged**. 23 new tests (321 total). **Did not reach ~30, deliberately** — see §0.5 item 2: the ceiling from scan evidence is 58 → 53, and the rest needs an applicability judgement Annexure C does not support
- [x] **Artifact-first intake** — DONE (2026-07-29). The questionnaire asks about the DOCUMENTS a client holds, not once per control: **SDAIA 58 → 9 questions, PDPL 20 → 11**, coverage 100%/82.7%, candidates pre-filled from the scan. Every non-pure-scan control names an artifact; declarations write a `DocumentsFile` and resolve the cluster to `partial`. **A declaration is never satisfaction** — nothing a client can type reaches `satisfied`, asserted across both packs. Claim and verdict share the DOCUMENT channel so Phase 2 verification can raise a control (recording the claim on the intake channel would have pinned it at `partial` forever under worst-across). 27 new tests (355 total); the 58-question walk, its definition file, and the e2e's `intake-answers.json` are deleted
- [x] **Score ceiling — DECIDED and BUILT (2026-07-29): show both numbers.** `score()` emits `self_declared_score` (the headline if every partial were accepted in full) beside `score`; the report and CLI panel render both, labelled, and the zone always follows the evidenced number. Measured: **SDAIA 48 evidenced / 94 self-declared**; PDPL 39/49, held at 49 because the residency detector fired on a gate and no declaration can wave away a code finding. Rejected the two-step self-attestation: letting a client type their way to `satisfied` would gut §8.1. 6 new scoring tests + 3 report + 4 CLI
- [ ] **Human review of the control→artifact mapping** — authored in the build scripts, not in any source document. Higher leverage than the weights: impact-assessment alone carries 22 of SDAIA's 75 controls, so one client answer moves 22 controls at once
- [x] Self-declared documents → `partial` — DONE (2026-07-29) as the resolution rule for every artifact answer, not a separate feature. See the artifact-first entry above
- [x] Report i18n repointed at the artifact questionnaire (2026-07-29) — `start_step1_*`, `trajectory_intake`, `not_scoreable_body`; stale Arabic dropped so it falls back to English rather than describing a questionnaire that no longer exists. Also fixed the same latent bug in `deriveStartData` that the CLI scorecard had: "confirmed code findings" counted `evidence_source === "scan"`, which under-reports by five now that hybrids are labelled `document` while still carrying detectors
- [x] `npx` packaging — `tsc` build, `bin` launcher runs `dist/main.js`, all 8 packages publish-ready. Today's clone → `pnpm install` → workspace-filter is too much friction for a free tool
- [x] Findings-file summary + handoff moment — printed after scan and before score/report; derives counts from the file and states what it does not contain. Deliberately NOT auto-upload (would make ComplyLoop a Processor under PDPL Arts. 8/19/20/31 and cost the zero-telemetry claim); upload belongs to a contracted engagement, §6 2.5
- [x] **Document adequacy = §6 2.1 docanalysis** — DONE (2026-07-29). `packages/docanalysis` + `complyloop docs`: extraction → content-based classification → rubric judging → per-control `satisfied|partial|open` with quoted spans, written to the DOCUMENT channel so a verdict can move what a claim only pinned. Zero-network by construction (no endpoint/fetch/key in the package; `modelJudge` adapts a caller-supplied function). Every judgement carries analyzer + prompt + rubric version + output hash, required by the schema. 29 new tests. **Measured: acme fixture 44/87 → 44/49 once its two real documents were read; the director's chair unchanged at 48/94 because 0 of 790 text files is a compliance artifact.** Full detail and the four named limits in §0.7
- [x] **`self_declared_score` promotion defect** — FOUND AND FIXED as part of the above. It promoted EVERY `partial` to `satisfied`, which reported a considered verdict as an unverified claim the moment docanalysis could return one. `DocumentEntry` now records provenance; only `declared` is promoted; the schema forbids a `declared` entry from being `satisfied` (§0.3.6 enforced at the type level, not by the questionnaire's option list). Bare-string documents files still parse, as `declared`. 6 new scoring tests pin the distinction
- [ ] **Human review of the ten artifact rubrics** (`packages/docanalysis/rubrics/*.json`) → `status: reviewed`. Same reviewer as the pack and the control→artifact mapping, and the same class of judgement: a rubric decides whether a real client's real document passes. **Focus areas:** which criteria are `required` (a missing required criterion caps the artifact at `partial` however much else it covers); the 0.8/0.35 satisfied/partial thresholds; whether the criterion weights reflect what an assessor actually looks for; and the cue lists, which are the weakest part — they are lexical phrasings, and the acme measurement showed a good document matching only 20% of them before they were widened
- [x] **Per-control document verdicts reach scoring** — implemented as a more-specific document verdict that may improve, but never lower, the conservative artifact-level floor. The decision and its limits are recorded in `packages/scoring/DESIGN.md`; independent compliance review remains required before treating the resulting score as client evidence
- [x] **Local model: built, measured, capped (2026-07-31)** — `--local-model` verified end to end (pinned SHA-256 matches the live 2.50 GB HuggingFace file; inference in-process; no document text leaves the machine). Benchmarked against a hand-graded ground truth: lexical 23/30, model 21/30 with 4 false positives, so `LOCAL_MODEL_MAX_STATE` caps it at `partial`. Prompt rewritten to one criterion per call (`rubric-judge-2026.2`) — quote yield 27% → 82%; documents are chunked so a long policy cannot silently lose its tail. Full detail in §0.8
- [x] **Judge evaluation harness** — `packages/docanalysis/src/eval.ts` + graded corpus in `eval/cases.json` + `pnpm --filter @complyloop/docanalysis eval`. Tracks accuracy, false positives, quote yield and per-criterion failure rates, with a regression gate pinning the lexical judge at ≥0.76 accuracy / ≤3 false positives so a cue or rubric edit cannot quietly degrade judging
- [ ] **A real graded corpus** — the seed corpus is 3 synthetic documents, 5.4 KB, 2 of 10 artifact types, 1 grader, and states its own limits in `eval/cases.json`. Needs redacted real documents at realistic length across all ten artifact types, graded by someone with compliance standing. **Blocks** lifting `LOCAL_MODEL_MAX_STATE` and blocks trusting the §6 2.2 generator's self-check loop, which scores drafts with this same judge
- [ ] **IA-02 rubric wording** — the corpus's weakest criterion. Both graded impact assessments name sensitive personal-data attributes outright and judges still miss it; it is REQUIRED so every miss caps the artifact. For the §0.6 rubric reviewer; `test/eval.test.ts` pins it and should be retired when the wording is fixed
- [x] Multi-framework assessment — **ENGINE DONE**, one report with two gauges and a deduplicated action plan (§7.3). `scoreMulti()` (`packages/scoring`) scores each pack through the untouched `score()` and then regroups the gap items by UNIT OF WORK: `remediation_type: code` + fired detector → the code fix, else the control's primary artifact (including `process` controls, which is the artifact-first claim), else the detector, else the control id. Measured on the shipped packs: **SDAIA 75 → 17 units, PDPL 26 → 12, together 101 open controls → 23 actions**, 6 closing gaps in both. Rules, each documented at the function: **effort is the MAX of the grouped controls, never the sum** (one document, one effort); **points stay per framework and are never added into a combined total** (different denominators — a combined number would be meaningless); gates rank first, as in the single-pack plan. `MultiAssessment` (`packages/shared`) enforces at the schema boundary what makes this safe to show a client: per framework the plan covers *exactly* the gap-plan controls and is worth *exactly* the gap-plan points, so no point is invented, dropped, or double-counted. CLI: `complyloop score --pack a --pack b` (repeatable; a single `--pack` behaves as before) writes `.complyloop/multi-assessment.json` and prints a plain-text data summary. **Still open — not engine work:** the report's two-gauge layout and the terminal two-gauge panel are the reserved visual surface (Claude Code + Fable); they consume `MultiAssessment`, they must not recompute it. 16 new scoring tests + 11 shared + 8 CLI (553 total)
- [ ] **Renderer handoff: two-gauge report + terminal panel** — consumes `MultiAssessment` (`.complyloop/multi-assessment.json`, `schemas-json/multi-assessment.schema.json`). Must render N labelled gauges (never a combined score), the draft watermark per pack, and the action plan grouped by unit with per-framework points; must NOT add the per-framework points together for display. Reserved surface — Claude Code + Fable.
- [ ] **Founder task:** confirm whether SDAIA accreditation / a government tender actually requires PDPL evidence in the *same* submission. Changes whether the multi-framework bundle is a convenience or the default. Not answerable from the two archived PDFs
- [x] Pillar weighting / core-support ratio / SCOREABLE_MIN_COVERAGE — SETTLED 2026-07-29, all three kept as-is with the reasoning recorded in §0.6 (founder delegated the call)
- [x] Product call: scan-only headline — RESOLVED (this session) with coverage-gating. Below `SCOREABLE_MIN_COVERAGE` (0.5) the renderers withhold the number and report coverage instead; the gate banner only claims a cap when the cap binds. The "provisional score over assessed controls" alternative was ruled out by the numbers: PDPL's single assessed control fails, so it would still read 0/100. See §0
- [ ] → first real engagement (founder-run pipeline)
- [ ] Phase 2 items in §6 order
- [ ] Phase 3 items in §7 order
