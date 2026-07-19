import { IntakeDefinition } from "../src/index.js";

/** A synthetic definition covering all three question types.
 *
 * Resolver behaviour is tested against THIS, not against the shipped SDAIA
 * definition: that file is generated from Annexure C and its ids, types and
 * wording change whenever the source is re-extracted. Binding unit tests to it
 * made a pack regeneration look like a resolver regression. The real definition
 * is still validated (schema + cross-check) in definition.test.ts. */
export const testDefinition = IntakeDefinition.parse({
  intake: "test-intake",
  version: "2025.1",
  framework: "sdaia-ethics",
  title_en: "Resolver test definition",
  sections: [
    {
      id: "S-TEST",
      title_en: "All question types",
      questions: [
        {
          id: "Q-SEL-01",
          type: "select",
          text_en: "Is an AI system inventory maintained with risk classifications?",
          control_refs: ["SDAIA-PD-03"],
          options: [
            { value: "maintained", label_en: "Yes — maintained and current", state: "satisfied" },
            { value: "partial", label_en: "Exists but incomplete", state: "partial" },
            { value: "none", label_en: "No", state: "open" },
          ],
        },
        {
          id: "Q-BOOL-01",
          type: "boolean",
          text_en: "Is a named individual accountable for each AI system?",
          control_refs: ["SDAIA-PD-03"],
          true_state: "partial",
          false_state: "open",
        },
        {
          id: "Q-TXT-01",
          type: "text",
          text_en: "Describe how sensitive attributes are excluded from model inputs.",
          control_refs: ["SDAIA-PD-11"],
        },
      ],
    },
  ],
});
