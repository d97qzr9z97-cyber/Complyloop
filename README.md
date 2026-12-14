# ComplyLoop

**AI governance evidence engine for Saudi Arabia.** A local CLI reads your codebase,
asks which compliance documents you hold, reads those documents, and scores you against
Saudi regulatory frameworks — reporting *what is evidenced* separately from *what is
claimed*.

**Free and open source (Apache-2.0).** No account, no pricing, no telemetry.

Never "compliant" — always "evidence-ready". That is a legal-liability rule, not a
style preference, and a test fails on the word.

> **Read [PLAN.md](PLAN.md) before contributing.** It is the self-contained source of
> truth: product, architecture, data contracts, phase plan, and a §0 handoff with the
> current state. This README covers only how to run the thing.

## The trust boundary

**Your source code never leaves your machine.** The scanner runs locally, with zero
network calls and zero telemetry. It writes a findings file containing control-mapped
facts — file paths, counts, categories — plus optional context lines of ≤120 characters
that you can strip entirely with `--no-context`. The CLI prints exactly what that file
does and does not contain before you do anything with it.

Nothing is ever uploaded. If you want someone to review your findings, you send the
file yourself, deliberately.

## Quick start

Requires Node ≥ 20 and pnpm 9 (via corepack).

```bash
pnpm install
pnpm complyloop            # the guided entry point — answers yes/no, no commands to learn
```

`pnpm complyloop` runs the CLI from the workspace with no build step. To install a
permanent `complyloop` command on your PATH (so you can just type `complyloop`
from anywhere), run once after install:

```bash
pnpm --filter @complyloop/cli link --global
```

**Just run `complyloop`.** With no arguments it confirms the project folder, lets you
choose a guided or quick assessment, and then starts the selected flow:

- **Guided assessment** — the local agent scans your code, explains the product signals
  it found, pauses for confirmation, shows the readiness score, and asks about relevant
  evidence documents one at a time. It asks before recording a document, drafting an
  evidence artifact, or generating the final report.
- **Quick assessment** — runs the deterministic scan and score path without the guided
  conversation.

The guided assessment uses the baked-in local model. If it is not on your machine yet,
ComplyLoop downloads it once (2.50 GB) and runs it locally afterwards. You never need to
choose a model. The agent's model verdicts are capped at `partial`; only a human can
certify a document as fully evidenced.

On a low-RAM machine, the 4B model can be slow. We tested the lighter Qwen3 1.7B
Q4_K_M: it is 1.28 GB and faster, but on our fixture impact assessment it scored
0/11 criteria vs 6/11 for the 4B, so it is not shipped as a supported judge. If
the 4B is too slow, omit `--local-model` and use the deterministic lexical judge —
it needs no weights and no network.

The lower-level commands, once installed as a binary:

```bash
complyloop scan .           # writes .complyloop/findings.json — gitignore this
complyloop score            # readiness scorecard
complyloop plan             # prioritized to-do list: code, endpoints, documents, process
complyloop certify          # the full Saudi operating/certification path and what is external
complyloop evidence         # draft the documents a framework needs, from its rubrics
complyloop evidence --revise --allow-model  # opt-in: let a configured model rewrite the drafts
complyloop docs <file...>   # read compliance documents against their rubric
complyloop report           # full HTML/PDF report (EN + AR)
```

`plan` is the small-business view: it reads the scan and the current score, then writes
`.complyloop/action-plan.md` — a checklist of code issues with file/line locations and a
plain-language fix, endpoints to review (AI-related and personal-data surfaces), documents
to create or obtain, governance/process actions, and the top actions ranked by points and
effort. It also writes the same plan as JSON for automation.

Endpoint discovery covers Express/Fastify, Next.js App and Pages routers, FastAPI/Flask,
Django `urls.py`, Spring, ASP.NET, Go routers, Rust (Axum/Actix), Rails, Laravel and Swift
Vapor. Source scanning covers TypeScript/JavaScript, Python, Go, Java/Kotlin, Ruby, PHP,
C#, Rust and Swift.

`assist` is the lower-level conversational agent. It runs autonomously between explicit
user questions, while keeping the same safety checkpoints as the guided onboarding:

```bash
complyloop assist . --local-model <alias>       # guided local-model assessment
complyloop assist . --resume                    # continue a paused session
complyloop assist . --watch                     # re-run when the repo changes
complyloop assist . --large                     # extra spacing for narrow terminals
```

A session checkpoints to `.complyloop/assist-state.json` every turn, so `--resume` picks
up after a user pause, turn cap, or interruption. Resume refuses to continue if the source
findings or `documents.json` changed since the checkpoint. `--watch` debounces bursts of
file changes and runs the agent autonomously without re-scanning unchanged evidence.
Neither mode mutates evidence in the background beyond what the agent itself records after
the required user confirmation.

A scan alone evidences only ~13% of the SDAIA framework — most controls are satisfied
by documents, not code. The tool withholds the headline score below 50% coverage and
tells you what it still needs, rather than reporting a zero it has not earned.

## What is built

