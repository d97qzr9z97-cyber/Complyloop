import { fileURLToPath } from "node:url";

/** Absolute path to the SDAIA Generative AI Guidelines pack (Appendix 2,
 * SDAIA-P116E v1, May 2025).
 *
 * Resolves through the package boundary so the CLI never relies on the
 * workspace-relative layout, which breaks once `src/` is compiled to `dist/`
 * or the package is installed from npm. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/sdaia-genai.json", import.meta.url),
);
