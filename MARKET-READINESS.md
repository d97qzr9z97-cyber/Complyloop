# Market-Readiness Status

_Last verified: 2026-12-13 (branch `feat/smb-action-plan`)_

## Verdict

**Open-source public-repo release: READY — v0.2.0 (Apache-2.0, free).**
**Commercial "certified compliance product" positioning: still blocked** on a
qualified compliance sign-off, which is a human/legal gate rather than a code
defect.

The CLI is functional, deterministic, installable as a 9-package npm set, and
honest about its draft methodology. It now includes an application-endpoint
inventory and a prioritized **action plan** for small businesses. For a free
open-source GitHub release the remaining items are optional npm publishing and
the draft-pack disclaimer; the framework packs must continue to carry the draft
disclaimer until a qualified reviewer signs them off.

## Verified evidence

| Check | Result |
|---|---|
| `pnpm typecheck` | all 9 packages pass |
| `pnpm test` | **594 passed, 2 skipped** (opt-in PDF + live-model tests) |
| `pnpm build` | all packages compile |
| `pnpm audit` | **0 vulnerabilities** |
| `pnpm release:verify` | all 9 packages pack, install fresh, and run |
| Packed `complyloop --version` | `0.2.0`, matches `package.json` |
| Packed `--help` | every command renders its help page |
| Packed `scan` / `score` / `plan` / `report` | all run on `e2e/fixtures/acme-fintech` |
| Packed knowledge base | loads the shipped review notes from `dist` |

## What this release adds

- **Application-endpoint inventory:** discovers routes from Express/Fastify,
  Next.js App and Pages routers, FastAPI/Flask, Django `urls.py`, Spring, Go
  routers, Rails and Laravel. Each endpoint records method, route, file/line,
  and whether the same file carries AI or personal-data evidence, plus nearby
  auth/rate-limit signals. Routes are scope evidence and never reach `score()`.
- **`complyloop plan [findings]`:** writes `.complyloop/action-plan.md` and a
  matching `.json` — a prioritized checklist of code issues with exact
  file/line and a plain-language fix, endpoints to review, documents to create
  or obtain, governance/process actions, and the top actions by points/gates/
  effort. Works without a model.
- **AI-assisted mode writes the plan:** the agent has a `write_action_plan`
  tool and is instructed to produce the checklist before finishing.
- **Lite local model:** `qwen3-1.7b-instruct-q4_k_m` (1.28 GB) is available via
  `complyloop model install qwen3-1.7b-instruct-q4_k_m` for low-RAM machines.
  The default remains Qwen3 4B (2.50 GB) for document-judging accuracy.
- **Version:** all 9 packages bumped to `0.2.0`.

## Remaining blockers (not code)

1. **Qualified compliance sign-off (only if claiming certification).** Both
   packs are `status: "draft"`: SDAIA (75 controls) and PDPL-KSA (26 controls),
   including the control→artifact mapping. A qualified reviewer must sign off
   before `status: "reviewed"`. Do not flip it as a code change. For the
   open-source release the draft watermark and disclaimers stay in place.
2. **Licence:** resolved — Apache-2.0 (`LICENSE`, `NOTICE`, and the `license`
   field in every publishable package).
3. **Public visibility:** resolved — the GitHub repository is public; `v0.1.0`
   is published and this branch prepares `v0.2.0`.
4. **npm publishing (optional):** all 9 packages must be published for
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
7. **Local-model path.** It is opt-in and skipped in CI because it needs the
   weights (2.50 GB default, 1.28 GB lite). The deterministic no-model path is
   fully covered; run `pnpm --filter @complyloop/cli test:live` on a machine
   with the model before claiming the assisted path.
