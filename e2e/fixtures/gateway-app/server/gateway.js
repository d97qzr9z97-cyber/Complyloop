// Seeded-violation file — see fixture README for the violation list.
const BASE = "https://openrouter.ai/api/v1";

export async function generate(applicant) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
    body: JSON.stringify({
      model: "openai/gpt-4o",
      messages: [{ role: "user", content: `Assess ${applicant.nationalId}` }],
    }),
  });
  const data = await res.json();
  return data.choices[0].message.content === "approve";
}
