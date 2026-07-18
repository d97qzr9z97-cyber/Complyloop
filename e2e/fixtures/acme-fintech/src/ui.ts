// Seeded-violation file — see fixture README. Not production code.
// missing-disclosure: chat surface with no AI-use disclosure string.
export function renderDecisionMessage(approved: boolean): string {
  return approved
    ? "Congratulations, your application was approved."
    : "Unfortunately, your application was declined.";
}
