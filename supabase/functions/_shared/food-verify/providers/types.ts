import type { SubmittedFood, SourceRecord } from "../types.ts";

export type ProviderName = "usda" | "off";
export interface ProviderOptions {
  fetchImpl?: typeof fetch;
  readUsdaApiKey: () => string | undefined;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  usdaBaseUrl?: string;
  offBaseUrl?: string;
  cache?: Map<string, { expiresAt: number; records: SourceRecord[] }>;
}
export interface FoodProvider {
  search(submitted: SubmittedFood): Promise<SourceRecord[]>;
}
