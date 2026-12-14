# Market-Readiness Status

_Last verified: 2026-12-14 (branch `feat/model-revise-loop`)_

## Verdict

**Open-source public-repo release: READY — v0.6.0 (Apache-2.0, free).**
**Commercial "certified compliance product" positioning: still blocked** on a
qualified compliance sign-off, which is a human/legal gate rather than a code
defect.

The CLI is functional, deterministic, installable as a 16-package npm set, and
honest about its draft methodology. It now includes an application-endpoint
inventory and a prioritized **action plan** for small businesses. For a free
open-source GitHub release the remaining items are optional npm publishing and
the draft-pack disclaimer; the framework packs must continue to carry the draft
disclaimer until a qualified reviewer signs them off.

## Verified evidence

| Check | Result |
|---|---|
| `pnpm typecheck` | all 16 packages pass |
| `pnpm test` | **690 passed, 2 skipped** (opt-in PDF + live-model tests) |
| `pnpm build` | all packages compile |
| `pnpm audit` | **0 vulnerabilities** |
| `pnpm release:verify` | all 16 packages pack, install fresh, and run |
| Packed `complyloop --version` | `0.6.0`, matches `package.json` |
| Packed `--help` | every command renders its help page |
| Packed `scan` / `score` / `plan` / `certify` / `evidence` / `report` | all run on `e2e/fixtures/acme-fintech` |
| Packed knowledge base | loads the shipped review notes from `dist` |

## What this release adds

- **Application-endpoint inventory:** discovers routes from Express/Fastify,
  Next.js App and Pages routers, FastAPI/Flask, Django `urls.py`, Spring,
  ASP.NET, Go routers, Rust (Axum/Actix), Rails, Laravel and Swift Vapor. Each
  endpoint records method, route, file/line, and whether the same file carries
  AI or personal-data evidence, plus nearby auth/rate-limit signals. Routes are
  scope evidence and never reach `score()`.
- **`complyloop plan [findings]`:** writes `.complyloop/action-plan.md` and a
  matching `.json` — a prioritized checklist of code issues with exact
  file/line and a plain-language fix, endpoints to review, documents to create
  or obtain, governance/process actions, and the top actions by points/gates/
  effort. Works without a model.
- **AI-assisted mode writes the plan:** the agent has a `write_action_plan`
  tool and is instructed to produce the checklist before finishing.
- **Model evaluation:** the shipped Qwen3 4B Q4_K_M (2.50 GB) is the smallest
  reliable document judge we tested. Qwen3 1.7B Q4_K_M (1.28 GB) was evaluated
  and rejected for shipping: 0/11 criteria vs 6/11 for the 4B on the fixture
  impact assessment. Low-hardware users use the deterministic lexical judge.
- **Three new cited packs:** SDAIA Generative AI Guidelines (`sdaia-genai`, 12
  controls from Appendix 2), the PDPL Implementing Regulations (`pdpl-ir`, 22
  article-cited controls), and the NDMO Standards (`ndmo`, 20 specifications
  across the Data Classification and Personal Data Protection domains). The
  Implementing Regulation and NDMO PDFs were previously refused downloads and
  are now archived and verified.
- **`complyloop certify`:** a deterministic, data-driven roadmap of every
  authority a Saudi AI product hits, with the evidence each expects, the
  ComplyLoop coverage status, and an honest list of what only an external body
  can issue. Supports `--json`.
- **CBUAE pack:** `cbuae-ai`, 23 paragraph-cited controls from the in-force 2021
  Enabling Technologies guidelines (materiality, governance, design,
  management/monitoring, ethics, customer protection). The guidelines PDF is
  archived under `knowledge/sources/cbuae/` with provenance. This closes PLAN
  5A.1 and Phase 3.1.
- **Evidence generator (first half):** `packages/generator` + `complyloop
  evidence` write one DRAFT per artifact a pack requires, from the shipped
  rubrics, with cited controls, a reviewer checklist and a blank approver block.
  Deterministic and zero-network. The model-driven revision loop and the authored
  Arabic version remain open and are recorded as such.
- **EU AI Act pack:** `eu-ai-act`, 32 article-cited controls from the archived
  Official Journal text of Regulation (EU) 2024/1689. EUR-Lex's front end blocks
  automated retrieval, but the EU Publications Office cellar resource serves the
  official PDF and XHTML, now archived under `knowledge/sources/eu/`.
- **Model revise loop:** `@complyloop/inference` adds two transports (OpenAI-
  compatible endpoint; local command harness) and `complyloop evidence --revise
  --allow-model` runs the draft→judge→revise loop. A rewrite is accepted only if
  structure survives and rubric coverage improves; assisted drafts are banner-
  marked and the index records per-artifact coverage. No endpoint or key ships.
- **Version:** all 16 packages bumped to `0.6.0`.

## Remaining blockers (not code)

1. **Qualified compliance sign-off (only if claiming certification).** All
   seven packs are `status: "draft"`: SDAIA (75 controls), SDAIA GenAI (12),
   PDPL-KSA (26), PDPL-IR (22), NDMO (20), CBUAE-AI (23) and EU-AI-ACT (32),
   including the control→artifact mapping. A qualified reviewer must sign off before `status: "reviewed"`. Do
   not flip it as a code change. For the open-source release the draft watermark
   and disclaimers stay in place.
2. **Licence:** resolved — Apache-2.0 (`LICENSE`, `NOTICE`, and the `license`
   field in every publishable package).
3. **Public visibility:** resolved — the GitHub repository is public; `v0.1.0`,
   `v0.2.0`, `v0.2.1`, `v0.3.0` and `v0.4.0` are published and this branch prepares `v0.5.0`.
4. **npm publishing (optional):** all 16 packages must be published for
   `npx @complyloop/cli`; this needs credentials and permission to publish the
   `@complyloop` scope (see `RELEASE.md`). Cloning the repo works without it.
5. **Regulatory source redistribution:** `knowledge/sources/` archives the
   publisher PDFs for reproducibility. They remain subject to their publishers'
   terms and are called out in `NOTICE`; remove them if that is the preferred
   distribution position.
6. **Multi-framework report layout.** `scoreMulti()` and
   `complyloop score --pack a --pack b` produce the data and JSON, but the
   report's two-gauge layout is a reserved visual surface (Claude Code + Fable).
   Single-framework reports work today; this is a cross-sell gap, not a blocker
   for the open-source release.
7. **Local-model path.** Live-verified against the real 4B GGUF on 2026-12-13:
   `COMPLYLOOP_LIVE_MODEL=qwen3-4b-instruct-q4_k_m ... test:live` passed, and
   `complyloop docs` judged the fixture impact assessment at 6/11 (partial).
   The deterministic no-model path remains the default and is fully covered.
