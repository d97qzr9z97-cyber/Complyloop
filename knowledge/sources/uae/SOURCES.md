# UAE source archive — provenance

Retrieved 2026-12-14 through the UAE Government portal (`u.ae`), which links the
official text from its data-protection page to an asset served by `assets.u.ae`.

| File | Document | Origin URL |
|---|---|---|
| `pdpl-federal-decree-law-45-2021.pdf` | Federal Decree-Law No. (45) of 2021 on the Protection of Personal Data, 17 pages, **Arabic only**, published edition of the Dubai Judicial Institute (series 38, 1444 AH / 2023). Contains the preamble, Articles 1–31, administrative violations and penalties, and the closing provisions. | `https://assets.u.ae/api/public/content/954629a06cc64fd887771ce3273d6154?v=21d88839` (linked from `https://u.ae/en/about-the-uae/digital-uae/data/data-protection-laws`) |

## Why no `pdpl-uae` pack ships yet

The archived text is authoritative but **only in Arabic**, and this PDF does not
extract cleanly: it is a two-book-page-per-sheet layout whose Arabic glyph runs
come out reordered (`pdftotext -layout` interleaves the two columns;
`pdftotext -raw` reverses word order). Producing an English control set from that
extraction would risk misstating the law, which the repository's citation rule
forbids.

What is needed before the pack:

1. an **official English translation** of Decree-Law 45/2021, or
2. a careful manual transcription from the rendered pages by someone who reads
   Arabic, checked line by line, with the article numbers preserved.

Also missing from this archive: the Executive Regulations (not issued at
retrieval time) and the UAE Data Office guidance. Until those exist, the pack
cannot claim to cover the operational detail an assessor would ask for.

## Endpoints that did not work

- `https://uaelegislation.gov.ae/en/legislations/1353` and its `/download` route →
  HTTP 403.
- `https://ai.gov.ae/personal-data-protection-law/` (the UAE AI Office page) →
  Cloudflare 403, including via a reader proxy.
- Wayback Machine snapshot of the AI Office page → HTTP 429 (bot block).

The government asset URL above is the only route that returned the file.
