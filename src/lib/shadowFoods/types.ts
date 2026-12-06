/** Shadow foods (ticket S3): food suggestions that Blood Buddy (a separate iOS app) pushes into `public.food_suggestions`
 *  for one account. Mike shows them as "shadow" rows beside the diary, per meal. They are never diary entries: nothing
 *  here writes to the diary, and no serving, gram or portion is suggested (owner rule: Mike shows the food only).
 *
 *  Standalone: no React, no network. `*Row` is the exact wire shape of the table; `ShadowFood` is the camelCase domain
 *  mirror the UI reads. Unknown or malformed rows never reach the UI (`shadowFoodFromRow` returns null for them). */

export const SHADOW_FOOD_TABLE = "food_suggestions";
/** The only producer this module accepts rows from. */
export const SHADOW_FOOD_SOURCE = "blood-buddy";
/** Realtime: the table is subscribed like the synced tables (INSERT and UPDATE, filtered to the owner). See realtime.ts. */
export const SHADOW_FOOD_REALTIME_TABLES: readonly string[] = [SHADOW_FOOD_TABLE];

export const SHADOW_FOOD_STATUSES = ["pending", "added", "dismissed"] as const;
export type ShadowFoodStatus = (typeof SHADOW_FOOD_STATUSES)[number];

export const SHADOW_FOOD_MEALS = ["breakfast", "lunch", "dinner", "snacks"] as const;
export type ShadowFoodMeal = (typeof SHADOW_FOOD_MEALS)[number];

/** One suggested food for one local day. `forDate` is a local day key (YYYY-MM-DD), never a UTC date. */
export interface ShadowFood {
  id: string;
  forDate: string;
  /** null = the suggestion names no meal: it is listed under `unassigned`. */
  meal: ShadowFoodMeal | null;
  foodName: string;
  searchTerm: string;
  fdcId: string | null;
  replacesFoodName: string | null;
  /** Short human reason, e.g. "Instead of white rice". */
  reason: string | null;
  status: ShadowFoodStatus;
  createdAt: string;
  updatedAt: string;
}

/** Wire shape of one `food_suggestions` row (snake_case, as PostgREST returns it). */
export interface ShadowFoodRow {
  id: string;
  owner_id: string;
  source: string;
  for_date: string;
  meal: string | null;
  food_name: string;
  search_term: string;
  fdc_id: string | null;
  replaces_food_name: string | null;
  reason: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isShadowFoodMeal(value: unknown): value is ShadowFoodMeal {
  return typeof value === "string" && (SHADOW_FOOD_MEALS as readonly string[]).includes(value);
}

export function isShadowFoodStatus(value: unknown): value is ShadowFoodStatus {
  return typeof value === "string" && (SHADOW_FOOD_STATUSES as readonly string[]).includes(value);
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

/** Wire row -> domain. Null for a row that is not a usable Blood Buddy suggestion (wrong source, bad id or day, no name).
 *  A meal this app does not know is kept as `null` (unassigned) rather than dropping the food. */
export function shadowFoodFromRow(row: ShadowFoodRow | null | undefined): ShadowFood | null {
  if (!row || typeof row !== "object") return null;
  if (row.source !== SHADOW_FOOD_SOURCE) return null;
  if (typeof row.id !== "string" || !UUID.test(row.id)) return null;
  if (typeof row.for_date !== "string" || !DAY_KEY.test(row.for_date)) return null;
  const foodName = text(row.food_name);
  if (!foodName) return null;
  if (!isShadowFoodStatus(row.status)) return null;
  return {
    id: row.id,
    forDate: row.for_date,
    meal: isShadowFoodMeal(row.meal) ? row.meal : null,
    foodName,
    searchTerm: text(row.search_term) ?? foodName,
    fdcId: text(row.fdc_id),
    replacesFoodName: text(row.replaces_food_name),
    reason: text(row.reason),
    status: row.status,
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}
