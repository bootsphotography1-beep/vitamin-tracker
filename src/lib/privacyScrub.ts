/**
 * Mike — on-device scrubbing for anything diagnostic that leaves the phone
 * (crash reports to Supabase, `$exception` events to PostHog, the native log).
 *
 * The rule is "strip, don't trust": every string is assumed to possibly hold
 * user content. Removed before anything is sent:
 *  - auth material: JWTs, bearer/refresh/access tokens, OAuth codes, API keys
 *    (RevenueCat `appl_`/`test_`, PostHog `phc_`, Supabase `sb_…`), passwords
 *  - personal details: emails, phone numbers, long digit runs (barcodes, ids),
 *    UUIDs (account and row ids)
 *  - URL query strings and fragments (Supabase puts tokens in the hash)
 *  - health, nutrition and GLP-1 content: medication names, numbers with
 *    units (kcal, g, mg, mmol/L, kg, lb…), `calories=…`-style key/value pairs,
 *    and quoted free text (food names, typed notes, search terms)
 *
 * Code identifiers (`reading 'map'`), error class names and bundle file names
 * are kept so a crash is still debuggable.
 */

export const REDACTED = "[redacted]";

const MAX_MESSAGE = 500;
const MAX_STACK_LINES = 30;
const MAX_STACK_LINE = 300;

/** GLP-1 and related diabetes / weight-loss medication names (brand and generic). */
const MEDICATION_RE =
  /\b(?:glp-?1|semaglutide|ozempic|wegovy|rybelsus|tirzepatide|mounjaro|zepbound|liraglutide|saxenda|victoza|dulaglutide|trulicity|exenatide|byetta|bydureon|retatrutide|orforglipron|cagrisema|insulin|metformin|phentermine|qsymia|contrave)\b/gi;

/** A number followed by a nutrition, body or lab unit. The leading character is captured (no
 *  lookbehind: iOS 15 WebKit can't parse it) so bundle names like `index-4g.js` stay intact. */
