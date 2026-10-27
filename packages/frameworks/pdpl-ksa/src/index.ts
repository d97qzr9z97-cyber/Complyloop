import { fileURLToPath } from "node:url";

/** Absolute path to the PDPL-KSA framework pack. */
export const PACK_PATH = fileURLToPath(
  new URL("../controls/pdpl-ksa.json", import.meta.url),
);
