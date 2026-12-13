# Release Process

ComplyLoop ships as **15 publishable npm packages**. All 15 must be published
before `npx @complyloop/cli` works, because the CLI depends on the other eight.

## Preconditions

- Node.js ≥ 20 and pnpm 9 (via corepack).
- `npm login` with publish rights to the `@complyloop` scope.
- `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test` and
  `pnpm audit` all pass.
- `pnpm release:verify` passes. It packs all 15 packages, installs the tarballs
  into a fresh project, checks every `--help` page, and runs the installed
  `complyloop scan`, `score`, `plan`, and `report` on the fixture. A single CLI
  tarball alone is **not** installable before the sibling packages are
  published; this script proves the complete set works.
- **Licence:** Apache-2.0 (`LICENSE` and `NOTICE`). Pricing is free/open
  source; there is no paid tier in this repository.
- **Distribution:** the primary release is the public GitHub repository. npm
  publishing is optional and only needed for `npx @complyloop/cli`; a clone
  works without an npm account. Support is via GitHub issues.

## Publish order

Dependencies first:

1. `@complyloop/shared`
2. `@complyloop/detectors`
3. `@complyloop/framework-sdaia`
4. `@complyloop/framework-pdpl-ksa`
5. `@complyloop/scoring`
6. `@complyloop/intake`
7. `@complyloop/docanalysis`
8. `@complyloop/report`
9. `@complyloop/cli`

`pnpm publish` (not `npm publish` on the source tree) is required: it rewrites
`workspace:*` dependencies to the real versions. `prepack` runs the build.

```bash
for pkg in shared detectors framework-sdaia framework-pdpl-ksa scoring intake docanalysis report cli; do
  pnpm --filter "@complyloop/$pkg" publish --access public --no-git-checks
done
```

`framework-sdaia`, `framework-sdaia-genai`, `framework-pdpl-ksa`,
`framework-pdpl-ir`, `framework-ndmo`, `framework-cbuae-ai` and
`framework-eu-ai-act` live under `packages/frameworks/`;
the filter names above are the package names, not directory names.

## Verify the published set

```bash
npx @complyloop/cli --version
npx @complyloop/cli scan .
```

If the install reports 404s for `@complyloop/*`, one or more of the fourteen
support packages was not published, or was published with
`publishConfig.access` not set to `public`.

## Human compliance gate

All seven framework packs (SDAIA, SDAIA-GenAI, PDPL-KSA, PDPL-IR, NDMO,
CBUAE-AI, EU-AI-ACT) are
`status: "draft"` in their control data. They must
remain `draft` until a qualified compliance reviewer has reviewed and signed
off the methodology and the control→artifact mapping. **Do not change
`status: "draft"` to `"reviewed"`** — that is a human legal sign-off, not a code
change. See `PLAN.md` §0.6.

Reports and CLI output carry the **methodology DRAFT** watermark while this is
true. The product says *evidence-ready* / *readiness assessment*, never
*compliant* or *certified*.
