import type { ScannedFile } from "./types.js";
import { clipContext } from "./lib.js";

/** Does this codebase process personal data? — the question that decides whether
 * PDPL applies at all (PDPL Art. 2 triggers on processing personal data in the
 * Kingdom, or of residents from anywhere).
 *
 * **This pass PROPOSES; it never DECIDES.** It gathers evidence and hands it to
 * a human to confirm. Nothing here may be read as "no personal data" — see the
 * cost asymmetry below.
 *
 * ## Why this one inverts the repo's precision-over-recall rule
 *
 * Every other detector favours precision: a false finding in a client report is
 * worse than a miss (§5 1.2). Here the asymmetry runs the other way, because the
 * two errors have wildly different consequences:
 *
 *   - False POSITIVE  → "PDPL looks like it applies, confirm?" → the client says
 *     no, and answers one extra question. Cost: mild annoyance.
 *   - False NEGATIVE  → the client is told a statute carrying SAR 5M fines and
 *     imprisonment for sensitive-data disclosure does not apply to them.
 *     Cost: the worst output this product can produce.
 *
 * So this pass leans towards finding signals, AND the absence of signals is
 * explicitly NOT evidence of absence — `proposeScope` defaults PDPL to
 * "applies" whether or not anything below matches. The signals exist to make the
 * confirmation informed, and to show the client WHY, not to gate the framework. */

export type PersonalDataCategory =
  | "identifiers"
  | "contact_data"
  | "authentication"
  | "financial_data"
  | "health_data"
  | "special_category"
  | "user_records"
  | "third_party_processor";

export interface PersonalDataSignal {
  category: PersonalDataCategory;
  path: string;
  line: number;
  /** the matched token, clipped — never the whole line's data */
  match: string;
  context: string;
}

interface Rule {
  category: PersonalDataCategory;
  pattern: RegExp;
}

/** Field/identifier names that name a person or a direct identifier. Deliberately
 * matched without `\b` on the left so camelCase inner words hit
 * (`applicantNationalId`), and case-insensitively for snake_case and Arabic. */
const RULES: Rule[] = [
  {
    category: "identifiers",
    pattern:
      /(national[_-]?id|nationalId|iqama|residency[_-]?id|passport[_-]?(no|number)|civil[_-]?id|ssn\b|social[_-]?security|tax[_-]?id|date[_-]?of[_-]?birth|dateOfBirth|birth[_-]?date|\bdob\b|full[_-]?name|first[_-]?name|last[_-]?name|firstName|lastName|surname)/i,
  },
  {
    category: "contact_data",
    pattern:
      /(email[_-]?address|emailAddress|\bemail\b|phone[_-]?number|phoneNumber|mobile[_-]?number|\bmsisdn\b|home[_-]?address|postal[_-]?address|street[_-]?address|zip[_-]?code|post[_-]?code)/i,
  },
  {
    category: "authentication",
    pattern:
      /(next-?auth|passport\.js|@clerk\/|auth0|firebase\/auth|getAuth\(|createUserWithEmailAndPassword|signInWith|supabase.*auth|cognito|bcrypt|argon2|scrypt|password[_-]?hash|session[_-]?token|refresh[_-]?token)/i,
  },
  {
    category: "financial_data",
    pattern:
      /(credit[_-]?card|card[_-]?number|cardNumber|\biban\b|account[_-]?number|payment[_-]?method|billing[_-]?address|\bcvv\b|sort[_-]?code)/i,
  },
  {
    category: "health_data",
    pattern:
      /(health[_-]?(data|record|condition)|medical[_-]?(record|file|history)|patient[_-]?(id|name|record)|diagnosis|prescription|\bicd-?10\b)/i,
  },
  {
    category: "special_category",
    pattern:
      /(ethnic[_-]?origin|religio(n|us)[_-]?(belief|affiliation)?|political[_-]?(belief|affiliation)|biometric|fingerprint|face[_-]?(id|print|recognition)|genetic[_-]?data|criminal[_-]?record|trade[_-]?union)/i,
  },
  {
    category: "user_records",
    pattern:
      /(model\s+User\b|CREATE\s+TABLE\s+`?users`?|collection\(["'`]users["'`]\)|from\s+["'`]?users["'`]?|\/users\/\{|new\s+Schema\s*\(|users?[_-]?profile|customer[_-]?record)/i,
  },
  {
    category: "third_party_processor",
    pattern:
      /(api\.stripe\.com|stripe\.(customers|paymentIntents)|api\.twilio\.com|twilio|sendgrid|mailgun|api\.intercom\.io|segment\.(com|io)|mixpanel|amplitude\.track|hubapi\.com)/i,
  },
];

/** Arabic personal-data terms — GCC codebases carry bilingual field labels and
 * i18n bundles, and an English-only sweep silently misses them. */
const ARABIC_RULES: Rule[] = [
  { category: "identifiers", pattern: /(الهوية|رقم\s*الهوية|الاسم\s*الكامل|تاريخ\s*الميلاد)/ },
  { category: "contact_data", pattern: /(البريد\s*الإلكتروني|رقم\s*الجوال|العنوان)/ },
  { category: "health_data", pattern: /(السجل\s*الطبي|البيانات\s*الصحية)/ },
];

/** Paths whose matches are noise: vendored deps, lockfiles, build output. */
const IGNORED_PATH = /(^|\/)(node_modules|dist|build|\.next|out|coverage|vendor|\.venv|__pycache__)\//;

export interface PersonalDataDiscovery {
  signals: PersonalDataSignal[];
  /** distinct categories seen, sorted — the summary a human confirms against */
  categories: PersonalDataCategory[];
}

/** Per (file, category) at most one signal, so a `users` table referenced 200
 * times does not drown the evidence list. */
const MAX_SIGNALS = 40;

export function discoverPersonalData(files: ScannedFile[]): PersonalDataDiscovery {
  const seen = new Set<string>();
  const signals: PersonalDataSignal[] = [];
  const allRules = [...RULES, ...ARABIC_RULES];

  for (const file of files) {
    if (IGNORED_PATH.test(file.path)) continue;
    const lines = file.content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i]!;
      for (const rule of allRules) {
        const key = `${file.path}::${rule.category}`;
        if (seen.has(key)) continue;
        const m = text.match(rule.pattern);
        if (!m) continue;
        seen.add(key);
        signals.push({
          category: rule.category,
          path: file.path,
          line: i + 1,
          match: m[0].slice(0, 60),
          context: clipContext(text),
        });
      }
    }
  }

  signals.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const categories = [...new Set(signals.map((s) => s.category))].sort();
  return { signals: signals.slice(0, MAX_SIGNALS), categories };
}
