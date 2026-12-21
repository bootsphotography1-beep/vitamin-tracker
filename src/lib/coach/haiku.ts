/** Coach Haiku client (disabled by default, fail closed).
 *
 * This module is the on-device half of the stateless Coach proxy contract in
 * `services/coach/contract.ts` (see `docs/coach-mode/PROXY.md`). It sends only
 * the strictly allowlisted numeric nutrition snapshot plus a fixed generic
 * intent to our own proxy endpoint. It never sends raw user text, identifiers,
 * audio, workouts, medication-related data, or any analytics.
 *
 * Freeform Coach chat and Quick Log free-text lines cannot be represented
 * under this allowlist, so those surfaces fail closed here and never reach
 * the network. Preserving the user's draft in the UI is the caller's job;
 * nothing is partially logged from this module.
 */

import { t } from "../../i18n";
import { BANNED_COACH_WORDS } from "./copy";

/** Fixed generic intents. These carry no personal text and encode no goal,
 * workout, medication, or account information. */
export const COACH_HAIKU_INTENTS = [
  "general-nutrition",
  "protein-focus",
  "meal-balance",
  "micros-focus",
] as const;
export type CoachHaikuIntent = (typeof COACH_HAIKU_INTENTS)[number];

/** Fixed micro keys. Any other micro key is rejected, never forwarded. */
export const COACH_HAIKU_MICRO_KEYS = [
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
export type CoachHaikuMicroKey = (typeof COACH_HAIKU_MICRO_KEYS)[number];

/** The only personal data that may leave the device for Coach guidance:
 * numeric calories, macros, micros, and body weight. Bounds are sanity caps
 * for fail-closed validation, not targets or advice. */
export interface CoachNutritionSnapshot {
  caloriesKcal?: number;
  caloriesTargetKcal?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  proteinTargetG?: number;
  carbsTargetG?: number;
  fatTargetG?: number;
  bodyWeightKg?: number;
  micros?: Partial<Record<CoachHaikuMicroKey, number>>;
}

export interface CoachHaikuRequest {
  version: 1;
  intent: CoachHaikuIntent;
  nutrition: CoachNutritionSnapshot;
}

/** A proxy reply after client-side validation. Treat the raw model output as
 * untrusted; only this validated shape is ever handed to the UI. */
export interface ValidatedCoachReply {
  version: 1;
  intent: CoachHaikuIntent;
  message: string;
}
export type CoachHaikuResponse = ValidatedCoachReply;

export type CoachHaikuErrorCode =
  | "disabled"
  | "invalid-request"
  | "freeform-not-allowlisted"
  | "quick-log-not-representable"
  | "invalid-response"
  | "entitlement-required"
  | "rate-limited"
  | "proxy-rejected"
  | "request-failed";

export class CoachHaikuError extends Error {
  readonly code: CoachHaikuErrorCode;

  constructor(code: CoachHaikuErrorCode, message: string) {
    super(message);
    this.name = "CoachHaikuError";
    this.code = code;
  }
}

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
const NUTRITION_KEYS = new Set<string>([...DIRECT_NUMERIC_KEYS, "micros"]);
const MICRO_KEYS = new Set<string>(COACH_HAIKU_MICRO_KEYS);
const INTENT_VALUES = new Set<string>(COACH_HAIKU_INTENTS);

const MICRO_BOUNDS: Record<CoachHaikuMicroKey, { min: number; max: number }> = {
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
  `\\b(?:${BANNED_COACH_WORDS.join("|")})\\b`,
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

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function hasOnlyKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  return Object.keys(record).every((key) => allowed.has(key));
}

function invalidRequest(message?: string): CoachHaikuError {
  return new CoachHaikuError(
    "invalid-request",
    message ??
      t("Coach guidance was not sent because the request is outside the allowed fields."),
  );
}

function invalidResponse(): CoachHaikuError {
  return new CoachHaikuError(
    "invalid-response",
    t("Coach guidance returned an unreadable reply. Nothing was shown."),
  );
}

function boundedNumber(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw invalidRequest(
      t("Coach guidance was not sent because {field} is outside the allowed range.", { field }),
    );
  }
  return value;
}

