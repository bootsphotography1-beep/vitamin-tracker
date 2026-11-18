/** Deterministic, dependency-free string hashing.
 *
 *  Used for two things only:
 *   1. opaque identifiers (a payload never carries readable content), and
 *   2. input revisions (a cheap "did anything change?" fingerprint).
 *
 *  This is NOT a cryptographic hash and is never used for security. */

/** 64-bit-ish FNV-1a variant rendered as 16 hex characters. */
export function hashString(input: string): string {
  let a = 0x811c9dc5 >>> 0;
  let b = 0x811c9dc5 >>> 0;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x85ebca6b) >>> 0;
    b = (b ^ (b >>> 15)) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Stable fingerprint of an arbitrary JSON-serialisable value: keys are
 *  sorted so two structurally equal values always hash the same. */
export function hashValue(value: unknown): string {
  return hashString(stableStringify(value));
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}
