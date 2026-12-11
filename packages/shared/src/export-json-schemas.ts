import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { FindingsFile } from "./findings.js";
import { Control, FrameworkPack } from "./control.js";
import { ArtifactType } from "./artifact.js";
import { AssessmentResult } from "./assessment.js";
import { MultiAssessment } from "./multi-assessment.js";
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
  "multi-assessment": MultiAssessment,
  "documents-file": DocumentsFile,
} as const;

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, schema] of Object.entries(schemas)) {
  // Zod 4 can emit JSON Schema itself; the separate zod-to-json-schema package
  // never supported Zod 4 and is gone (its pinned Zod 3 carry-over was flagged
  // by `pnpm audit`).
  const json = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" });
  writeFileSync(join(OUT_DIR, `${name}.schema.json`), JSON.stringify(json, null, 2));
  console.log(`wrote schemas-json/${name}.schema.json`);
}