function validateNutritionSnapshot(input: unknown): CoachNutritionSnapshot {
  if (!isRecord(input) || !hasOnlyKeys(input, NUTRITION_KEYS)) {
    throw invalidRequest();
  }

  const out: CoachNutritionSnapshot = {};
  let fieldCount = 0;

  if (hasOwn(input, "caloriesKcal")) {
    out.caloriesKcal = boundedNumber(input.caloriesKcal, "caloriesKcal", 0, 10000);
    fieldCount += 1;
  }
  if (hasOwn(input, "caloriesTargetKcal")) {
    out.caloriesTargetKcal = boundedNumber(
      input.caloriesTargetKcal,
      "caloriesTargetKcal",
      0,
      10000,
    );
    fieldCount += 1;
  }
  if (hasOwn(input, "proteinG")) {
    out.proteinG = boundedNumber(input.proteinG, "proteinG", 0, 2000);
    fieldCount += 1;
  }
  if (hasOwn(input, "carbsG")) {
    out.carbsG = boundedNumber(input.carbsG, "carbsG", 0, 2000);
    fieldCount += 1;
  }
  if (hasOwn(input, "fatG")) {
    out.fatG = boundedNumber(input.fatG, "fatG", 0, 2000);
    fieldCount += 1;
  }
  if (hasOwn(input, "proteinTargetG")) {
    out.proteinTargetG = boundedNumber(
      input.proteinTargetG,
      "proteinTargetG",
      0,
      2000,
    );
    fieldCount += 1;
  }
  if (hasOwn(input, "carbsTargetG")) {
    out.carbsTargetG = boundedNumber(input.carbsTargetG, "carbsTargetG", 0, 2000);
    fieldCount += 1;
  }
  if (hasOwn(input, "fatTargetG")) {
    out.fatTargetG = boundedNumber(input.fatTargetG, "fatTargetG", 0, 2000);
    fieldCount += 1;
  }
  if (hasOwn(input, "bodyWeightKg")) {
    out.bodyWeightKg = boundedNumber(input.bodyWeightKg, "bodyWeightKg", 10, 500);
    fieldCount += 1;
  }

  if (hasOwn(input, "micros")) {
    const microsInput = input.micros;
    if (!isRecord(microsInput) || !hasOnlyKeys(microsInput, MICRO_KEYS)) {
      throw invalidRequest();
    }
    const micros: Partial<Record<CoachHaikuMicroKey, number>> = {};
    let microCount = 0;
    for (const key of COACH_HAIKU_MICRO_KEYS) {
      if (hasOwn(microsInput, key)) {
        const bounds = MICRO_BOUNDS[key];
        micros[key] = boundedNumber(microsInput[key], key, bounds.min, bounds.max);
        microCount += 1;
      }
    }
    if (microCount === 0) {
      throw invalidRequest();
    }
    out.micros = micros;
    fieldCount += microCount;
  }

  if (fieldCount === 0) {
    throw invalidRequest();
  }
  return out;
}

/** Validates an unknown value field-by-field against the allowlist and
 * returns a fresh request containing only allowed numeric fields plus the
 * fixed intent. Unknown fields (including any text, identifier, audio, or
 * workout-shaped field) reject the whole request; nothing is stripped and
 * forwarded. Throws `CoachHaikuError` with code `invalid-request`. */
export function validateCoachHaikuRequest(
  input: unknown,
): CoachHaikuRequest {
  if (!isRecord(input) || !hasOnlyKeys(input, TOP_LEVEL_KEYS)) {
    throw invalidRequest();
  }
  if (input.version !== 1) {
    throw invalidRequest();
  }
  if (typeof input.intent !== "string" || !INTENT_VALUES.has(input.intent)) {
    throw invalidRequest();
  }
  const nutrition = validateNutritionSnapshot(input.nutrition);
  return {
    version: 1,
    intent: input.intent as CoachHaikuIntent,
    nutrition,
  };
}

/** Builds a validated request from typed parts. The result is a fresh object
 * containing only the allowlisted fields, safe to hand to the client. */
export function buildCoachHaikuRequest(
  intent: CoachHaikuIntent,
  nutrition: CoachNutritionSnapshot,
): CoachHaikuRequest {
  return validateCoachHaikuRequest({ version: 1, intent, nutrition });
}

/** Re-checks an untrusted proxy reply before the UI shows it: exact shape,
 * matching intent, bounded plain message, and the Coach copy bans from
 * `copy.ts`. Throws `CoachHaikuError` with code `invalid-response`. */
export function validateCoachReply(
  input: unknown,
  expectedIntent: CoachHaikuIntent,
): ValidatedCoachReply {
  if (
    !isRecord(input) ||
    !hasOnlyKeys(input, new Set(["version", "intent", "message"]))
  ) {
    throw invalidResponse();
  }
  if (input.version !== 1 || input.intent !== expectedIntent) {
    throw invalidResponse();
  }
  if (typeof input.message !== "string") {
    throw invalidResponse();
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
    throw invalidResponse();
  }
  return { version: 1, intent: expectedIntent, message };
}

