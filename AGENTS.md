# Agent instructions

See [CLAUDE.md](./CLAUDE.md) for the full agent guardrails and project map, and
[PLAN.md](./PLAN.md) for the self-contained build plan (the source of truth).

Quick rules: run `pnpm test && pnpm typecheck` before and after every change
(all 16 packages must stay green); never weaken a failing test to pass it; the
CLI is the only client-side artifact (rubric/scoring stay engine-side); scoring
and renderers are pure/deterministic; run `graphify update .` after code
changes; work on a branch and don't commit or push unless asked.

**Current surface (see PLAN.md §0 "CLI conversational agent & onboarding UX"):**
the user-facing product is `complyloop` — a yes/no onboarding that auto-downloads
a baked-in local model and runs `complyloop assist`, a step-by-step local-LLM
agent. Merged to `main`; the repository is public under Apache-2.0. The
node-llama-cpp inference path is **not exercised by CI** (no model/network); only
the scripted-client path is tested — verify live UX on a machine with the model.
