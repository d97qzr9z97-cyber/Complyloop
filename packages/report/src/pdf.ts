/** §5 1.6 — PDF rendering via Playwright print-to-PDF. Isolated behind its
 * own module so the HTML path never imports Playwright — keeping the default
 * test suite light (Playwright pulls ~300MB, §1.6 acceptance).
 *
 * The `playwright` import is **dynamic** inside `renderPdf`: callers that only
 * need HTML do not need Playwright installed. `index.ts` re-exports
 * `renderPdf` as a function reference, which does not trigger the import.
 *
 * Caller responsibilities: write the HTML to disk (or pass a `file://` URL)
 * and pass the desired output path. We use a single isolated context and
 * pass `print: true` so the embedded print stylesheet applies. */

export interface PdfOptions {
  /** Path to HTML on disk, or a `data:`/`file:` URL. */
  htmlPath: string;
  /** Destination PDF path. */
  outPath: string;
}

export async function renderPdf(opts: PdfOptions): Promise<void> {
  // Lazy import: keeps `pnpm install` for an HTML-only consumer off Playwright.
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    // file:// URL so relative asset paths (none today) resolve deterministically.
    const url = opts.htmlPath.startsWith("file:") || opts.htmlPath.startsWith("data:")
      ? opts.htmlPath
      : `file://${opts.htmlPath}`;
    await page.emulateMedia({ media: "print" });
    await page.goto(url, { waitUntil: "load" });
    await page.pdf({
      path: opts.outPath,
      format: "A4",
      printBackground: true,
      margin: { top: "16mm", bottom: "16mm", left: "14mm", right: "14mm" },
    });
    await context.close();
  } finally {
    await browser.close();
  }
}