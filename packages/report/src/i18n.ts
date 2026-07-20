/** §5 1.6 — i18n entry. Strings live in `i18n/en.json` / `i18n/ar.json`; the
 * renderer never hardcodes user-visible text. `ar.json` remains a partial stub
 * for this phase — unknown Arabic keys fall back to English (via `t()`),
 * so the layout still renders RTL. The layout must not assume LTR.
 *
 * Determinism (§8.6): loading is pure file I/O; no clock, no random. */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export type Locale = "en" | "ar";

/**(Json object — strings only plus nested objects) */
export type Strings = {
  direction: "ltr" | "rtl";
  lang: Locale;
  [key: string]: string | Strings;
};

const enUrl = new URL("../i18n/en.json", import.meta.url);
const arUrl = new URL("../i18n/ar.json", import.meta.url);

let enCache: Strings | null = null;
let arCache: Strings | null = null;

async function load(url: URL): Promise<Strings> {
  const raw = JSON.parse(await readFile(url, "utf-8"));
  return raw as Strings;
}

export async function loadStrings(locale: Locale): Promise<Strings> {
  if (locale === "en") {
    enCache ??= await load(enUrl);
    return enCache;
  }
  arCache ??= await load(arUrl);
  // Arabic may be a partial stub — readers should still consult en for missing
  // keys; we hand the Arabic object back and let `t()` fall back per-key.
  return arCache;
}

/** Look up a dotted path (e.g. "lifecycle.plan_design"). Returns the English
 *  value if the Arabic object omits the key. */
export function t(
  en: Strings,
  ar: Strings | undefined,
  locale: Locale,
  path: string,
  vars?: Record<string, string | number>,
): string {
  const fromObj = (o: Strings): string | undefined => {
    const parts = path.split(".");
    let node: Strings | string = o;
    for (const p of parts) {
      if (typeof node === "string" || node === null || typeof node !== "object") return undefined;
      const next = (node as Record<string, unknown>)[p];
      if (next === undefined) return undefined;
      node = next as Strings | string;
    }
    return typeof node === "string" ? node : undefined;
  };
  let val = locale === "ar" && ar ? fromObj(ar) : undefined;
  if (val === undefined) val = fromObj(en);
  if (val === undefined) return path; // missing in both — surface the path, not empty
  if (vars) {
    for (const [k, v] of Object.entries(vars))
      val = val!.replaceAll(`{${k}}`, String(v));
  }
  return val!;
}

export function directionOf(strings: Strings): "ltr" | "rtl" {
  return strings.direction;
}