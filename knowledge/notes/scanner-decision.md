# Milestone 1.1 — scanner foundation decision

**Decision: WRAP `@systima/comply` as a dependency.** (PLAN.md §5 1.1 decision point)
Audited 2026-07-19 against github.com/systima-ai/comply @ HEAD (npm `@systima/comply`
v0.3.1).

## License boundary — clean

- Repo root LICENSE is Apache 2.0; npm package metadata declares `Apache-2.0`.
- The concern that only a CLI shell might be open did NOT materialize: the full
  detection engine lives in `packages/core/src` under the same license. No
  "proprietary" / "all rights reserved" / dual-license markers anywhere in core.
  (Systima's paid products are separate repos/services, not a fenced part of this one.)

## What the engine actually provides (all programmatically exported)

- `scan()` plus scanners: import-scanner (TS/JS via TS Compiler API),
  python-import-scanner (web-tree-sitter), dependency-scanner, config-scanner,
  doc-scanner, file-walker.
- `traceCallChains()` + `detectSink()` — call-chain tracing to sinks; this is the
  piece our `unlogged-model-call` / `pii-in-prompt` detectors build on.
- Classifier (`classifySystem`, `detectUndeclaredSystems`, domain detection).
- **39 framework patterns in a plain JSON knowledge file** (`knowledge/frameworks/
  ai-frameworks.json`) loaded via `resolveKnowledgePath` — data-driven, so adding
  GCC-relevant patterns (Arabic NLP models, regional cloud SDKs) is a JSON edit,
  not a fork.
- Reporters (JSON/SARIF/markdown/PDF/PR-comment), diff/baseline, doctor.
- Types exported: `Finding`, `ScanResult`, `CallChainTrace`, etc.

## Consequences for the build

1. `packages/cli` depends on `@systima/comply`; ComplyLoop's own code is:
   detectors (§5 1.2) layered on `scan()`/`traceCallChains()` output, plus a
   translator from Systima's `ScanResult` into our §4.1 findings format.
2. EU-AI-Act-specific parts (obligations checks, Annex III categories) are simply
   unused for SDAIA work — and become a free head start for the Phase 3 EU pack.
3. Version-pin the dependency and snapshot its framework JSON at build time so
   findings stay reproducible (same versioning rule as our packs, §8.6).
4. Apache 2.0 obligations: retain license/NOTICE attribution in the shipped CLI.
5. Risk accepted: upstream is young (v0.3.x, single company). Mitigation: the
   translator isolates us — if upstream dies or diverges, we replace the engine
   behind one interface without touching detectors, packs, or scoring.

## Rejected alternative

Building a minimal own engine on web-tree-sitter: ~2–4 weeks to reach parity with
what wrapping gives us on day one, with zero differentiation — the moat is the
framework packs and evidence generator, not import scanning.