const MEASURE_RE =
  /(^|[\s(=:,;[{"'])\d+(?:[.,]\d+)?\s?(?:kcal|kj|cal(?:ories)?|g|grams?|mg|mcg|µg|ug|iu|kg|kgs|lbs?|pounds?|oz|ounces?|ml|l|mmol\/l|mg\/dl|bpm|units?|servings?|cups?|tbsp|tsp|%)(?![A-Za-z0-9])/gi;

/** `key=value` / `key: value` pairs whose value is health, nutrition, diary or personal content. */
const SENSITIVE_KEYS =
  "calories|kcal|energy|protein|carbs?|carbohydrates?|fat|fiber|fibre|sugars?|sodium|salt|cholesterol|potassium|iron|calcium|vitamin[a-z0-9_]*|nutrients?|macros?|weight|height|bmi|age|sex|gender|glucose|a1c|blood[_ ]?sugar|ketones|dose|dosage|medication|meds?|injection|food(?:[_ ]?name)?|meal(?:[_ ]?name)?|recipe|ingredient|barcode|upc|ean|note|notes|text|query|search|q|name|first[_ ]?name|last[_ ]?name|email|phone|address|user(?:name)?";
const SENSITIVE_PAIR_RE = new RegExp(
  `\\b(${SENSITIVE_KEYS})\\s*([=:])\\s*("[^"]*"|'[^']*'|[^\\s,;&)}\\]]+)`,
  "gi",
);
/** `weight 82.5`, `glucose 140`: a sensitive word followed directly by a number. */
const SENSITIVE_NUMBER_RE = new RegExp(`\\b(${SENSITIVE_KEYS})(\\s+)\\d+(?:[.,]\\d+)?`, "gi");

/** `token=…`, `Authorization: Bearer …`, `password: …` and friends. */
const SECRET_PAIR_RE =
  /\b(access[_-]?token|refresh[_-]?token|id[_-]?token|provider[_-]?token|token|apikey|api[_-]?key|secret|password|passwd|pwd|authorization|auth|session|cookie|nonce|code_verifier|auth[_-]?code|authorization[_-]?code|oauth[_-]?code)\s*([=:])\s*(?:bearer\s+)?("[^"]*"|'[^']*'|[^\s,;&)}\]]+)/gi;

const BEARER_RE = /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;
const API_KEY_RE = /\b(?:appl|test|goog|amzn|strp|rcb|sk|pk|rk|phc|phx|sb_publishable|sb_secret|sbp|AIza)[_-][A-Za-z0-9_-]{8,}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
/** Six or more digits (barcodes, phone numbers, ids) unless they follow a colon (`:1:123456` stack columns). */
const LONG_DIGITS_RE = /(^|[^:\d])\d{6,}/g;
const URL_RE = /\b(?:https?|capacitor|ionic|mike|file|wss?):\/\/[^\s"'<>()]+/gi;
/** Quoted text. Identifier-like contents (`'map'`, `"foodId"`) stay; anything else is user content. */
const QUOTED_RE = /"([^"\n]{1,300})"|'([^'\n]{1,300})'|“([^”\n]{1,300})”|‘([^’\n]{1,300})’|`([^`\n]{1,300})`/g;
const IDENTIFIER_RE = /^[A-Za-z_$][\w$.-]{0,48}$/;

/** Strip a URL's query string and fragment and mask id-like path segments. */
export function scrubUrl(raw: string): string {
  // Keep a trailing `:line:col` (stack frames) intact while the rest is cleaned.
  const position = /(?::\d+){1,2}\)?$/.exec(raw)?.[0] ?? "";
  const body = position ? raw.slice(0, raw.length - position.length) : raw;
  const cutAt = body.search(/[?#]/);
  const base = (cutAt >= 0 ? body.slice(0, cutAt) : body)
    .replace(UUID_RE, ":id")
    .replace(EMAIL_RE, "[email]")
    .replace(LONG_DIGITS_RE, "$1:n");
  return base + position;
}

/** Scrub one free-text string (an error message, a reason, a context value). Never throws. */
export function scrubText(input: unknown, maxLength: number = MAX_MESSAGE): string {
  if (input === null || input === undefined) return "";
  let text: string;
  try {
    text = typeof input === "string" ? input : String(input);
  } catch {
    return "";
  }
  if (!text) return "";
  // Work on a bounded slice so a pathological message can't stall the reporter.
  let out = text.length > 4 * maxLength ? text.slice(0, 4 * maxLength) : text;
  out = out
    .replace(URL_RE, (url) => scrubUrl(url))
    .replace(JWT_RE, "[jwt]")
    .replace(BEARER_RE, "Bearer [redacted]")
    .replace(SECRET_PAIR_RE, (_m, key: string, sep: string) => `${key}${sep}${REDACTED}`)
    .replace(API_KEY_RE, "[key]")
    .replace(EMAIL_RE, "[email]")
    .replace(UUID_RE, "[id]")
    .replace(SENSITIVE_PAIR_RE, (_m, key: string, sep: string) => `${key}${sep}${REDACTED}`)
    .replace(SENSITIVE_NUMBER_RE, (_m, key: string, gap: string) => `${key}${gap}[value]`)
    .replace(MEDICATION_RE, "[medication]")
    .replace(MEASURE_RE, (_m, lead: string) => `${lead}[value]`)
    .replace(PHONE_RE, "[phone]")
    .replace(LONG_DIGITS_RE, (_m, lead: string) => `${lead}[number]`)
    .replace(QUOTED_RE, (match, ...groups: unknown[]) => {
      const inner = groups.slice(0, 5).find((g) => typeof g === "string") as string | undefined;
      if (inner === undefined) return match;
      if (IDENTIFIER_RE.test(inner) || inner.startsWith("[")) return match;
      const quote = match[0];
      const close = match[match.length - 1];
      return `${quote}[text]${close}`;
    });
  out = out.replace(/\s+/g, " ").trim();
  return out.length > maxLength ? `${out.slice(0, maxLength - 1)}…` : out;
}

/** Scrub an error class name: identifiers only (`TypeError`, `ChunkLoadError`). */
export function scrubErrorName(input: unknown): string {
  const raw = typeof input === "string" ? input.trim() : "";
  if (/^[A-Za-z_$][\w$.]{0,79}$/.test(raw)) return raw;
  const scrubbed = scrubText(raw, 80);
  return scrubbed || "Error";
}

/** Scrub a stack trace line by line, keeping file names and line numbers. */
export function scrubStack(input: unknown, maxLines: number = MAX_STACK_LINES): string {
  if (typeof input !== "string" || !input) return "";
  return input
    .split(/\r?\n/)
    .slice(0, maxLines)
    .map((line) => scrubText(line, MAX_STACK_LINE))
    .filter((line) => line.length > 0)
    .join("\n");
}

/** Keys a crash report's `context` may carry. Everything else is dropped. */
export const CRASH_CONTEXT_ALLOWLIST: readonly string[] = [
  "source",
  "handled",
  "mechanism",
  "boundary",
  "component",
  "feature",
  "phase",
  "status",
  "online",
  "visibility",
  "native",
  "native_name",
  "native_at",
  "occurrences",
  "chunk",
  "retry",
];

/** Allowlisted, primitive-only, scrubbed context for a crash report. */
export function scrubContext(context: unknown): Record<string, string | number | boolean> {
  if (!context || typeof context !== "object" || Array.isArray(context)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const key of CRASH_CONTEXT_ALLOWLIST) {
    const value = (context as Record<string, unknown>)[key];
    if (typeof value === "boolean") out[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = Math.round(value * 1000) / 1000;
    else if (typeof value === "string" && value) out[key] = scrubText(value, 120);
  }
  return out;
}

/** Deeply scrub every string inside a JSON-like value (PostHog `$exception_list`), dropping
 *  source-context fields that could echo app code mixed with user data. */
export function scrubDeep(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (typeof value === "string") return scrubText(value, MAX_MESSAGE);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => scrubDeep(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (DROPPED_FRAME_KEYS.has(key)) continue;
      const scrubbed = scrubDeep(inner, depth + 1);
      if (scrubbed !== undefined) out[key] = scrubbed;
    }
    return out;
  }
  return undefined;
}

const DROPPED_FRAME_KEYS = new Set(["context_line", "pre_context", "post_context", "vars", "source", "module_source"]);

/**
 * A stable, non-reversible grouping key for an error: FNV-1a over the error name and its
 * scrubbed message with numbers and placeholders normalised, so "index 3" and "index 7" group
 * together. Used for Supabase `fingerprint`, PostHog `$exception_fingerprint` and dedupe.
 */
export function fingerprintError(name: string, message: string): string {
  const normalized = `${name}:${message}`
    .toLowerCase()
    .replace(/\[[a-z]+\]/g, "*")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .slice(0, 240);
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fp_${hash.toString(16).padStart(8, "0")}`;
}
