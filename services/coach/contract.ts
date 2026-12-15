/** Stateless Coach proxy contract (server-side, fail closed).
 *
 * This is the independently validated half of the Coach guidance contract.
 * It trusts nothing from the client: every request is re-validated here
 * against the same strict allowlist (numeric calories, macros, micros, and
 * body weight, plus a fixed generic intent), then gated on an injected
 * entitlement check and rate limiter, and only then handed to an injected
 * Haiku call. Model output is re-validated before it can be returned.
 *
 * There is no API key, network call, storage, or logging in this module.
 * The deployment that mounts it supplies the server-only Haiku adapter, an
 * entitlement check bound to its own authenticated session, and a rate
 * limiter bound per entitlement. Payloads and replies are never stored or
 * logged here; results carry only a status, a code, and a generic message.
 *
 * Freeform chat text and Quick Log lines have no valid representation in
 * this contract: any payload carrying them fails validation and is rejected
 * before the model call. That is deliberate. Widening the allowlist needs a
 * new product decision, not a silent schema change here.
 */

/** Fixed generic intents, mirrored independently from the client. Keep in
 * sync with `COACH_HAIKU_INTENTS` in `src/lib/coach/haiku.ts`; the test
 * suite asserts parity. */
export const COACH_PROXY_INTENTS = [
  "general-nutrition",
  "protein-focus",
  "meal-balance",
  "micros-focus",
] as const;
export type CoachProxyIntent = (typeof COACH_PROXY_INTENTS)[number];

/** Fixed micro keys, mirrored independently from the client. */
export const COACH_PROXY_MICRO_KEYS = [
  "fiberG",
  "vitaminCmg",
  "ironMg",
  "calciumMg",
  "potassiumMg",
  "magnesiumMg",
  "zincMg",
  "vitaminDmcg",
  "folateMcg",
  "vitaminB12mcg",
] as const;
export type CoachProxyMicroKey = (typeof COACH_PROXY_MICRO_KEYS)[number];

/** Coach copy bans, mirrored independently from `BANNED_COACH_WORDS` in
 * `src/lib/coach/copy.ts` (spec §5.7). The test suite asserts parity. */
export const COACH_PROXY_BANNED_WORDS = [
  "tone",
  "toning",
  "toned",
  "deficient",
  "deficiency",
  "guarantee",
  "guaranteed",
  "cure",
  "dose",
  "dosing",
  "injection",
  "lacking",
  "supplement",
  "supplements",
] as const;

/** The only personal data the proxy accepts: numeric calories, macros,
 * micros, and body weight. Bounds are sanity caps for validation. */
export interface CoachProxyNutrition {
  caloriesKcal?: number;
  caloriesTargetKcal?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  proteinTargetG?: number;
  carbsTargetG?: number;
  fatTargetG?: number;
  bodyWeightKg?: number;
  micros?: Partial<Record<CoachProxyMicroKey, number>>;
}

export interface CoachProxyRequest {
  version: 1;
  intent: CoachProxyIntent;
  nutrition: CoachProxyNutrition;
}

/** A model reply that passed server-side validation. */
export interface CoachProxyReply {
  version: 1;
  intent: CoachProxyIntent;
  message: string;
}

/** The injectable model call. A deployment adapter maps a validated request
 * to the server-side Haiku call and returns the parsed reply as unknown
 * data for validation. The adapter receives only the validated allowlisted
 * request — never the raw inbound payload. */
export type HaikuCallFn = (request: CoachProxyRequest) => Promise<unknown>;

/** Per-entitlement rate limiter, bound by the deployment. Counts only; it
 * never sees payload content. */
export interface CoachProxyRateLimiter {
  tryAcquire(): boolean;
}

export interface CoachProxyDeps {
  haikuCall: HaikuCallFn;
  /** Bound by the deployment to its authenticated session. The payload
   * carries no identity, and this contract never asks for one. Must fail
   * closed (return false or throw) when entitlement cannot be confirmed. */
  checkEntitlement: () => boolean | Promise<boolean>;
  rateLimiter: CoachProxyRateLimiter;
}

export type CoachProxyErrorCode =
  | "invalid-payload"
  | "entitlement-required"
  | "rate-limited"
  | "invalid-model-response"
  | "model-failure"
  | "proxy-misconfigured";

export type CoachProxyResult =
  | { ok: true; status: 200; reply: CoachProxyReply }
  | {
      ok: false;
      status: 400 | 403 | 429 | 500 | 502;
      code: CoachProxyErrorCode;
      message: string;
    };

export type CoachProxyRequestValidation =
  | { ok: true; request: CoachProxyRequest }
  | { ok: false; code: "invalid-payload" };

