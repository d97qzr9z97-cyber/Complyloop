# @complyloop/report

HTML → PDF report renderer for ComplyLoop assessment results (PLAN.md §5 1.6).

## What it does

- `renderHtml({ assessment, pack, locale })` — pure function that turns an
  `AssessmentResult` (§4.4) + `FrameworkPack` (§4.2) into a self-contained
  HTML string. No framework, no CDN, no external fonts, no telemetry
  (§8.4). The report is client-confidential.
- `renderPdf({ htmlPath, outPath })` — Playwright `print-to-PDF` behind its
  own module so the HTML path stays light.
- `questionCode(control)` — parses the SDAIA assessor-facing question code
  (e.g. `PD.3`) out of `control.citation.section`, falling back to the
  internal id (`SDAIA-PD-03`) for packs without the convention.
- `loadStrings(locale)` / `t(...)` — i18n. All user-visible strings live in
  `i18n/en.json` / `i18n/ar.json`. `ar.json` may be a partial stub for this
  phase; missing keys fall back to English per-key. The layout must not
  assume LTR — `<html dir="rtl">` works.

## Hard rules (calling sites must respect)

- **Determinism (§8.6).** Never call `new Date()` in the renderer. All
  timestamps come from `AssessmentResult.assessed_at`.
- **Language discipline (§8.1).** Never emit "compliant". A test asserts the
  rendered HTML does not contain the word. Use "evidence-ready",
  "readiness score", "gap".
- **Watermark.** `renderHtml` shows the "methodology draft" watermark when
  `pack.status !== "reviewed"` (fail safe — not `=== "draft"`).

## Layout

Top-to-bottom:

1. Header — client, pack (`name_en` + `framework@pack_version`), assessed_at,
   methodology (DRAFT / reviewed), inputs (findings file hash, intake answers,
   uploaded documents).
2. Readiness score — headline number + a 3-segment zone bar with a marker
   pinned at the score (red 0–49 "not tender-ready", yellow 50–79
   "conditional", green 80–100 "evidence-ready").
3. Gate banner — when `capped_by_gates` is non-empty, lists the open gate
   controls by SDAIA question code with the "score capped at 49 until these
   close" explanation.
4. Pillar cards — one per `pack.pillars` entry, derived (not hardcoded to
   SDAIA's seven, so a CBUAE/EU pack renders too).
5. Third-party binding callout — "{n} of {pack.total} controls in this pack
   bind third parties. {k} of your open gaps are binding." For a vendor
   bidding on Saudi government work this is the single most valuable screen.
6. Priority actions — top N (10) ranked by gates-first then points/effort,
   with rank, +points, title + remediation text, pillar, SDAIA source
   question code, effort days, remediation type, gate/binding badges.
7. Third-party binding priority — the top N binding-only subset.
8. Gap plan overview by lifecycle stage — per-stage subtotals (open count,
   points available, effort days, binding-open count) across all open gaps.
9. Footer — "Top N of M actions shown · full plan reaches X/100 in ~Y weeks
   · pack status: methodology {draft|reviewed} · client-confidential".

## Tests

- Default suite (`pnpm --filter @complyloop/report test`) covers HTML rendering
  fully: golden content (headline, zone bar, gate banner, pillar cards,
  priority rows, third-party badges, lifecycle overview), language-discipline
  negative tests, determinism, and a snapshot.
- **PDF tests are opt-in.** They download Chromium via Playwright (~300 MB)
  and are skipped by default. Enable with:

  ```sh
  RUN_PDF_TESTS=1 pnpm --filter @complyloop/report test
  ```

  CI runs the default suite only.

## Sample

`sample/sdaia-report.html` is the rendered HTML for a worst-evidence
assessment of the SDAIA pack — committed so the design can be eyeballed
without the PDF pipeline. Regenerate with:

```sh
pnpm --filter @complyloop/report sample
```