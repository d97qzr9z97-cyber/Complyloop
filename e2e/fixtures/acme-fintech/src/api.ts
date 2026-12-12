/** A neutral application surface for the endpoint inventory.
 *
 * No model call and no personal data live here, so it must not change the
 * seeded detector findings; it exists only to prove the scan can list the
 * routes a product exposes. */
export function registerStatusRoute(app: {
  get: (path: string, handler: (req: unknown, res: { json: (body: { ok: boolean }) => void }) => void) => void;
}): void {
  app.get("/api/status", (_req, res) => res.json({ ok: true }));
}
