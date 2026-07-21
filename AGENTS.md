# Agent instructions

See [CLAUDE.md](./CLAUDE.md) for the full agent guardrails and project map, and
[PLAN.md](./PLAN.md) for the self-contained build plan (the source of truth).

Quick rules: run `pnpm test && pnpm typecheck` before and after every change
(all 7 packages must stay green); never weaken a failing test to pass it; the
CLI is the only client-side artifact (rubric/scoring stay engine-side); scoring
and renderers are pure/deterministic; run `graphify update .` after code
changes; work on a branch and don't commit or push unless asked.