| Package | What it does |
|---|---|
| `shared` | zod data contracts (PLAN §4) — everything hangs off these |
| `detectors` | 8 GCC-specific detectors + AI/HTTP-gateway, personal-data, document and endpoint/API-route inventory |
| `frameworks/sdaia` | **75 cited controls** — all of Annexure C of the AI Ethics Principles |
| `frameworks/sdaia-genai` | **12 cited controls** — the Appendix 2 GenAI checklist |
| `frameworks/pdpl-ksa` | **26 Article-cited controls** (PDPL Articles 4–41) |
| `frameworks/pdpl-ir` | **22 Article-cited controls** — the PDPL Implementing Regulations |
| `frameworks/ndmo` | **20 specification-cited controls** — NDMO data classification + PDP domains |
| `frameworks/cbuae-ai` | **23 paragraph-cited controls** — CBUAE Big Data Analytics & AI guidelines (UAE, in force) |
| `frameworks/eu-ai-act` | **32 article-cited controls** — Regulation (EU) 2024/1689, from prohibited practices to GPAI and incident reporting |
| `scoring` | pure deterministic `score()` — no clock, no LLM, no randomness |
| `intake` | artifact-first questionnaire (~9 questions, not 58) |
| `docanalysis` | document adequacy: classify → rubric → per-control verdict with quoted spans |
| `generator` | drafts the documents a pack needs from its rubrics — every draft marked DRAFT with a blank approval block |
| `inference` | opt-in model transport: OpenAI-compatible endpoint or a local command harness; no endpoint or key ships |
| `report` | deterministic HTML → PDF renderer, English + Arabic RTL |
| `cli` | the `complyloop` binary — the only client-side artifact |

`e2e/fixtures/acme-fintech` is a synthetic client repo with seeded violations, used to
prove the red → green journey only closes when code fixes and accepted documents land
together.

## Status, honestly

Phase 1 is complete and green. The source is released under **Apache-2.0**
(see [LICENSE](LICENSE) and [NOTICE](NOTICE)). **All seven framework packs are
`status: draft`** and every report they produce carries a "methodology DRAFT"
watermark — they have not been signed off by a qualified compliance reviewer,
which is blocking for any real client. See PLAN §0.6.

Not published to npm yet. Not yet built: the parallel authored Arabic version of
the evidence generator (§6 2.2), the web platform (§6 2.4), and the PDPL-UAE pack
(the official text is archived in Arabic but is Arabic-only and does not extract
cleanly — see `knowledge/sources/uae/`).
The CBUAE pack ships from the in-force 2021 Enabling Technologies guidelines; the
EU AI Act pack ships from the archived Official Journal text. Sector-regulator packs (SAMA/CMA/CITC/MOH/NHIC) are named
as gaps rather than invented; `complyloop certify` states that explicitly.

For an investor-safe walkthrough, see
[`knowledge/review/investor-demo.md`](knowledge/review/investor-demo.md) and the
provisional methodology packet at
[`knowledge/review/provisional-compliance-review.md`](knowledge/review/provisional-compliance-review.md).

## License and contributions

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The framework packs are
methodology drafts, not legal advice or certification. Regulatory source PDFs
under `knowledge/sources/` are archived for reproducibility and remain subject
to their publishers' terms.

Contributions are welcome via GitHub issues and pull requests. Before opening a
PR, run `pnpm test && pnpm typecheck` and `pnpm release:verify`; new behaviour
needs vitest coverage, and a failing test is fixed in code rather than weakened.

## Development

```bash
pnpm install
pnpm test        # all packages
pnpm typecheck
pnpm build       # compile every package to dist/
pnpm schemas:export                              # JSON Schemas from the zod contracts
pnpm release:verify                              # pack all 16 packages, install them fresh, run the CLI
pnpm --filter @complyloop/docanalysis eval       # judge accuracy against the graded corpus
```

Release/publishing steps and the human compliance gate are in
[RELEASE.md](RELEASE.md). `pnpm release:verify` is the gate that proves the
multi-package install works; a single CLI tarball is not installable until the
fifteen support packages are published.

`pnpm test && pnpm typecheck` must be green before **and** after every change — all 14
packages. One PDF test is opt-in behind `RUN_PDF_TESTS=1` to avoid a 300 MB Chromium
download in the default suite.

Note: run the CLI in this workspace through `pnpm complyloop` (an alias for
`pnpm --filter @complyloop/cli complyloop`, which runs via tsx). Workspace packages
resolve `exports` to TypeScript source for development; `publishConfig` repoints them
at `dist/` on pack and publish, so an installed copy runs the compiled build.

Dependency notices: `pnpm install` prints one upstream deprecation warning —
`@tinyhttp/content-disposition@2.2.4`, a dev-only download-path dependency of
`node-llama-cpp → ipull`. Every published version of that fork is deprecated in
favour of `content-disposition@3`, but `ipull` has not migrated yet, so there is no
safe override. It carries no security advisory (`pnpm audit` reports zero
vulnerabilities) and will disappear when `ipull` updates.

Conventional commits. Files ≤ 800 lines. New behaviour gets vitest tests. Never weaken
a failing test to make it pass — fix the code, or say the test is wrong.

## Regulatory sources

Every control cites a primary source, archived under `knowledge/sources/` so the rubric
stays reproducible even if the URLs die. See `knowledge/sources/sdaia/SOURCES.md` for
provenance and what is still missing.
