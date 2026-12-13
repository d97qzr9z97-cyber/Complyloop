import { fileURLToPath } from "node:url";

/** Absolute path to the CBUAE Big Data Analytics and AI pack (Guidelines for
 * Financial Institutions Adopting Enabling Technologies, issued 15 Nov 2021;
 * Section 3, paragraphs 3.92-3.114).
 *
 * Resolves through the package boundary so the CLI never relies on the
 * workspace-relative layout, which breaks once `src/` is compiled to `dist/`
 * or the package is installed from npm. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/cbuae-ai.json", import.meta.url),
);
