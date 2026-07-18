# ComplyLoop

AI governance evidence engine for the GCC. A client-side scanner detects AI usage in a
codebase; a server-side engine merges scan findings with intake answers and documents,
scores against regulatory frameworks (SDAIA first), and generates the missing evidence.

**Read [PLAN.md](PLAN.md) first** — it is the self-contained build plan (product spec,
data contracts, knowledge-base sources, phases, milestones). This README only covers the
repo mechanics.

## Layout

- `packages/shared` — the four core data contracts (PLAN.md §4) as zod schemas,
  exported as JSON Schema via `pnpm schemas:export`.
- `packages/frameworks/sdaia` — SDAIA framework pack (currently a 10-control stub;
  full pack is milestone 1.3b).
- `e2e/fixtures/acme-fintech` — synthetic client repo with seeded violations.
- `knowledge/sources/` — archived primary regulatory sources (currently the CBUAE
  Federal Decree-Law No. 6 of 2025).

## Commands

```bash
pnpm install
pnpm test            # all package tests
pnpm typecheck
pnpm schemas:export  # write JSON Schemas to packages/shared/schemas-json/
```

## Status

Milestone 1.0 complete (monorepo, schemas, stub pack, fixture skeleton, CI).
Next: 1.1 scanner decision, 1.3a SDAIA source archiving — see PLAN.md §9.
