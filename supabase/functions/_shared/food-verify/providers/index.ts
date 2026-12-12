import type { SourceRecord, SubmittedFood } from "../types.ts";
import { searchOff } from "./off.ts";
import type { ProviderName, ProviderOptions } from "./types.ts";
import { searchUsda } from "./usda.ts";

export { mapOffRecord, searchOff } from "./off.ts";
export { mapUsdaRecord, searchUsda } from "./usda.ts";
export { CACHE_TTL_MS, stableHash } from "./shared.ts";
export type { FoodProvider, ProviderName, ProviderOptions } from "./types.ts";

const VALID_PROVIDERS = new Set<ProviderName>(["usda", "off"]);

export function parseProviderList(envValue?: string, dbProviders?: readonly string[]): ProviderName[] {
  const fromEnv = (envValue && envValue.trim() ? envValue.split(",") : ["usda", "off"])
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry): entry is ProviderName => VALID_PROVIDERS.has(entry as ProviderName));
  const uniqueEnv = Array.from(new Set(fromEnv));
  if (!dbProviders) return uniqueEnv;
  const allowed = new Set(dbProviders.map((entry) => entry.trim().toLowerCase()));
  return uniqueEnv.filter((provider) => allowed.has(provider));
}

export async function fetchCandidates(
  submitted: SubmittedFood,
  providers: readonly ProviderName[],
  options: ProviderOptions,
): Promise<SourceRecord[]> {
  const results: SourceRecord[] = [];
  for (const provider of providers) {
    if (provider === "usda") {
      results.push(...await searchUsda(submitted, options));
    } else if (provider === "off") {
      results.push(...await searchOff(submitted, options));
    }
  }
  return results;
}
