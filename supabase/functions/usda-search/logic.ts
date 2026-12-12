/** Pure logic for the usda-search Edge Function (USDA FoodData Central name search). No network, no Deno.
 *
 *  The search text is whatever a person typed into the food search box. It is never stored (no table, no
 *  log line, no user id); the only copy is the short in-memory cache below, which lives and dies with the
 *  function instance. */

import { slimFdcItem, type SlimFdcItem } from "../usda-barcode/logic.ts";

export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 100;
export const MAX_RESULTS = 25;

export type NormalizedQuery =
  | { ok: true; query: string }
  | { ok: false; reason: "empty" | "not_text" | "too_short" | "too_long" };

/** Trim, collapse whitespace, and drop control characters. The app sends the same lower-cased key it uses itself. */
export function normalizeQuery(raw: unknown): NormalizedQuery {
  if (typeof raw !== "string") return { ok: false, reason: raw === undefined || raw === null ? "empty" : "not_text" };
  // eslint-disable-next-line no-control-regex
  const query = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (query.length === 0) return { ok: false, reason: "empty" };
  if (query.length < MIN_QUERY_LENGTH) return { ok: false, reason: "too_short" };
  if (query.length > MAX_QUERY_LENGTH) return { ok: false, reason: "too_long" };
  return { ok: true, query };
}

/** The FDC request. The caller can only choose the text: data types, page size and word matching are fixed
 *  here, which is what keeps this from being an open proxy to USDA. Same values the app used to send itself. */
export function buildSearchBody(query: string): Record<string, unknown> {
  return {
    query,
    dataType: ["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"],
    pageSize: MAX_RESULTS,
    requireAllWords: query.includes(" "),
  };
}

/** Slim every usable item of a raw FDC search payload, in USDA's order, one per fdcId. */
export function searchResults(payload: unknown): SlimFdcItem[] {
  const foods = (payload as { foods?: unknown } | null)?.foods;
  if (!Array.isArray(foods)) return [];
  const seen = new Set<number>();
  const out: SlimFdcItem[] = [];
  for (const raw of foods) {
    const item = slimFdcItem(raw);
    if (!item || seen.has(item.fdcId)) continue;
    seen.add(item.fdcId);
    out.push(item);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

export interface TtlCache<V> {
  get(key: string, nowMs: number): V | undefined;
  set(key: string, value: V, nowMs: number): void;
}

/** A small in-memory cache for clean answers only. It spares the shared USDA hourly quota when several
 *  people type the same common word; it is not persisted and is lost whenever the instance is recycled. */
export function createTtlCache<V>(ttlMs: number, maxEntries: number): TtlCache<V> {
  const entries = new Map<string, { value: V; expiresAt: number }>();
  return {
    get(key, nowMs) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= nowMs) {
        entries.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value, nowMs) {
      entries.delete(key);
      if (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { value, expiresAt: nowMs + ttlMs });
    },
  };
}
