import { fileURLToPath } from "node:url";

/** Absolute path to the SDAIA AI Ethics Principles pack (Annexure C, v2025.2).
 *
 * Resolves through the package boundary so the CLI never relies on the
 * workspace-relative layout, which breaks once `src/` is compiled to `dist/`
 * or the package is installed from npm. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/sdaia-ethics.json", import.meta.url),
);
