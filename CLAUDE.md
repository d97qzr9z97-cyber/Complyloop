# ComplyLoop — agent instructions

**Start here:** read `PLAN.md` in full before touching anything — it is the
self-contained source of truth (product, architecture, data contracts, phase
plan, and a §0 handoff with current state). Read `MODEL.md` for which model
tier to build with.

## Guardrails (non-negotiable — from PLAN.md §3, §8)

- Run `pnpm install` first, then **`pnpm test && pnpm typecheck` before AND
  after every change**. All 7 packages must stay green (60 CLI tests + others;
  1 PDF test is opt-in via `RUN_PDF_TESTS=1`). Node ≥20, pnpm 9 via corepack.
- **Never weaken or delete a failing test to make it pass** — fix the code, or
  say the test is wrong. This is a compliance engine; wrong output is a legal
  liability, not just a bug.
- **Trust boundary:** the CLI (`packages/cli`) is the only client-side
  artifact. Rubrics, control weights, and scoring logic stay server/engine-side.
  Never move the full rubric into the CLI.
- **Determinism:** scoring (`packages/scoring`) and renderers (`packages/report`,
  CLI UI) are pure — no `new Date()` in them; timestamps are caller-supplied.
- **Detectors favor precision over recall** — a false finding in a client
  report is worse than a miss.
- **Terminal box/column math uses `visibleWidth()`, never `String.length`** —
  ANSI escapes inflate `.length` (see PLAN.md §0).
- zod-validate every external boundary (findings files, intake answers, pack
  files). Conventional commits. Files ≤800 lines. New behavior gets vitest tests.
- Do NOT commit or push unless asked. Work on a branch, never main.
- No hardcoded secrets — env vars, validated at startup.

## Division of labor — design surfaces are reserved for Claude Code + Fable 5

The engine agent (OpenCode) owns the deterministic engine and logic. **All
visual/frontend surfaces are reserved for Claude Code using the Fable 5 model —
do not restyle or redesign them.** Reserved surfaces:

- `apps/platform` — the Phase 2 web app UI (EN + AR).
- `packages/report` — the report's **visual layer**: HTML/CSS look, layout,
  and Arabic RTL styling. (The engine agent still owns the report's data,
  scoring inputs, and i18n string *contents* — just not the visual design.)
- `packages/cli/src/ui` — the terminal visual UI: gauge panel, zone bar,
  scorecard, progress bars.
- Any public landing / marketing site.

Rule of thumb for the engine agent: change **what data is shown and whether it
is correct**; leave **how it looks** to Fable. If a task needs visual/layout
work, note it and hand it back rather than restyling.

## graphify

This project has a knowledge graph at `graphify-out/`.

- For codebase questions, first run `graphify query "<question>"` when
  `graphify-out/graph.json` exists. Use `graphify path "<A>" "<B>"` for
  relationships and `graphify explain "<concept>"` for focused concepts —
  these return a scoped subgraph, usually much smaller than raw grep.
- If `graphify-out/wiki/index.md` exists, use it for broad navigation.
- Read `graphify-out/GRAPH_REPORT.md` only for broad architecture review.
- **After modifying code, run `graphify update .`** to keep the graph current
  (AST-only, no API cost).

## Where things are (see PLAN.md §3 for the full map)

- `packages/shared` — zod schemas / data contracts (§4). Everything hangs off these.
- `packages/detectors` — engine-agnostic GCC detectors (consume a `ScanContext`).
- `packages/frameworks/sdaia` — the SDAIA pack (75 cited controls; the moat).
- `packages/scoring` — pure deterministic `score()`.
- `packages/intake` — questionnaire definitions + answer resolution.
- `packages/report` — HTML→PDF report renderer.
- `packages/cli` — the `complyloop` CLI (scan / score / report + guided wizard).
- `e2e/fixtures/` — synthetic client repos for the red→green e2e (milestone 1.7).

## Next work

**Read PLAN.md §0 first — it opens with an "Engine agent, start here" block.**

State as of 2026-07-29:

- **One product, no tiers.** Tiering is a later packaging decision (§0.1). Do
  not gate a feature behind a tier or defer work because "a server makes it
  paid". Local-first, zero network, zero telemetry still hold, and the §1.3
  trust boundary (source never leaves the machine) is untouched.
- **The questionnaire is artifact-first.** It asks which documents a client
  holds — SDAIA 9 questions, PDPL 6 + 5 activity — not one per control. The old
  58/20-question walk, `definitions/sdaia-intake.json`, and the `ask_when`
  visibility machinery are all deleted.
- **Two scores.** `score()` emits `self_declared_score` beside `score`: what the
  client claims vs what is evidenced (SDAIA 94 vs 48 on a real repo). Renderers
  show both, labelled. **The zone always follows the evidenced score.**

Three rules that came out of this, now PLAN §0.3 rules 6 and 7:

- **A declaration is never satisfaction.** Nothing a client can type reaches
  `satisfied` — only a detector, a human, or document analysis. Do not add an
  option that does; that is what `self_declared_score` is for.
- **A claim and its verdict share an evidence channel.** Declarations write a
  `DocumentsFile` because that is where document analysis writes its verdict.
  The intake channel would pin the control at `partial` forever (worst-across).
- **`self_declared_score` never drives the zone** (§8.1 — a claim does not make
  anyone "evidence-ready").

**Buildable now:** (1) `npx` packaging; (2) findings-file summary + handoff
moment; (3) document adequacy (§6 2.1) — pluggable, opt-in model only.

**Not yours, needs a qualified compliance reviewer:** flipping either pack to
`status: reviewed`, and signing off the control→artifact mapping (§0.6). Every
other open decision in §0.6 is already settled — do not relitigate.
