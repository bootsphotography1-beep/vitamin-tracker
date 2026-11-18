// GTIN / barcode handling — pure, deterministic, no I/O.
//
// A barcode is an IDENTIFIER. It carries no nutrient data (see
// docs/backend/food-data-and-barcodes.md §4a). This module only decides what a
// scanned code IS, whether it is well formed, and how it may be compared with
// a provider record.
//
// ── Binding rules implemented here ────────────────────────────────────────────
// 1. Codes are STRINGS. Leading zeros are part of the identifier and are never
//    lost to a numeric type.
// 2. The CANONICAL form is GTIN-14 (zero padded to 14 digits, GS1 uniform
//    representation — docs/backend/food-data-and-barcodes.md §4c, sources
//    SET20/SET21). The ORIGINAL input and its declared format are preserved
//    separately and are never overwritten by the canonical form.
// 3. Comparison against a provider record is EXACT and canonical: both sides
//    are canonicalised to GTIN-14 and compared as strings. A GTIN-14 (case
//    level) is never collapsed into a GTIN-13 (unit) and vice versa.
// 4. An 8-digit code is NOT silently treated as EAN-8. It is either declared
//    (`format: "ean8"` / `format: "upc_e"`) or reported as an explicitly
//    ambiguous/unsupported format.
// 5. UPC-E is NOT expanded into a UPC-A. The GS1 expansion table was not
//    verifiable from a primary source in the docs writer's session (SET26 is
//    flagged "not verified") and food-data-and-barcodes.md §4c explicitly
//    says the app must not attempt the expansion until that rule is confirmed
//    from a primary GS1 source. `expandUpcE` therefore REFUSES by default and
//    accepts an injected, verified table — after which every expansion is
//    validated with the modulo-10 check digit, so a wrong table cannot
//    silently produce a wrong UPC-A.
//
// ── Honest status ─────────────────────────────────────────────────────────────
// No live USDA FoodData Central call was made while writing this file (no
// data.gov API key is registered). Nothing here is proven against a live API.

export type BarcodeFormat = "ean8" | "upc12" | "ean13" | "gtin14" | "upc_e";

export type GtinErrorReason =
  | "empty"
  | "non_digit_characters"
  | "unsupported_length"
  | "check_digit_invalid"
  | "ambiguous_format"
  | "upc_e_expansion_unverified";

export interface GtinError {
  ok: false;
  reason: GtinErrorReason;
  message: string;
  /** The input as received (digits only) so the caller can log it safely. */
  scanned?: string;
}

export interface GtinNotes {
  /** Always true on a successful canonicalisation. */
  ok: true;
  /** The original scan, preserved verbatim (whitespace stripped only). */
  scanned: string;
  /** The format the caller declared, when it declared one. */
  declaredFormat?: BarcodeFormat;
  /** The resolved format. */
  format: BarcodeFormat;
  /** Digit count of the scanned code. */
  length: number;
  /** Modulo-10 check digit of the scanned code. */
  checkDigitValid: boolean;
  /** The check digit the code SHOULD have (only meaningful when the code has a check digit). */
  expectedCheckDigit?: number;
  /** GS1 uniform 14-digit form. THE canonical identity of the trade item. */
  canonicalGtin14: string;
  /**
   * Forms a provider may index the same item under. The 13-digit alias exists
   * only for a UPC-12 input (the one cross-length equivalence GS1 defines for
   * consumer codes). A GTIN-14 input gets NO 12/13-digit alias: a case-level
   * code is a different trade item from its unit code.
   */
  providerAliases: string[];
  /**
   * How this code may be matched against a provider record.
   * - canonical_gtin14: exact comparison of GTIN-14 forms.
   * - raw_string_only: only a literal string match (UPC-E, because expanding
   *   it to a UPC-A is not verified).
   */
  matchStrategy: "canonical_gtin14" | "raw_string_only";
  /** Human-readable notes for the audit trail / UI copy. */
  notes: string[];
}

export type CanonicalGtin = GtinNotes;

export interface CanonicalizeOptions {
  /**
   * The format the scanner/operator asserted. Required for 8-digit codes,
   * which are otherwise ambiguous between EAN-8 and the UPC-E printed form.
   */
  format?: BarcodeFormat;
}

export interface UpcEExpansionTable {
  /** Where the rule came from, e.g. a GS1 document id. Must be a primary source. */
  sourceReference: string;
  /**
   * Maps the 7-digit UPC-E (number system + 6 data digits) to the FULL 12-digit
   * UPC-A, check digit included. The implementation re-derives the check digit
   * and refuses the expansion when it does not match, so a transcription error
   * in the table cannot produce a silently wrong UPC-A.
   */
  expand: (upcEWithCheckDigit: string) => string;
}

