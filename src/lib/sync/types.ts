/** Sync core · shared types (S-01, plan §8.3).
 *
 *  Standalone: nothing here touches React state, the UI or the network. The
 *  domain types are camelCase mirrors of the Supabase tables
 *  (`diary_days`, `diary_entries`, `custom_foods`, `guest_migrations`); the
 *  `*Row` types are the exact wire shape.
 *
 *  SCHEMA FACTS THAT SHAPE THE DESIGN (verified in supabase/migrations/):
 *   1. No trigger maintains `updated_at` or `edit_version`. The client must
 *      send both on every write, so `updated_at` is a CLIENT clock.
 *   2. PostgREST upsert would overwrite a newer remote row, so pushes are
 *      insert-if-absent + compare-and-set PATCH (`edit_version.lt` filter).
 *   3. 202611150004 makes diary_entries snapshot columns immutable. Only
 *      grams, meal, added_at, updated_at, edit_version and deleted_at can
 *      change after insert. Changing the food or the DATE of an entry means
 *      "soft-delete the old entry + create a new client_entry_id".
 *   4. diary_days has NO edit_version and NO deleted_at; days merge by
 *      `updated_at` only and are never deleted by the client (RLS allows it,
 *      but a deleted day would cascade-delete its entries).
 *   5. custom_foods has 10 nutrient columns plus (migration 202612120003) a
 *      jsonb `per_serving` carrying the FULL per-serving map. A server that
 *      predates it still works: the client falls back to the 10 columns and
 *      the other amounts stay local (`SyncCustomFood.extra`). brand/gtin have
 *      no column either.
 *   6. diary_entries has no column for the app's local `foodId` (catalogue
 *      foods are not in the remote `foods` table). Use `packServingsSnapshot`
 *      to carry it inside the immutable `servings_snapshot` jsonb. */

import type { MealId } from "../diaryMeals";
import { t } from "../../i18n";

/** A default meal id or a lowercase uuid of a meal the person added (the wire column accepts both). */
export type MealSlot = MealId;
export type { MealId };

/** Nutrient amounts per 100 g. `null` = unknown, `0` = known zero. Never coerced. */
export type NutrientMap = Record<string, number | null>;

export type FoodRefType = "catalogue" | "custom";
export type FoodSource = "usda" | "label";

/** One diary entry, local/remote neutral. `clientEntryId` is the idempotency
 *  key `(owner_id, client_entry_id)`; reuse the local entry id. */
export interface SyncEntry {
  clientEntryId: string;
  /** Local date key YYYY-MM-DD (diary_days.local_date). */
  date: string;
  refType: FoodRefType;
  /** For `custom`: the CustomFood's client id (mapped to the remote uuid on push). */
  customFoodClientId: string | null;
  name: string;
  qualifier: string | null;
  source: FoodSource;
  fdcId: number | null;
  catalogueVersion: string | null;
  /** Immutable after the first push (trigger 202611150004). */
  per100gSnapshot: NutrientMap;
  servingsSnapshot: unknown;
  grams: number;
  meal: MealSlot;
  addedAt: string;
  updatedAt: string;
  editVersion: number;
  /** Soft delete tombstone. Entries are never hard-deleted by the client. */
  deletedAt: string | null;
  /** S-02-R4: the server `edit_version` this change was made on top of (0 = a new row). The push is ONE conditional
   *  write `edit_version=eq.<baseVersion>`: zero rows affected = another device moved the row = a conflict.
   *  Absent = `editVersion - 1`. Set by the engine at enqueue; carried through coalescing. Never sent. */
  baseVersion?: number;
}

export const CUSTOM_FOOD_COLUMNS = {
  energy: "energy",
  protein: "protein",
  fiber: "fiber",
  calcium: "calcium",
  iron: "iron",
  magnesium: "magnesium",
  vitaminC: "vitamin_c",
  vitaminD: "vitamin_d",
  vitaminB12: "vitamin_b12",
  folateDfe: "folate_dfe",
} as const;
export type CustomNutrientKey = keyof typeof CUSTOM_FOOD_COLUMNS;

export interface SyncCustomFood {
  clientId: string;
  name: string;
  servingGrams: number;
  servingLabel: string;
  /** Per serving, as entered: the 10 amounts that have their own column. null/absent = unknown. */
  perServing: Partial<Record<CustomNutrientKey, number | null>>;
  /** EVERY known per-serving amount (the 10 columns plus everything newer), the wire `per_serving` jsonb. Finite numbers
   *  only: a blank amount is simply absent. `undefined` = this row did not carry the map (a server without the column, or
   *  a row written by an older client), so only the 10 columns are comparable and the rest stays in `extra`. */
  fullPerServing?: Record<string, number>;
  /** "Don't add to public database": true = never submit, false = shareable, null = the account has no answer.
   *  `undefined` = this row came from a server without the column (before migration 20261223010000). */
  shareOptOut?: boolean | null;
  createdAt: string;
  updatedAt: string;
  editVersion: number;
  deletedAt: string | null;
  /** See `SyncEntry.baseVersion`. */
  baseVersion?: number;
  /** LOCAL-ONLY fields the schema has no column for (brand, gtinUpc, quickMacro… and, while the server has no
   *  `per_serving` column, every per-serving amount outside the 10 columns). Never sent, never overwritten by a pull:
   *  merge keeps the local copy's extra. Entries are unaffected: their per_100g_snapshot carries every nutrient that
   *  was known at log time. */
  extra?: Record<string, unknown>;
}

export interface SyncDay {
  date: string;
  timezone: string;
  completedAt: string | null;
  updatedAt: string;
}

