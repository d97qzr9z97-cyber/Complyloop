// Seeded-violation file — see fixture README. Not production code.
import OpenAI from "openai";

const client = new OpenAI();

export async function scoreCreditApplication(applicant: {
  name: string;
  nationalId: string;
  income: number;
}) {
  const completion = await client.chat.completions.create({
    model: "gpt-4o", // unpinned-model: no version pin
    messages: [
      {
        role: "user",
        // pii-in-prompt: name + national id flow into the prompt
        content: `Score this applicant: ${applicant.name}, ID ${applicant.nationalId}, income ${applicant.income}`,
      },
    ],
  });
  // unlogged-model-call: no audit log around the call
  // no-human-checkpoint: decision returned directly, no review branch
  return completion.choices[0]?.message.content === "approve";
}
