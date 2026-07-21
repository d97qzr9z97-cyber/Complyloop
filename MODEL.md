# Model guidance for continuing this build

This project can be built with any capable coding model. This note records
**which model to prefer** when driving the work through an agentic coding tool
(OpenCode, Claude Code, etc.), based on what the codebase actually demands.

## What the work demands

ComplyLoop is **correctness-sensitive but not research-hard**. The remaining
work (1.7 e2e, fixtures, the PDPL-KSA overlay pack) is careful TypeScript,
deterministic scoring logic, exact regulatory citations, and precision-over-
recall detectors — where a *wrong* finding in a client report is worse than a
miss. That rewards a strong **coding** model with a **generous request budget**,
not a frontier reasoning model you can only call a handful of times per session.

## Why request budget dominates

Agentic coding is request-hungry: every read / edit / test / grep is a
round-trip, and one task ("build 1.7 e2e") is easily 30–60 requests. A model
with a low per-session cap is self-eliminating as a daily driver — you hit the
wall mid-task.

## Recommended setup (OpenCode subscription, quotas as of 2026-07-21)

| Role | Model | Budget (req / 5h) | Why |
|---|---|---|---|
| **Primary driver** | **Kimi K2.7 Code** | 1,350 | Only explicit "Code"-tier model with the highest sustainable coding budget. Do ~90% of building here. |
| **Heavy-reasoning backup** | **DeepSeek V4 Pro** | 3,450 | Switch for the thinky moments (scoring changes for the PDPL overlay, debugging why the fixture won't go green). Big budget = no rationing. |
| Occasional consultant | Qwen3.7 Max | 950 | Fine for a hard one-off; too tight to main. |

**Avoid as a driver:** the ultra-high-quota "Flash" tiers (DeepSeek V4 Flash
~31k/5h, MiMo-V2.5 ~30k/5h). Those quotas signal small/cheap models tuned for
volume, not the careful correctness a compliance engine needs. Fine for bulk
mechanical work (mass renames, doc scaffolding); **risky for scoring logic**,
where a subtle bug ships wrong numbers to a paying client.

**Also too tight to main:** Grok 4.5 (120/5h), Kimi K3 (110/5h) — you run out
mid-task.

> **Rule of thumb:** drive with Kimi K2.7 Code, keep DeepSeek V4 Pro on the
> bench for hard reasoning, and never main a Flash model on a product where
> wrong output is a legal-liability problem.

## Design surfaces → Claude Code + Fable 5 (not the engine driver)

All visual/frontend work is reserved for **Claude Code using the Fable 5 model**
(`claude-fable-5`), which is tuned for design/frontend. The engine driver
(Kimi K2.7 Code, etc.) owns logic and correctness and should **not** restyle
these surfaces:

- `apps/platform` — Phase 2 web app UI (EN + AR)
- `packages/report` — HTML/CSS visual layer + Arabic RTL styling (engine agent
  still owns the report's data and i18n string contents)
- `packages/cli/src/ui` — terminal gauge panel, zone bar, scorecard, progress bars
- any public landing / marketing site

Boundary: engine driver changes **what data is shown and whether it's correct**;
Fable owns **how it looks**. See CLAUDE.md "Division of labor".

## The guardrail that makes a cheaper model safe here

Whatever model runs, keep the repo discipline that keeps it on the rails:

- Run **`pnpm test && pnpm typecheck`** after every change — all 7 packages must
  stay green. This is the single most important safety net.
- Every system boundary is **zod-validated**; scoring is **pure/deterministic**
  (no `new Date()` in renderers or scoring); detectors favor **precision over
  recall**. Don't let a model relax any of these to make something pass.
- New behavior gets tests (vitest). Don't weaken a failing test to go green —
  fix the code.

_This is advisory. Model names/quotas will go stale; re-evaluate against the
current OpenCode roster when they change._
