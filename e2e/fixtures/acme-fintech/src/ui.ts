// Seeded-violation file — see fixture README for the violation list.
// Violations are NOT named here: detector heuristics read nearby text and a
// comment naming the violation would suppress the very finding we seed.
export function renderDecisionMessage(approved: boolean): string {
  return approved
    ? "Congratulations, your application was approved."
    : "Unfortunately, your application was declined.";
}
