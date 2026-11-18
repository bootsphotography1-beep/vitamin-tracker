// Barcode lookup orchestration.
//
// The pipeline is deliberately boring:
//   1. Validate the code LOCALLY (digits, length, format, check digit). An
//      invalid code never reaches a provider.
//   2. Consult the cache.
//   3. Ask each provider, in order, for an EXACT barcode match.
//   4. Reduce the answers to ONE honest outcome.
//
// Honesty rules (docs/backend/food-data-and-barcodes.md §4d, §6):
//   • Several matching records → `multiple_matches`, never an auto-pick.
//   • No matching record → `not_found`, which is a normal outcome.
//   • A provider failure → `provider_error`, which is NOT `not_found`.
//   • Keyword hits that do not match the barcode exactly are never presented
//     as the product.

import { canonicalizeGtin } from "./gtin";
import {
  barcodeCacheKey,
  toProductCandidate,
  type BarcodeLookupOutcome,
  type BarcodeLookupRequest,
  type FoodLookupCache,
  type FoodLookupProvider,
  type ProviderId,
  type ProductCandidate,
} from "./lookup";

export interface ResolveBarcodeLookupOptions {
  providers: FoodLookupProvider[];
  cache?: FoodLookupCache;
  /** Cache lifetime for a successful lookup. */
  cacheTtlSeconds?: number;
  /** Injectable clock. */
  now?: () => string;
}

const DEFAULT_TTL_SECONDS = 60 * 60 * 24; // 24h

export async function resolveBarcodeLookup(
  request: BarcodeLookupRequest,
  options: ResolveBarcodeLookupOptions,
): Promise<BarcodeLookupOutcome> {
  const now = options.now ?? (() => new Date().toISOString());
  const scan = canonicalizeGtin(request.scanned, { format: request.format });
  if (!scan.ok) {
    if (scan.reason === "ambiguous_format") {
      return {
        status: "ambiguous_format",
        message: scan.message,
        interpretations: ["ean8", "upc_e"],
      };
    }
    return {
      status: "invalid_code",
      reason: scan.reason === "unsupported_length" ? "unsupported_length" : scan.reason === "empty" ? "empty" : "non_digit_characters",
      message: scan.message,
    };
  }
  if (!scan.checkDigitValid) {
    return {
      status: "invalid_code",
      reason: "check_digit_invalid",
      message:
        "the check digit does not match, so this code was not looked up (some producers issue codes that are not properly constructed)",
    };
  }

  const key = barcodeCacheKey(scan);
  if (options.cache) {
    const cached = await options.cache.get(key);
    if (cached) return cached.outcome;
  }

  const candidates: ProductCandidate[] = [];
  const nonMatching: ProductCandidate[] = [];
  const searchedProviders: ProviderId[] = [];
  const errors: Array<{ provider: ProviderId; message: string; retryable: boolean }> = [];

  for (const provider of options.providers) {
    if (!provider.supportsBarcodeLookup) continue;
    searchedProviders.push(provider.id);
    let result;
    try {
      result = await provider.lookupByBarcode(request);
    } catch (error) {
      errors.push({
        provider: provider.id,
        message: error instanceof Error ? error.message : "unknown provider error",
        retryable: true,
      });
      continue;
    }
    if (result.status === "error") {
      errors.push({ provider: provider.id, message: result.reason, retryable: result.retryable });
      continue;
    }
    if (result.status === "unsupported") continue;
    if (result.status === "no_exact_matches") {
      for (const record of result.nonMatching ?? []) {
        nonMatching.push(toProductCandidate(record, provider.id, now()));
      }
      continue;
    }
    for (const record of result.matches) {
      candidates.push(toProductCandidate(record, provider.id, now()));
    }
  }

  let outcome: BarcodeLookupOutcome;
  const warnings: string[] = [];

  if (candidates.length === 0) {
    if (errors.length > 0) {
      const first = errors[0];
      outcome = {
        status: "provider_error",
        provider: first.provider,
        message: first.message,
        retryable: first.retryable,
      };
      if (errors.length > 1) {
        warnings.push(`${errors.length - 1} further provider(s) also failed`);
      }
    } else {
      outcome = {
        status: "not_found",
        searchedProviders,
        nonMatchingCandidates: nonMatching,
      };
    }
  } else {
    const distinct = dedupeCandidates(candidates);
    if (distinct.length === 1) {
      outcome = {
        status: "match",
        candidate: distinct[0],
        matchedBy: scan.matchStrategy === "raw_string_only" ? "raw_string" : "exact_gtin14",
        provider: distinct[0].provenance.provider,
      };
    } else {
      outcome = {
        status: "multiple_matches",
        candidates: distinct,
        provider: distinct[0].provenance.provider,
        requiresUserChoice: true,
      };
    }
  }

  if (warnings.length > 0 && outcome.status !== "provider_error") {
    outcome = { ...outcome, warnings } as BarcodeLookupOutcome;
  }

  if (options.cache) {
    const storedAt = now();
    const expiresAt = new Date(
      Date.parse(storedAt) + (options.cacheTtlSeconds ?? DEFAULT_TTL_SECONDS) * 1000,
    ).toISOString();
    await options.cache.set({ key, outcome, storedAt, expiresAt });
  }

  return outcome;
}

/**
 * Two records are the same product only when the provider, the external id and
 * the canonical GTIN-14 all agree. Different package sizes are DIFFERENT
 * products and stay separate.
 */
function dedupeCandidates(candidates: ProductCandidate[]): ProductCandidate[] {
  const seen = new Set<string>();
  const out: ProductCandidate[] = [];
  for (const candidate of candidates) {
    const key = [
      candidate.provenance.provider,
      candidate.provenance.externalId,
      candidate.provenance.canonicalGtin14 ?? candidate.provenance.providerGtinUpc ?? "",
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
}
