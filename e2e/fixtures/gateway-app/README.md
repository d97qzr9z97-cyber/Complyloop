# Fixture: gateway-app

Reproduces the blind spot found scanning a real product (PLAN §0): a codebase
that calls models entirely over HTTP through a gateway, importing **no vendor
SDK**. The scan engine detects SDK imports and package dependencies, so this
shape produced "0 AI detections, 0 findings" — a false clean bill of health,
which is worse than a false positive.

**Rule (as in acme-fintech):** violations are named only here, never in the
fixture sources — detector heuristics read text near the call site.

Seeded shape:

| File | What it represents | Expected |
|---|---|---|
| `server/gateway.js` | base URL constant + a `fetch` to a chat-completions route | AI file **and** a call site |
| `src/proxy.js` | frontend calling the app's OWN backend, not a model API | **not** an AI file — a proxy hop is not a model call |
| `server/config.js` | base URL constant only, no HTTP call | AI file, but **no** call site (never anchor a window on a config constant) |

Because there is no SDK import, every finding here comes from the
engine-independent `discoverHttpAiUsage()` path.
