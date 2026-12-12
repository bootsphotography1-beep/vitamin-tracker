import type { ProviderOptions } from "./types.ts";

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CACHE = new Map<string, { expiresAt: number; records: import("../types.ts").SourceRecord[] }>();

export function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export async function cached<T>(options: ProviderOptions, key: string, load: () => Promise<T[]>): Promise<T[]> {
  const now = options.now ?? Date.now;
  const cache = options.cache ?? DEFAULT_CACHE;
  const entry = cache.get(key);
  if (entry && entry.expiresAt > now()) return entry.records as T[];
  const records = await load();
  cache.set(key, { expiresAt: now() + CACHE_TTL_MS, records: records as import("../types.ts").SourceRecord[] });
  return records;
}

export async function requestJson<T>(options: ProviderOptions, url: string, init: RequestInit, secret?: string): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
    try {
      const headers = new Headers(init.headers);
      if (secret) headers.set("X-Api-Key", secret);
      const response = await fetchImpl(url, { ...init, headers, signal: controller.signal });
      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await sleep(250 * 2 ** attempt);
        continue;
      }
      if (!response.ok) throw new Error(`provider_http_${response.status}`);
      return await response.json() as T;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("provider_http_")) throw error;
      if (attempt === 0 && error instanceof Error && error.name !== "AbortError") {
        await sleep(250);
        continue;
      }
      // Never expose fetch error text: runtimes may include a full URL or headers.
      throw new Error(error instanceof Error && error.name === "AbortError" ? "provider_timeout" : "provider_network_error");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("provider_network_error");
}
