import { fileURLToPath } from "node:url";

export * from "./schema.js";
export * from "./resolve.js";
export * from "./render.js";
export * from "./interactive.js";
export * from "./artifacts.js";

/** Absolute path to the PDPL-KSA activity-gated intake definition.
 *
 * Kept here (rather than in the framework pack) because it is the
 * questionnaire machinery, not the controls. Resolves through the package
 * boundary so the CLI never depends on workspace-relative paths. */
export const PDPL_KSA_INTAKE_DEF_PATH = fileURLToPath(
  new URL("../definitions/pdpl-ksa-intake.json", import.meta.url),
);