export interface CoachHaikuFetchResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

export type CoachHaikuFetchFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<CoachHaikuFetchResponse>;

export interface CoachHaikuClientOptions {
  /** Must be explicitly `true`, with an endpoint, or the client stays
   * disabled. Defaults to false. */
  enabled?: boolean;
  /** Our own proxy URL. No URL is baked into this module. */
  endpoint?: string;
  fetchFn?: CoachHaikuFetchFn;
  timeoutMs?: number;
}

export interface CoachHaikuClient {
  readonly enabled: boolean;
  requestGuidance(request: CoachHaikuRequest): Promise<ValidatedCoachReply>;
  /** Always rejects: freeform chat text cannot be sent under the allowlist.
   * The draft argument is discarded without being inspected, sent, or
   * logged. The caller keeps the draft on the device. */
  sendFreeformMessage(draft: unknown): Promise<never>;
  /** Always rejects: a Quick Log line cannot be represented safely under
   * the allowlist. Nothing is sent and nothing is partially logged. The
   * caller keeps the draft on the device and offers manual entry. */
  submitQuickLogLine(line: unknown): Promise<never>;
}

const defaultFetchFn: CoachHaikuFetchFn | undefined =
  typeof fetch === "function"
    ? async (url, init) => {
        const response = await fetch(url, init);
        return {
          ok: response.ok,
          status: response.status,
          json: () => response.json(),
        };
      }
    : undefined;

/** Creates a typed Coach guidance client. Disabled by default: unless
 * `enabled` is explicitly true, an endpoint is given, a fetch function is
 * available, and the timeout is valid, every request fails closed with code
 * `disabled` and no network call is made. No API key or model credential is
 * accepted or sent by this client; the server proxy owns the model call. */
export function createCoachHaikuClient(
  options: CoachHaikuClientOptions = {},
): CoachHaikuClient {
  const endpoint =
    typeof options.endpoint === "string" ? options.endpoint.trim() : "";
  const timeoutMs = options.timeoutMs ?? 15000;
  const fetchFn = options.fetchFn ?? defaultFetchFn;
  const enabled =
    options.enabled === true &&
    endpoint.length > 0 &&
    fetchFn !== undefined &&
    Number.isFinite(timeoutMs) &&
    timeoutMs > 0;

  return {
    enabled,

    async requestGuidance(
      request: CoachHaikuRequest,
    ): Promise<ValidatedCoachReply> {
      if (!enabled || fetchFn === undefined) {
        throw new CoachHaikuError(
          "disabled",
          t("Coach guidance is not available right now."),
        );
      }
      const validated = validateCoachHaikuRequest(request);

      let controller: AbortController | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (typeof AbortController !== "undefined") {
        controller = new AbortController();
        timer = setTimeout(() => controller?.abort(), timeoutMs);
      }

      const init: Parameters<CoachHaikuFetchFn>[1] = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(validated),
      };
      if (controller?.signal) {
        init.signal = controller.signal;
      }

      let response: CoachHaikuFetchResponse;
      try {
        response = await fetchFn(endpoint, init);
      } catch {
        throw new CoachHaikuError(
          "request-failed",
          t("Coach guidance could not be sent. Please try again later."),
        );
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }

      if (!response.ok) {
        // Error bodies are deliberately not read or echoed.
        if (response.status === 401 || response.status === 403) {
          throw new CoachHaikuError(
            "entitlement-required",
            t("Coach guidance needs an active Premium entitlement."),
          );
        }
        if (response.status === 429) {
          throw new CoachHaikuError(
            "rate-limited",
            t("Coach guidance is paused for a moment. Please try again later."),
          );
        }
        throw new CoachHaikuError(
          "proxy-rejected",
          t("Coach guidance was not sent. Please try again later."),
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw invalidResponse();
      }
      return validateCoachReply(payload, validated.intent);
    },

    async sendFreeformMessage(_draft: unknown): Promise<never> {
      throw new CoachHaikuError(
        "freeform-not-allowlisted",
        t("Coach messages cannot be sent with the current privacy allowlist. Your draft stays here."),
      );
    },

    async submitQuickLogLine(_line: unknown): Promise<never> {
      throw new CoachHaikuError(
        "quick-log-not-representable",
        t("Quick Log lines cannot be sent with the current privacy allowlist. Your draft stays here and nothing was logged."),
      );
    },
  };
}