/* ------------------------------------------------------------------ wire rows */

export interface EntryRow {
  id?: string;
  owner_id: string;
  diary_day_id: string;
  client_entry_id: string;
  food_ref_type: FoodRefType;
  food_ref_id: string | null;
  food_name: string;
  food_qualifier: string | null;
  food_source: FoodSource;
  fdc_id: number | null;
  catalogue_version: string | null;
  per_100g_snapshot: NutrientMap;
  servings_snapshot: unknown;
  grams: number;
  meal: MealSlot;
  added_at: string;
  updated_at: string;
  edit_version: number;
  deleted_at: string | null;
}

export interface CustomFoodRow {
  id?: string;
  owner_id: string;
  client_entry_id: string | null;
  name: string;
  serving_grams: number;
  serving_label: string;
  energy: number | null;
  protein: number | null;
  fiber: number | null;
  calcium: number | null;
  iron: number | null;
  magnesium: number | null;
  vitamin_c: number | null;
  vitamin_d: number | null;
  vitamin_b12: number | null;
  folate_dfe: number | null;
  /** jsonb, the full per-serving map (migration 202612120003). Absent on a server without the column. */
  per_serving?: Record<string, number> | null;
  /** Migration 20261223010000. Absent on a server without the column; never sent while the choice is unknown. */
  share_opt_out?: boolean | null;
  created_at: string;
  updated_at: string;
  edit_version: number;
  deleted_at: string | null;
}

export interface DayRow {
  id: string;
  owner_id: string;
  local_date: string;
  timezone: string;
  completed_at: string | null;
  created_at?: string;
  updated_at: string;
}

export interface GuestMigrationRow {
  id?: string;
  user_id: string;
  client_migration_id: string;
  status: "pending" | "completed" | "failed";
  imported_counts: Record<string, number> | null;
  created_at?: string;
  completed_at: string | null;
}

/** Keyset cursor. `updatedAt` is the RAW server string (µs precision kept). */
export interface PullCursor {
  updatedAt: string;
  id: string;
}

export type SyncTable = "custom_foods" | "diary_days" | "diary_entries";

/* ------------------------------------------------------------------ auth */

/** Injected credentials. The core never reads storage or env for these. */
export interface SyncCredentials {
  userId: string;
  accessToken: string;
}
export type CredentialsProvider = (opts?: { forceRefresh?: boolean }) => Promise<SyncCredentials | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Only a real Supabase identity may sync. The on-device accounts that
 *  `supabaseAuth` creates in unconfigured builds (`acct-…` ids, `local-…`
 *  tokens) are NOT remote identities and never reach the network. */
export function isRemoteIdentity(credentials: SyncCredentials | null | undefined): credentials is SyncCredentials {
  return !!credentials && isUuid(credentials.userId) && !!credentials.accessToken && !credentials.accessToken.startsWith("local-");
}

/* ------------------------------------------------------------------ errors */

export type SyncErrorKind =
  | "network"
  | "timeout"
  | "server"
  | "rate-limit"
  | "auth"
  | "forbidden"
  | "conflict"
  | "dependency"
  | "client"
  | "signed-out"
  | "owner-mismatch"
  | "apply"
  | "local";

export class SyncError extends Error {
  readonly kind: SyncErrorKind;
  readonly status: number;
  readonly code: string | null;
  /** The column a write named that the server does not have (PGRST204): a schema name, never row data. */
  readonly missingColumn: string | null;
  constructor(kind: SyncErrorKind, message: string, status = 0, code: string | null = null, missingColumn: string | null = null) {
    super(message);
    this.name = "SyncError";
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.missingColumn = missingColumn;
  }
  /** Worth retrying later without anyone changing anything. */
  get retryable(): boolean {
    return !["forbidden", "client", "signed-out", "owner-mismatch"].includes(this.kind);
  }
  /** Connectivity-class failures: stop the whole run, keep everything queued. */
  get stopsRun(): boolean {
    return ["network", "timeout", "server", "rate-limit", "auth", "signed-out", "owner-mismatch", "apply", "local"].includes(this.kind);
  }
}

export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  const message = error instanceof Error ? error.message : t("Sync failed.");
  return new SyncError("local", message);
}

/* ------------------------------------------------------------------ helpers */

export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

/** ms of an ISO / Postgres timestamp, NaN when unparseable. */
export function parseTime(value: string | null | undefined): number {
  return value ? Date.parse(value) : Number.NaN;
}

/** True when two timestamps name the same instant, however they are written
 *  (`…Z` vs Postgres `…+00:00`, different fractional digits). Both null = same;
 *  an unparseable value only equals an identical string. */
export function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (a === b) return true;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return Number.isFinite(ta) && Number.isFinite(tb) && ta === tb;
}

const MIKE_SERVINGS_KEY = "mike";

/** `servings_snapshot` is an immutable jsonb with no schema: carry the app's
 *  local foodId (and the real serving list) inside it. */
export function packServingsSnapshot(foodId: string, servings?: unknown): unknown {
  return { [MIKE_SERVINGS_KEY]: { foodId }, servings: servings ?? null };
}
export function unpackFoodId(servingsSnapshot: unknown): string | null {
  if (!servingsSnapshot || typeof servingsSnapshot !== "object") return null;
  const meta = (servingsSnapshot as Record<string, unknown>)[MIKE_SERVINGS_KEY];
  if (!meta || typeof meta !== "object") return null;
  const id = (meta as Record<string, unknown>).foodId;
  return typeof id === "string" && id ? id : null;
}