/** Strip transport noise (spaces, dashes) but keep every digit, including leading zeros. */
export function normalizeBarcodeDigits(raw: unknown): { ok: true; digits: string } | { ok: false; reason: GtinErrorReason; message: string } {
  if (typeof raw !== "string") {
    return { ok: false, reason: "non_digit_characters", message: "barcode must be a string" };
  }
  const stripped = raw.replace(/[\s-]/g, "");
  if (stripped.length === 0) return { ok: false, reason: "empty", message: "barcode is empty" };
  if (!/^[0-9]+$/.test(stripped)) {
    return { ok: false, reason: "non_digit_characters", message: "barcode must contain digits only" };
  }
  return { ok: true, digits: stripped };
}

/**
 * Modulo-10 check digit (GS1). Weights alternate 3,1,3,1… starting from the
 * right-most digit of the body.
 */
export function computeGtinCheckDigit(body: string): number {
  if (!/^[0-9]+$/.test(body)) throw new Error("computeGtinCheckDigit: body must be digits only");
  let sum = 0;
  let weight = 3;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10;
}

/** True when the trailing digit of `digits` is the correct modulo-10 check digit. */
export function isValidGtinCheckDigit(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits) || digits.length < 2) return false;
  const body = digits.slice(0, -1);
  return Number(digits[digits.length - 1]) === computeGtinCheckDigit(body);
}

/** The lengths GS1 defines for retail trade-item codes. */
export const SUPPORTED_GTIN_LENGTHS = [8, 12, 13, 14] as const;

/**
 * Resolve the format of a digit string.
 * 12 → UPC-12 (UPC-A), 13 → EAN-13, 14 → GTIN-14, 8 → AMBIGUOUS (EAN-8 or the
 * printed UPC-E form) unless the caller declares the format.
 */
export function detectBarcodeFormat(
  digits: string,
  declared?: BarcodeFormat,
): { ok: true; format: BarcodeFormat } | { ok: false; reason: GtinErrorReason; message: string; interpretations: BarcodeFormat[] } {
  const length = digits.length;
  if (length === 12) return { ok: true, format: declared === "upc_e" ? "upc_e" : "upc12" };
  if (length === 13) return { ok: true, format: "ean13" };
  if (length === 14) return { ok: true, format: "gtin14" };
  if (length === 8) {
    if (declared === "ean8") return { ok: true, format: "ean8" };
    if (declared === "upc_e") return { ok: true, format: "upc_e" };
    return {
      ok: false,
      reason: "ambiguous_format",
      message:
        "8-digit codes are ambiguous between EAN-8 and the printed UPC-E form; declare the format before use",
      interpretations: ["ean8", "upc_e"],
    };
  }
  return {
    ok: false,
    reason: "unsupported_length",
    message: `barcode length ${length} is not a supported GTIN length (8, 12, 13, 14)`,
    interpretations: [],
  };
}

/** GS1 uniform 14-digit representation (six zeros for GTIN-8, two for GTIN-12, one for GTIN-13). */
export function toGtin14(digits: string): string {
  if (digits.length > 14) throw new Error("toGtin14: too long");
  return digits.padStart(14, "0");
}

/**
 * Canonicalise a scanned code.
 * Returns the canonical GTIN-14 identity, the preserved original, the resolved
 * format, the check-digit verdict and the provider aliases.
 */
export function canonicalizeGtin(raw: unknown, options: CanonicalizeOptions = {}): CanonicalGtin | GtinError {
  const normalized = normalizeBarcodeDigits(raw);
  if (!normalized.ok) {
    return { ok: false, reason: normalized.reason, message: normalized.message };
  }
  const digits = normalized.digits;
  const notes: string[] = [];

  const formatResult = detectBarcodeFormat(digits, options.format);
  if (!formatResult.ok) {
    return {
      ok: false,
      reason: formatResult.reason,
      message: formatResult.message,
      scanned: digits,
    };
  }
  const format = formatResult.format;

  if (format === "upc_e") {
    notes.push(
      "UPC-E is not expanded into a UPC-A: the GS1 expansion table is not verified from a primary source in this repository.",
    );
    notes.push("Only a literal string match against a provider record is possible for this format.");
  }

  const checkDigitValid = isValidGtinCheckDigit(digits);
  if (!checkDigitValid) {
    notes.push("Check digit failed. This code will not be looked up; some producers issue non-conforming codes.");
  }

  const canonicalGtin14 = toGtin14(digits);
  const providerAliases: string[] = [digits];
  if (format === "upc12") {
    // GS1: a GTIN-12 can be represented as a GTIN-13 by adding a padding zero.
    providerAliases.push("0" + digits);
  }

  return {
    ok: true,
    scanned: digits,
    declaredFormat: options.format,
    format,
    length: digits.length,
    checkDigitValid,
    expectedCheckDigit: computeGtinCheckDigit(digits.slice(0, -1)),
    canonicalGtin14,
    providerAliases,
    matchStrategy: format === "upc_e" ? "raw_string_only" : "canonical_gtin14",
    notes,
  };
}

