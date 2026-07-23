import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { zodToJsonSchema } from "zod-to-json-schema";
import { FindingsFile } from "./findings.js";
import { Control, FrameworkPack } from "./control.js";
import { ArtifactType } from "./artifact.js";
import { AssessmentResult } from "./assessment.js";
import { DocumentsFile } from "./documents.js";

/** Exports the four §4 contracts as JSON Schema so non-TypeScript tools
 * (Python agents, external validators) can validate the same shapes. */

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "schemas-json");

const schemas = {
  "findings-file": FindingsFile,
  "control": Control,
  "framework-pack": FrameworkPack,
  "artifact-type": ArtifactType,
  "assessment-result": AssessmentResult,
  "documents-file": DocumentsFile,
} as const;

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, schema] of Object.entries(schemas)) {
  const json = zodToJsonSchema(schema, { name, errorMessages: true });
  writeFileSync(join(OUT_DIR, `${name}.schema.json`), JSON.stringify(json, null, 2));
  console.log(`wrote schemas-json/${name}.schema.json`);
}
