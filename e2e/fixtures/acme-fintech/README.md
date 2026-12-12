# Fixture: acme-fintech

Synthetic client repo for the Phase 1 end-to-end proof (PLAN.md §5 1.7).
Violations are seeded deliberately; detectors must find them, and applying the
gap plan's remediations must move the score red → green.

**Rule:** violations are named ONLY here, never in the fixture sources. Detector
heuristics read text near the call site, so a comment naming a violation
suppresses the finding it was meant to seed (learned in 1.2, re-learned in 1.2b).

Seeded violations (all 8 detectors):

| File | Violation | Detector |
|---|---|---|
| `src/score.ts` | OpenAI call with no logging | `unlogged-model-call` |
| `src/score.ts` | unpinned model id (`gpt-4o`) | `unpinned-model` |
| `src/score.ts` | customer PII (name, national id) in the prompt | `pii-in-prompt` |
| `src/score.ts` | fully automated decision, no human review | `no-human-checkpoint` |
| `src/score.ts` | no feature flag / disable path around the call | `no-kill-switch` |
| `src/config.ts` | inference region + endpoint outside the GCC | `data-residency-signal` |
| `src/ui.ts` | user-facing decision text, no AI disclosure anywhere | `missing-disclosure` |
| (repo-wide) | no tests exercising model outputs | `no-eval-tests` |
| `src/api.ts` | one neutral Express status endpoint (endpoint inventory demo) | — |

This fixture is synthetic. It must never contain real client data (PLAN.md §8.4).
