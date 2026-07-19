// Seeded-violation file — see fixture README for the violation list.
const BACKEND_URL = process.env.BACKEND_URL ?? "https://api.example-app.com";

export async function requestGeneration(payload) {
  const res = await fetch(`${BACKEND_URL}/api/generate`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.json();
}
