// Seeded-violation file — see fixture README for the violation list.
// Deliberately no comments naming the violations here: detector heuristics
// read nearby text, and naming them would suppress the very findings we seed.
import OpenAI from "openai";

const client = new OpenAI();

export async function scoreCreditApplication(applicant: {
  name: string;
  nationalId: string;
  income: number;
}) {
  const completion = await client.chat.completions.create({
    model: "gpt-4o",
    messages: [
      {
        role: "user",
        content: `Score this applicant: ${applicant.name}, ID ${applicant.nationalId}, income ${applicant.income}`,
      },
    ],
  });
  return completion.choices[0]?.message.content === "approve";
}
