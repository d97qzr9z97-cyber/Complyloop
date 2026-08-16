# ComplyLoop

**AI governance evidence engine for Saudi Arabia.** A local CLI reads your codebase,
asks which compliance documents you hold, reads those documents, and scores you against
Saudi regulatory frameworks — reporting *what is evidenced* separately from *what is
claimed*.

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

**Just run `complyloop`.** With no arguments it explains the two modes and asks only
yes/no:

- **Dry run** — scans your code and hands you a readiness report. Fast, fully
  automatic.
- **AI agent** — a private model runs on your machine and guides you step by step,
  confirms which documents you hold, and drafts the ones you're missing. If the model
  isn't on your machine yet, it downloads automatically (one-time, fully offline
  afterwards). You never name or choose a model — that's baked in.

The lower-level commands, once installed as a binary:

```bash
complyloop scan .           # writes .complyloop/findings.json — gitignore this
complyloop score            # readiness scorecard
complyloop docs <file...>   # read compliance documents against their rubric
complyloop report           # full HTML/PDF report (EN + AR)
```

`assist` is the conversational agent. Without a model it's a dry run (scan → score →
report); with a local model it clarifies findings, confirms the documents you hold, and
drafts the ones you're missing:

```bash
complyloop assist . --local-model <alias>              # conversational pass (add --autonomous)
complyloop assist . --resume                          # continue a paused session from its checkpoint
complyloop assist . --local-model <alias> --watch      # re-run the agent whenever the repo changes
complyloop assist . --large                            # extra spacing for narrow terminals
```

A session checkpoints to `.complyloop/assist-state.json` every turn, so `--resume` picks
up where a turn-cap or Ctrl-C left off, and `--watch` loops continuously without re-scanning
from scratch. Resume refuses to continue if `documents.json` changed since the checkpoint.
Watch debounces bursts of file changes and always runs autonomously. Neither mutates evidence
in the background beyond what the agent itself records.

A scan alone evidences only ~13% of the SDAIA framework — most controls are satisfied
by documents, not code. The tool withholds the headline score below 50% coverage and
tells you what it still needs, rather than reporting a zero it has not earned.

## What is built

| Package | What it does |
|---|---|
| `shared` | zod data contracts (PLAN §4) — everything hangs off these |
| `detectors` | 8 GCC-specific detectors + AI, personal-data and document discovery |
| `frameworks/sdaia` | **75 cited controls** — all of Annexure C of the AI Ethics Principles |
| `frameworks/pdpl-ksa` | **26 Article-cited controls** (PDPL Articles 4–41) |
| `scoring` | pure deterministic `score()` — no clock, no LLM, no randomness |
| `intake` | artifact-first questionnaire (~9 questions, not 58) |
| `docanalysis` | document adequacy: classify → rubric → per-control verdict with quoted spans |
| `report` | deterministic HTML → PDF renderer, English + Arabic RTL |
| `cli` | the `complyloop` binary — the only client-side artifact |

`e2e/fixtures/acme-fintech` is a synthetic client repo with seeded violations, used to
prove the red → green journey only closes when code fixes and accepted documents land
together.

## Status, honestly

Phase 1 is complete and green. **Both framework packs are `status: draft`** and every
report they produce carries a "methodology DRAFT" watermark — they have not been signed
off by a qualified compliance reviewer, which is blocking for any real client. See
PLAN §0.6.

Not published to npm yet. Not yet built: the evidence generator (§6 2.2), the web
platform, and the CBUAE / PDPL-UAE / EU AI Act packs.

For an investor-safe walkthrough, see
[`knowledge/review/investor-demo.md`](knowledge/review/investor-demo.md) and the
provisional methodology packet at
[`knowledge/review/provisional-compliance-review.md`](knowledge/review/provisional-compliance-review.md).

## Development

```bash
pnpm install
pnpm test        # all packages
pnpm typecheck
pnpm build       # compile every package to dist/
pnpm schemas:export                              # JSON Schemas from the zod contracts
pnpm --filter @complyloop/docanalysis eval       # judge accuracy against the graded corpus
```

`pnpm test && pnpm typecheck` must be green before **and** after every change — all 9
packages. One PDF test is opt-in behind `RUN_PDF_TESTS=1` to avoid a 300 MB Chromium
download in the default suite.

Note: run the CLI in this workspace through `pnpm complyloop` (an alias for
`pnpm --filter @complyloop/cli complyloop`, which runs via tsx). Workspace packages
resolve `exports` to TypeScript source for development; `publishConfig` repoints them
at `dist/` on pack and publish, so an installed copy runs the compiled build.

Conventional commits. Files ≤ 800 lines. New behaviour gets vitest tests. Never weaken
a failing test to make it pass — fix the code, or say the test is wrong.

## Regulatory sources

Every control cites a primary source, archived under `knowledge/sources/` so the rubric
stays reproducible even if the URLs die. See `knowledge/sources/sdaia/SOURCES.md` for
provenance and what is still missing.