export interface UpcEExpansionSuccess {
  ok: true;
  upcA: string;
  sourceReference: string;
  /** True when the expanded UPC-A's check digit was re-derived and matched. */
  checkDigitValidated: boolean;
}

export interface UpcEExpansionRefusal {
  ok: false;
  reason: "upc_e_expansion_unverified";
  message: string;
  /** The literal UPC-E code, for a raw-string provider lookup. */
  rawUpcE: string;
}

/**
 * Expand a UPC-E code into its UPC-A form.
 *
 * REFUSES by default. The expansion rule must be supplied as a table that was
 * transcribed from a PRIMARY GS1 source (see docs/backend/food-data-and-barcodes.md
 * §4c and source SET26, which is flagged "not verified"). When a table is
 * supplied, the expansion is validated with the modulo-10 check digit: a wrong
 * rule table cannot silently yield a wrong UPC-A.
 */
export function expandUpcE(
  upcE: string,
  table?: UpcEExpansionTable,
): UpcEExpansionSuccess | UpcEExpansionRefusal {
  const normalized = normalizeBarcodeDigits(upcE);
  if (!normalized.ok) {
    return {
      ok: false,
      reason: "upc_e_expansion_unverified",
      message: `cannot expand UPC-E: ${normalized.message}`,
      rawUpcE: typeof upcE === "string" ? upcE : "",
    };
  }
  const digits = normalized.digits;
  const refusal: UpcEExpansionRefusal = {
    ok: false,
    reason: "upc_e_expansion_unverified",
    message:
      "UPC-E expansion is not enabled: the GS1 expansion table must be transcribed from a primary source and supplied explicitly.",
    rawUpcE: digits,
  };
  if (!table) return refusal;
  if (digits.length !== 8) {
    return { ...refusal, message: `UPC-E codes are 8 digits (data + check); got ${digits.length}` };
  }
  if (!isValidGtinCheckDigit(digits)) {
    return { ...refusal, message: "UPC-E check digit failed; the code is not expanded" };
  }
  const dataDigits = digits.slice(0, 7); // number system + 6 data digits
  let expanded: string;
  try {
    expanded = table.expand(dataDigits);
  } catch {
    return { ...refusal, message: "UPC-E expansion table threw; no expansion produced" };
  }
  if (!/^[0-9]{12}$/.test(expanded)) {
    return { ...refusal, message: "UPC-E expansion table produced a malformed UPC-A; no expansion produced" };
  }
  if (!isValidGtinCheckDigit(expanded)) {
    return {
      ...refusal,
      message:
        "UPC-E expansion failed the check-digit validation; no expansion produced (the supplied table is wrong or was mis-transcribed)",
    };
  }
  return { ok: true, upcA: expanded, sourceReference: table.sourceReference, checkDigitValidated: true };
}

/**
 * Exact comparison of a scanned code with a provider's `gtinUpc` value.
 *
 * The provider value is canonicalised the same way as the scan, so a
 * 12-digit provider value and a 13-digit scan of the same item match, while a
 * 14-digit (case level) value never matches a unit code.
 */
export function matchesGtin(scan: CanonicalGtin, providerGtinUpc: unknown): boolean {
  if (typeof providerGtinUpc !== "string") return false;
  const provider = canonicalizeGtin(providerGtinUpc);
  if (!provider.ok) return false;
  if (scan.matchStrategy === "raw_string_only") {
    return providerGtinUpc === scan.scanned;
  }
  return provider.canonicalGtin14 === scan.canonicalGtin14;
}

/**
 * Canonicalise a provider `gtinUpc` value for comparison/dedupe.
 * Returns null when the provider value is not a usable GTIN.
 */
export function canonicalizeProviderGtin(providerGtinUpc: unknown): CanonicalGtin | null {
  const result = canonicalizeGtin(providerGtinUpc);
  return result.ok ? result : null;
}
