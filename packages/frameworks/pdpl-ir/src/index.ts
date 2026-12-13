import { fileURLToPath } from "node:url";

/** Absolute path to the PDPL Implementing Regulations pack (SDAIA, in force
 * 14 Sep 2023).
 *
 * Resolves through the package boundary so the CLI never relies on the
 * workspace-relative layout, which breaks once `src/` is compiled to `dist/`
 * or the package is installed from npm. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/pdpl-ir.json", import.meta.url),
);
