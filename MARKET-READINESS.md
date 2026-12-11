# Market-Readiness Status

_Last verified: 2026-12-11 (branch `feat/cli-ux-and-1.7-e2e`)_

## Verdict

**Open-source public-repo release: PUBLISHED — v0.1.0 (Apache-2.0, free).**
**Commercial "certified compliance product" positioning: still blocked** on a
qualified compliance sign-off, which is a human/legal gate rather than a code
defect.

The CLI is functional, deterministic, installable as a 9-package npm set, and
honest about its draft methodology. For a free open-source GitHub release the
remaining items are optional npm publishing and the standard repository
housekeeping; the framework packs must continue to carry the draft disclaimer
until a qualified reviewer signs them off.

## Verified evidence

| Check | Result |
|---|---|
| `pnpm typecheck` | all 9 packages pass |
| `pnpm test` | **573 passed, 2 skipped** (opt-in PDF + live-model tests) |
| `pnpm build` | all packages compile |
| `pnpm audit` | **0 vulnerabilities** |
| `pnpm release:verify` | all 9 packages pack, install fresh, and run |
| Packed `complyloop --version` | `0.1.0`, matches `package.json` |
| Packed `--help` | every command renders its help page |
| Packed `scan` / `score` / `report` | all run on `e2e/fixtures/acme-fintech` |
| Packed knowledge base | loads the shipped review notes from `dist` |

## Fixed in this pass

- Per-command `--help`/`-h` for `scan`, `score`, `report`, `docs`, `scope`,
  `assist`, and `model`; help text moved to `packages/cli/src/help.ts`.
- Help discoverability in the brief and argv tests.
- Packaged knowledge base: review notes now ship inside the CLI package and
  resolve correctly from both `src/` and `dist/`; oversized single sources are
  truncated with their citation instead of being dropped.
- Release verification (`pnpm release:verify`) proving the 9-package
  distribution, not just the CLI tarball.
- Packaging metadata (`repository`, `bugs`) and tests for internal dependency
  publishability and version consistency.
- `RELEASE.md` with publish order, commands, and the human compliance gate.
- `assist --pack`, `--risk-tier`, and `--client` are now actually passed
  through; previously they were parsed and ignored.

## Remaining blockers (not code)

1. **Qualified compliance sign-off (only if claiming certification).** Both
   packs are `status: "draft"`: SDAIA (75 controls) and PDPL-KSA (26 controls),
   including the control→artifact mapping. A qualified reviewer must sign off
   before `status: "reviewed"`. Do not flip it as a code change. For the
   open-source release the draft watermark and disclaimers stay in place.
2. **Licence:** resolved — Apache-2.0 (`LICENSE`, `NOTICE`, and the `license`
   field in every publishable package).
3. **Public visibility:** the GitHub repository is made public as the release
   step; no code change is required.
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
   2.50 GB weights. The deterministic no-model path is fully covered; run
   `pnpm --filter @complyloop/cli test:live` on a machine with the model before
   claiming the assisted path.
