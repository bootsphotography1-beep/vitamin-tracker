/** GS1 mod-10 check digit of the digits that come before it. */
function checkDigitFor(body: string): number {
  let sum = 0;
  // Rightmost body digit has weight 3, then 1, 3, 1, ...
  for (let i = body.length - 1, weight = 3; i >= 0; i -= 1, weight = weight === 3 ? 1 : 3) {
    sum += Number(body[i]) * weight;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtinDigits(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  return checkDigitFor(digits.slice(0, -1)) === Number(digits[digits.length - 1]);
}

export type NormalizedCode =
  | {
      ok: true;
      /** The digits as sent (spaces and dashes removed). Leading zeros are kept. */
      original: string;
      /** The cache key: GTIN-14, zero padded (the GS1 uniform representation). */
      gtin14: string;
      /** True for an 8-digit EAN-8: its 12/13-digit spellings do not exist. */
      isEan8: boolean;
    }
  | { ok: false; reason: "empty" | "non_digit" | "unsupported_length" | "check_digit_invalid" };

/** Accept 8 (EAN-8), 12 (UPC-A), 13 (EAN-13) or 14 (GTIN-14) digits with a valid GS1 check digit. */
export function normalizeCode(raw: unknown): NormalizedCode {
  if (typeof raw !== "string" && typeof raw !== "number") return { ok: false, reason: "empty" };
  // A number would lose leading zeros: the client always sends a string. Reject it rather than guess.
  if (typeof raw === "number") return { ok: false, reason: "non_digit" };
  const digits = raw.replace(/[\s-]/g, "");
  if (digits.length === 0) return { ok: false, reason: "empty" };
  if (!/^[0-9]+$/.test(digits)) return { ok: false, reason: "non_digit" };
  if (![8, 12, 13, 14].includes(digits.length)) return { ok: false, reason: "unsupported_length" };
  if (!isValidGtinDigits(digits)) return { ok: false, reason: "check_digit_invalid" };
  return { ok: true, original: digits, gtin14: digits.padStart(14, "0"), isEan8: digits.length === 8 };
}

/** Equivalent GS1 spellings, keeping the scanned one first. */
export function searchSpellings(code: Extract<NormalizedCode, { ok: true }>): string[] {
  const terms = new Set<string>([code.original, code.gtin14]);
  if (!code.isEan8) {
    if (code.gtin14.startsWith("00")) terms.add(code.gtin14.slice(2));
    if (code.gtin14.startsWith("0")) terms.add(code.gtin14.slice(1));
  }
  return [...terms];
}

/* -------------------------------------------------------------------------- */
/* Rate limit (best effort, per isolate)                                       */
/* -------------------------------------------------------------------------- */

export interface RateLimiter {
  /** True when the caller may make another upstream request now. */
  allow(key: string, nowMs: number): boolean;
}

/** A sliding window per key. In memory and per isolate, so it only blunts a burst from one address;
 *  the real protection for the provider quota is the cache (an answer is fetched at most once per code). */
export function createRateLimiter(limit: number, windowMs: number, maxKeys = 2000): RateLimiter {
  const buckets = new Map<string, number[]>();
  return {
    allow(key, nowMs) {
      const cutoff = nowMs - windowMs;
      const recent = (buckets.get(key) ?? []).filter((t) => t > cutoff);
      if (recent.length >= limit) {
        buckets.set(key, recent);
        return false;
      }
      recent.push(nowMs);
      buckets.set(key, recent);
      if (buckets.size > maxKeys) {
        for (const [k, stamps] of buckets) {
          if (stamps.every((t) => t <= cutoff)) buckets.delete(k);
          if (buckets.size <= maxKeys) break;
        }
      }
      return true;
    },
  };
}
