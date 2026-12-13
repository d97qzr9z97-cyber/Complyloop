import { fileURLToPath } from "node:url";

/** Absolute path to the EU AI Act pack (Regulation (EU) 2024/1689, OJ L,
 * 12.7.2024; 32 article-cited controls).
 *
 * Resolves through the package boundary so the CLI never relies on the
 * workspace-relative layout, which breaks once `src/` is compiled to `dist/`
 * or the package is installed from npm. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/eu-ai-act.json", import.meta.url),
);
