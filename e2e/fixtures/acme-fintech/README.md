# Fixture: acme-fintech

Synthetic client repo for the Phase 1 end-to-end proof (PLAN.md §5 1.7).
Violations are seeded deliberately; detectors must find them, and applying the
gap plan's remediations must move the score red → green.

Seeded violations:
- `src/score.ts` — OpenAI call with no logging (→ `unlogged-model-call`),
  unpinned model id (→ `unpinned-model`), customer PII in the prompt
  (→ `pii-in-prompt`), fully automated decision (→ `no-human-checkpoint`).
- No eval tests anywhere (→ `no-eval-tests`).
- No AI-use disclosure in `src/ui.ts` (→ `missing-disclosure`).

This fixture is synthetic. It must never contain real client data (PLAN.md §8.4).