const DIRECT_NUMERIC_KEYS = [
  "caloriesKcal",
  "caloriesTargetKcal",
  "proteinG",
  "carbsG",
  "fatG",
  "proteinTargetG",
  "carbsTargetG",
  "fatTargetG",
  "bodyWeightKg",
] as const;

const TOP_LEVEL_KEYS = new Set(["version", "intent", "nutrition"]);
const REPLY_KEYS = new Set(["version", "intent", "message"]);
const NUTRITION_KEYS = new Set<string>([...DIRECT_NUMERIC_KEYS, "micros"]);
const MICRO_KEYS = new Set<string>(COACH_PROXY_MICRO_KEYS);
const INTENT_VALUES = new Set<string>(COACH_PROXY_INTENTS);

const MICRO_BOUNDS: Record<
  CoachProxyMicroKey,
  { min: number; max: number }
> = {
  fiberG: { min: 0, max: 200 },
  vitaminCmg: { min: 0, max: 10000 },
  ironMg: { min: 0, max: 500 },
  calciumMg: { min: 0, max: 10000 },
  potassiumMg: { min: 0, max: 20000 },
  magnesiumMg: { min: 0, max: 5000 },
  zincMg: { min: 0, max: 500 },
  vitaminDmcg: { min: 0, max: 10000 },
  folateMcg: { min: 0, max: 10000 },
  vitaminB12mcg: { min: 0, max: 10000 },
};

const BANNED_WORD_PATTERN = new RegExp(
  `\\b(?:${COACH_PROXY_BANNED_WORDS.join("|")})\\b`,
  "i",
);
const ALL_CAPS_WORD_PATTERN = /\b[A-Z]{3,}\b/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const URL_PATTERN = /:\/\//i;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function hasOnlyKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  return Object.keys(record).every((key) => allowed.has(key));
}

function boundedNumberOrNull(
  value: unknown,
  min: number,
  max: number,
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    return null;
  }
  return value;
}

function validateNutrition(input: unknown): CoachProxyNutrition | null {
  if (!isRecord(input) || !hasOnlyKeys(input, NUTRITION_KEYS)) {
    return null;
  }

  const out: CoachProxyNutrition = {};
  let fieldCount = 0;

  const directFields: Array<{
    key: (typeof DIRECT_NUMERIC_KEYS)[number];
    min: number;
    max: number;
  }> = [
    { key: "caloriesKcal", min: 0, max: 10000 },
    { key: "caloriesTargetKcal", min: 0, max: 10000 },
    { key: "proteinG", min: 0, max: 2000 },
    { key: "carbsG", min: 0, max: 2000 },
    { key: "fatG", min: 0, max: 2000 },
    { key: "proteinTargetG", min: 0, max: 2000 },
    { key: "carbsTargetG", min: 0, max: 2000 },
    { key: "fatTargetG", min: 0, max: 2000 },
    { key: "bodyWeightKg", min: 10, max: 500 },
  ];

  for (const field of directFields) {
    if (hasOwn(input, field.key)) {
      const value = boundedNumberOrNull(input[field.key], field.min, field.max);
      if (value === null) {
        return null;
      }
      out[field.key] = value;
      fieldCount += 1;
    }
  }

  if (hasOwn(input, "micros")) {
    const microsInput = input.micros;
    if (!isRecord(microsInput) || !hasOnlyKeys(microsInput, MICRO_KEYS)) {
      return null;
    }
    const micros: Partial<Record<CoachProxyMicroKey, number>> = {};
    let microCount = 0;
    for (const key of COACH_PROXY_MICRO_KEYS) {
      if (hasOwn(microsInput, key)) {
        const bounds = MICRO_BOUNDS[key];
        const value = boundedNumberOrNull(microsInput[key], bounds.min, bounds.max);
        if (value === null) {
          return null;
        }
        micros[key] = value;
        microCount += 1;
      }
    }
    if (microCount === 0) {
      return null;
    }
    out.micros = micros;
    fieldCount += microCount;
  }

  if (fieldCount === 0) {
    return null;
  }
  return out;
}

/** Independently validates an untrusted inbound payload against the
 * allowlist. Unknown fields at any level, non-numeric values, text anywhere
 * other than the intent enum, out-of-range numbers, and empty nutrition
 * snapshots all reject. On success returns a fresh request built only from
 * allowlisted fields. Never echoes input values. */
export function validateCoachProxyRequest(
  input: unknown,
): CoachProxyRequestValidation {
  if (!isRecord(input) || !hasOnlyKeys(input, TOP_LEVEL_KEYS)) {
    return { ok: false, code: "invalid-payload" };
  }
  if (input.version !== 1) {
    return { ok: false, code: "invalid-payload" };
  }
  if (typeof input.intent !== "string" || !INTENT_VALUES.has(input.intent)) {
    return { ok: false, code: "invalid-payload" };
  }
  const nutrition = validateNutrition(input.nutrition);
  if (nutrition === null) {
    return { ok: false, code: "invalid-payload" };
  }
  return {
    ok: true,
    request: {
      version: 1,
      intent: input.intent as CoachProxyIntent,
      nutrition,
    },
  };
}

