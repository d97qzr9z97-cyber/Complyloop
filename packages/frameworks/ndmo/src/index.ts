import { fileURLToPath } from "node:url";

/** Absolute path to the NDMO Data Management and Personal Data Protection
 * Standards pack (v1.5, January 2021; Data Classification and Personal Data
 * Protection domains).
 *
 * Resolves through the package boundary so the CLI never relies on the
 * workspace-relative layout, which breaks once `src/` is compiled to `dist/`
 * or the package is installed from npm. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/ndmo.json", import.meta.url),
);
