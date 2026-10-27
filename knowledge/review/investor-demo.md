# Investor Demo Runbook

## Positioning

ComplyLoop is a local-first AI governance evidence engine. The demo proves the
workflow and the evidence model; it does not claim regulatory certification.

## Five-Minute Flow

1. Start with the synthetic `e2e/fixtures/acme-fintech` repository.
2. Run the dry path:

   ```bash
   pnpm complyloop
   ```

3. Show the findings summary and explain that source stays local and context
   lines are optional.
4. Show the readiness report and point out:
   - evidenced score;
   - self-declared score;
   - gate cap;
   - open versus unassessed controls;
   - methodology DRAFT watermark.
5. Analyze the fixture documents:

   ```bash
   pnpm complyloop docs e2e/fixtures/acme-fintech/docs/impact-assessment.final.md \
     e2e/fixtures/acme-fintech/docs/ai-governance-policy.md
   ```

6. Re-run score/report and show that quoted document evidence changes the
   control-level assessment while the draft watermark remains.
7. Explain the red-to-green E2E proof: code fixes and accepted documents are
   both required; declarations alone cannot produce a satisfied result.
8. Close with the provisional review packet and the independent-review handoff.

## Optional Local-Model Segment

Only run this on a machine where the pinned model has already been installed and
verified:

```bash
pnpm --filter @complyloop/cli test:live
pnpm complyloop assist e2e/fixtures/acme-fintech --local-model qwen3-4b-instruct-q4_k_m
```

If the live smoke test is not run, say so. Do not substitute the scripted test
path for live-model evidence.

## Investor Caveat

“This is a working, local-first assessment engine with source-grounded draft
frameworks. A qualified compliance reviewer will validate the control mapping,
weights, gates, rubrics, and jurisdictional scope before any customer-facing
reliance.”