/** Validates untrusted model output before it can leave the proxy: exact
 * shape, expected intent, bounded plain message, and the Coach copy bans.
 * Returns null on any failure; the caller must not forward the raw output. */
export function validateCoachProxyReply(
  input: unknown,
  expectedIntent: CoachProxyIntent,
): CoachProxyReply | null {
  if (!isRecord(input) || !hasOnlyKeys(input, REPLY_KEYS)) {
    return null;
  }
  if (input.version !== 1 || input.intent !== expectedIntent) {
    return null;
  }
  if (typeof input.message !== "string") {
    return null;
  }
  const message = input.message.trim();
  if (
    message.length === 0 ||
    message.length > 600 ||
    CONTROL_CHAR_PATTERN.test(message) ||
    URL_PATTERN.test(message) ||
    ALL_CAPS_WORD_PATTERN.test(message) ||
    BANNED_WORD_PATTERN.test(message)
  ) {
    return null;
  }
  return { version: 1, intent: expectedIntent, message };
}

export interface FixedWindowRateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

/** In-process fixed-window limiter for a single entitlement binding. Counts
 * only, stores no payloads. A multi-instance deployment should swap this
 * for a shared limiter behind the same `tryAcquire` shape. Throws on
 * invalid configuration so a misconfigured proxy fails loud at startup
 * rather than silently open. */
export function createFixedWindowRateLimiter(
  options: FixedWindowRateLimiterOptions,
): CoachProxyRateLimiter {
  const { limit, windowMs } = options;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("Rate limiter limit must be a positive integer.");
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError("Rate limiter windowMs must be positive.");
  }
  const now = options.now ?? Date.now;
  if (typeof now !== "function") {
    throw new RangeError("Rate limiter now must be a function.");
  }

  let windowStart: number | undefined;
  let count = 0;

  return {
    tryAcquire(): boolean {
      const t = now();
      if (typeof t !== "number" || !Number.isFinite(t)) {
        return false;
      }
      if (windowStart === undefined || t - windowStart >= windowMs) {
        windowStart = t;
        count = 0;
      } else if (t < windowStart) {
        // Clock moved backwards: fail closed for this window.
        return false;
      }
      if (count >= limit) {
        return false;
      }
      count += 1;
      return true;
    },
  };
}

function failure(
  status: 400 | 403 | 429 | 500 | 502,
  code: CoachProxyErrorCode,
  message: string,
): CoachProxyResult {
  return { ok: false, status, code, message };
}

/** Handles one stateless proxy request, in fail-closed order:
 * configuration, entitlement, rate limit, payload validation, model call,
 * model-output validation. The model call receives only the validated
 * allowlisted request. Nothing here stores or logs payloads or replies. */
export async function handleCoachProxyRequest(
  input: unknown,
  deps: CoachProxyDeps,
): Promise<CoachProxyResult> {
  if (
    !isObjectLike(deps) ||
    typeof deps.haikuCall !== "function" ||
    typeof deps.checkEntitlement !== "function" ||
    !isObjectLike(deps.rateLimiter) ||
    typeof deps.rateLimiter.tryAcquire !== "function"
  ) {
    return failure(
      500,
      "proxy-misconfigured",
      "Coach guidance is not available right now.",
    );
  }

  let entitled: boolean;
  try {
    entitled = await deps.checkEntitlement();
  } catch {
    entitled = false;
  }
  if (entitled !== true) {
    return failure(
      403,
      "entitlement-required",
      "Coach guidance needs an active Premium entitlement.",
    );
  }

  let acquired: boolean;
  try {
    acquired = deps.rateLimiter.tryAcquire();
  } catch {
    acquired = false;
  }
  if (acquired !== true) {
    return failure(
      429,
      "rate-limited",
      "Coach guidance is paused for a moment. Please try again later.",
    );
  }

  const validation = validateCoachProxyRequest(input);
  if (!validation.ok) {
    return failure(
      400,
      "invalid-payload",
      "Coach guidance was not sent because the request is outside the allowed fields.",
    );
  }

  const expectedIntent = validation.request.intent;
  let modelOutput: unknown;
  try {
    modelOutput = await deps.haikuCall(validation.request);
  } catch {
    return failure(
      502,
      "model-failure",
      "Coach guidance could not be completed. Please try again later.",
    );
  }

  const reply = validateCoachProxyReply(modelOutput, expectedIntent);
  if (reply === null) {
    return failure(
      502,
      "invalid-model-response",
      "Coach guidance returned an unreadable reply. Nothing was shown.",
    );
  }

  return { ok: true, status: 200, reply };
}
