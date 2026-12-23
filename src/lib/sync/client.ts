/** Sync core · plain-`fetch` Supabase REST (PostgREST) client.
 *
 *  Same style as `supabaseAuth.ts`: no `@supabase/supabase-js`, a hard
 *  timeout, injected `fetch` and credentials, nothing logged. Every query
 *  carries an explicit `owner_id=eq.<user>` filter on top of RLS, and every
 *  request refuses to run when the injected credentials belong to another
 *  user than the one this client was built for.
 *
 *  WRITE SEMANTICS (no RPC, no schema change assumed):
 *   - insert: `POST ?on_conflict=… ` + `Prefer: resolution=ignore-duplicates`
 *     = insert-if-absent. Returns [] when the row already exists.
 *   - update (S-02-R4): ONE conditional `PATCH ?owner_id=eq.<uid>&client_entry_id=eq.<id>&edit_version=eq.<expected>`
 *     + `Prefer: return=representation`. The row is written only if it is still at the version the change was made
 *     on; zero rows = another device moved it = a conflict the caller resolves by pulling that row. There is no
 *     read-then-write gap. (Callers that pass no expected version get the older compare-and-set filter
 *       or=(edit_version.lt.N, and(edit_version.eq.N, updated_at.lt.T)).)
 *   Plain upsert (`merge-duplicates`) is deliberately NOT used: it would
 *   overwrite a newer row, and `edit_version` is not server-incremented. */

import {
  CUSTOM_FOOD_COLUMNS,
  SyncError,
  isRemoteIdentity,
  parseTime,
  toIso,
  type CredentialsProvider,
  type CustomFoodRow,
  type CustomNutrientKey,
  type DayRow,
  type EntryRow,
  type GuestMigrationRow,
  type PullCursor,
  type SyncCustomFood,
  type SyncDay,
  type SyncEntry,
  type SyncTable,
} from "./types";
import { t } from "../../i18n";

export interface PullRequest {
  /** First page: inclusive lower bound on updated_at (cursor minus overlap). */
  from?: string;
  /** Later pages: keyset strictly after this (updated_at, id). */
  after?: PullCursor;
  limit: number;
}

export interface SyncClient {
  ensureDay(date: string, timezone: string): Promise<DayRow>;
  getDaysByIds(ids: string[]): Promise<DayRow[]>;
  patchDay(date: string, body: { completed_at: string | null; updated_at: string }): Promise<DayRow | null>;
  getDay(date: string): Promise<DayRow | null>;
  insertCustomFood(row: CustomFoodRow): Promise<CustomFoodRow | null>;
  /** `expectedVersion` given = ONE conditional write (`edit_version=eq.N`); null = zero rows = the row moved. */
  patchCustomFood(row: CustomFoodRow, expectedVersion?: number): Promise<CustomFoodRow | null>;
  getCustomFood(clientId: string): Promise<CustomFoodRow | null>;
  getCustomFoodsByIds(ids: string[]): Promise<CustomFoodRow[]>;
  insertEntry(row: EntryRow): Promise<EntryRow | null>;
  /** `expectedVersion` given = ONE conditional write (`edit_version=eq.N`); null = zero rows = the row moved. */
  patchEntry(row: EntryRow, expectedVersion?: number): Promise<EntryRow | null>;
  getEntry(clientEntryId: string): Promise<EntryRow | null>;
  pull(table: "custom_foods", request: PullRequest): Promise<CustomFoodRow[]>;
  pull(table: "diary_days", request: PullRequest): Promise<DayRow[]>;
  pull(table: "diary_entries", request: PullRequest): Promise<EntryRow[]>;
  getMigration(clientMigrationId: string): Promise<GuestMigrationRow | null>;
  insertMigration(clientMigrationId: string): Promise<GuestMigrationRow | null>;
  completeMigration(clientMigrationId: string, counts: Record<string, number>, completedAt: string): Promise<GuestMigrationRow | null>;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

export interface SyncClientConfig {
  /** Supabase project URL (no trailing slash needed). */
  baseUrl: string;
  /** Public anon/publishable key only. */
  anonKey: string;
  /** The signed-in user this client acts for. */
  ownerId: string;
  getCredentials: CredentialsProvider;
  fetchImpl?: typeof fetch;
  /** Hard bound for one request, headers and body together. Default 15 s. A request that
   *  exceeds it fails with a retryable `timeout` SyncError (phase "offline"). */
  timeoutMs?: number;
}

/* ------------------------------------------------------------------ mappers */

const CUSTOM_KEYS = Object.keys(CUSTOM_FOOD_COLUMNS) as CustomNutrientKey[];

/** Never serialises an `undefined`/NaN amount as a number: unknown stays null. */
function amount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** `custom_foods` columns added after launch: a server that predates their migration refuses a write that names them. */
const LATER_CUSTOM_COLUMNS = ["per_serving", "share_opt_out"] as const;

function withoutColumns(row: CustomFoodRow, missing: ReadonlySet<string>): CustomFoodRow {
  if (!missing.size) return row;
  return Object.fromEntries(Object.entries(row).filter(([key]) => !missing.has(key))) as unknown as CustomFoodRow;
}

export function entryToRow(entry: SyncEntry, ownerId: string, dayId: string, foodRefId: string | null, updatedAt: string): EntryRow {
  return {
    owner_id: ownerId,
    diary_day_id: dayId,
    client_entry_id: entry.clientEntryId,
    food_ref_type: entry.refType,
    food_ref_id: entry.refType === "custom" ? foodRefId : null,
    food_name: entry.name,
    food_qualifier: entry.qualifier,
    food_source: entry.source,
    fdc_id: entry.fdcId,
    catalogue_version: entry.catalogueVersion,
    per_100g_snapshot: entry.per100gSnapshot,
    servings_snapshot: entry.servingsSnapshot ?? null,
    grams: entry.grams,
    meal: entry.meal,
    added_at: entry.addedAt,
    updated_at: updatedAt,
    edit_version: entry.editVersion,
    deleted_at: entry.deletedAt,
  };
}

export function entryFromRow(row: EntryRow, date: string, customClientId: string | null): SyncEntry {
  return {
    clientEntryId: row.client_entry_id,
    date,
    refType: row.food_ref_type,
    customFoodClientId: row.food_ref_type === "custom" ? customClientId : null,
    name: row.food_name,
    qualifier: row.food_qualifier ?? null,
    source: row.food_source,
    fdcId: row.fdc_id ?? null,
    catalogueVersion: row.catalogue_version ?? null,
    per100gSnapshot: row.per_100g_snapshot ?? {},
    servingsSnapshot: row.servings_snapshot ?? null,
    grams: Number(row.grams),
    meal: row.meal,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    editVersion: Number(row.edit_version),
    deletedAt: row.deleted_at ?? null,
  };
}

export function customFoodToRow(food: SyncCustomFood, ownerId: string, updatedAt: string): CustomFoodRow {
  const row: CustomFoodRow = {
    owner_id: ownerId,
    client_entry_id: food.clientId,
    name: food.name,
    serving_grams: food.servingGrams,
    serving_label: food.servingLabel,
    energy: null,
    protein: null,
    fiber: null,
    calcium: null,
    iron: null,
    magnesium: null,
    vitamin_c: null,
    vitamin_d: null,
    vitamin_b12: null,
    folate_dfe: null,
    per_serving: fullPerServingOf(food),
    // Left out while unknown, so a device that does not know the choice can never overwrite one that does.
    ...(typeof food.shareOptOut === "boolean" ? { share_opt_out: food.shareOptOut } : {}),
    created_at: food.createdAt,
    updated_at: updatedAt,
    edit_version: food.editVersion,
    deleted_at: food.deletedAt,
  };
  for (const key of CUSTOM_KEYS) row[CUSTOM_FOOD_COLUMNS[key]] = amount(food.perServing[key]);
  return row;
}

/** The full per-serving map for the `per_serving` jsonb: finite amounts only (a blank amount is absent, never 0). */
function fullPerServingOf(food: SyncCustomFood): Record<string, number> {
  const out: Record<string, number> = {};
  const source: Record<string, number | null | undefined> = food.fullPerServing ?? food.perServing;
  for (const [key, value] of Object.entries(source)) {
    const finite = amount(value);
    if (finite !== null) out[key] = finite;
  }
  return out;
}

export function customFoodFromRow(row: CustomFoodRow): SyncCustomFood {
  const perServing: SyncCustomFood["perServing"] = {};
  for (const key of CUSTOM_KEYS) {
    const value = row[CUSTOM_FOOD_COLUMNS[key]];
    perServing[key] = value == null ? null : Number(value);
  }
  return {
    clientId: row.client_entry_id ?? row.id ?? "",
    name: row.name,
    servingGrams: Number(row.serving_grams),
    servingLabel: row.serving_label,
    perServing,
    ...fullPerServingFromRow(row, perServing),
    ...(row.share_opt_out !== undefined ? { shareOptOut: row.share_opt_out } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    editVersion: Number(row.edit_version),
    deletedAt: row.deleted_at ?? null,
  };
}

/** The `per_serving` jsonb, when the row has one (a server without the column, or a row written by an older client, has none
 *  and the map stays undefined). The 10 columns stay authoritative for the amounts that have one, so a row an OLD client edited
 *  after a new one (it changes the columns and leaves the jsonb alone) reads correctly. */
function fullPerServingFromRow(row: CustomFoodRow, columns: SyncCustomFood["perServing"]): { fullPerServing?: Record<string, number> } {
  const raw = row.per_serving;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const full: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const finite = amount(typeof value === "string" ? Number(value) : (value as number | null | undefined));
    if (finite !== null) full[key] = finite;
  }
  for (const key of CUSTOM_KEYS) {
    const column = amount(columns[key]);
    if (column === null) delete full[key];
    else full[key] = column;
  }
  return { fullPerServing: full };
}

export function dayFromRow(row: DayRow): SyncDay {
  return { date: row.local_date, timezone: row.timezone, completedAt: row.completed_at ?? null, updatedAt: row.updated_at };
}

/** `or=(edit_version.lt.N,and(edit_version.eq.N,updated_at.lt.T))`. */
export function casFilter(editVersion: number, updatedAt: string): string {
  return `(edit_version.lt.${editVersion},and(edit_version.eq.${editVersion},updated_at.lt.${updatedAt}))`;
}

/** `or=(updated_at.gt.X,and(updated_at.eq.X,id.gt.Y))` — strict keyset step. */
export function keysetFilter(after: PullCursor): string {
  return `(updated_at.gt.${after.updatedAt},and(updated_at.eq.${after.updatedAt},id.gt.${after.id}))`;
}

/** Cursor minus an overlap window, as an inclusive lower bound. */
export function overlapFrom(cursor: PullCursor, overlapMs: number): string {
  const t = parseTime(cursor.updatedAt);
  return Number.isFinite(t) ? toIso(t - overlapMs) : cursor.updatedAt;
}

/* ------------------------------------------------------------------ errors */

function errorFromResponse(status: number, body: unknown): SyncError {
  const obj = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const code = typeof obj.code === "string" ? obj.code : null;
  // Server messages can echo row data; keep only the machine code and status.
  const detail = code ? ` (${code})` : "";
  if (status === 401) return new SyncError("auth", t("Your sign-in expired{detail}.", { detail }), status, code);
  if (status === 403) return new SyncError("forbidden", t("The account was refused this change{detail}.", { detail }), status, code);
  if (status === 408) return new SyncError("timeout", t("The sync service timed out."), status, code);
  if (status === 429) return new SyncError("rate-limit", t("The sync service asked us to slow down."), status, code);
  if (status >= 500) return new SyncError("server", t("The sync service had a problem ({status}).", { status }), status, code);
  // PostgREST answers an FK violation (23503) with 409 too, so the code decides first.
  if (code === "23503") return new SyncError("dependency", t("A related row is not on the server yet{detail}.", { detail }), status, code);
  if (status === 409 || code === "23505") return new SyncError("conflict", t("A matching row already exists{detail}.", { detail }), status, code);
  if (status === 404 || code?.startsWith("PGRST2")) {
    const column = code === "PGRST204" && typeof obj.message === "string" ? /'([a-z_]+)' column/.exec(obj.message)?.[1] ?? null : null;
    return new SyncError("client", t("A sync table is missing on the server — its migration may not be applied{detail}.", { detail }), status, code, column);
  }
  return new SyncError("client", t("The server rejected this change{detail}.", { detail }), status, code);
}

/** Wait for `pending` (credentials, then the response headers), rejecting as soon as `signal`
 *  aborts even when the work ignores the signal and never settles (a hung connection, a
 *  credentials provider that never answers, a test double). Without this the wait has no bound. */
function awaitHeaders<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** Read the body, rejecting as soon as `signal` aborts even when the body stream
 *  itself ignores the signal (some fetch shims and test doubles do). */
function readBody(response: Response, signal: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    response.text().then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/* ------------------------------------------------------------------ client */

/** One authenticated PostgREST call (the same credentials, timeout and error mapping the diary uses). The account
 *  documents (profile, goals, recipes…) go through it; it is NOT part of `SyncClient`, so existing doubles are unaffected. */
export type RestRequest = (
  method: "GET" | "POST" | "PATCH",
  table: string,
  query: URLSearchParams,
  body: unknown,
  prefer: string | null,
) => Promise<unknown[]>;

export function createSyncClient(config: SyncClientConfig): SyncClient & { rest: RestRequest } {
  const base = config.baseUrl.replace(/\/+$/, "");
  const doFetch = config.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  /** Bounds headers AND body of every request; configurable via `timeoutMs`, default 15 s. */
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const owner = config.ownerId;

  async function credentials(forceRefresh = false) {
    const creds = await config.getCredentials(forceRefresh ? { forceRefresh: true } : undefined);
    if (!creds) throw new SyncError("signed-out", t("Not signed in."));
    if (!isRemoteIdentity(creds)) throw new SyncError("signed-out", t("This account is only stored here."));
    if (creds.userId !== owner) throw new SyncError("owner-mismatch", t("The signed-in account changed."));
    return creds;
  }

  async function send(
    method: "GET" | "POST" | "PATCH",
    table: string,
    query: URLSearchParams,
    body: unknown,
    prefer: string | null,
    retryAuth: boolean,
  ): Promise<unknown[]> {
    const controller = new AbortController();
    // ONE bound covers credentials, headers AND the body: a credentials provider that never
    // answers, or a server that answers 200 and then never finishes the body, must not hold
    // the sync lease forever.
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    let text: string;
    try {
      const creds = await awaitHeaders(credentials(!retryAuth), controller.signal);
      const qs = query.toString();
      response = await awaitHeaders(doFetch(`${base}/rest/v1/${table}${qs ? `?${qs}` : ""}`, {
        method,
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${creds.accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(prefer ? { Prefer: prefer } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      }), controller.signal);
      text = await readBody(response, controller.signal);
    } catch (error) {
      // Not signed in / wrong account is an answer from the credentials provider: keep its kind.
      if (error instanceof SyncError && !controller.signal.aborted) throw error;
      const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      throw new SyncError(aborted ? "timeout" : "network", aborted ? t("The sync service did not answer in time.") : t("Couldn’t reach the sync service."));
    } finally {
      clearTimeout(timer);
    }
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (response.status === 401 && retryAuth) return send(method, table, query, body, prefer, false);
    if (!response.ok) throw errorFromResponse(response.status, data);
    return Array.isArray(data) ? data : data == null ? [] : [data];
  }

  const params = (entries: Record<string, string>) => new URLSearchParams(entries);
  const REP = "return=representation";
  const IGNORE = "resolution=ignore-duplicates,return=representation";

  async function first<T>(rows: Promise<unknown[]>): Promise<T | null> {
    return ((await rows)[0] as T | undefined) ?? null;
  }

  /** Later columns this server turned out not to have. Learned when a write is refused with PostgREST's "column not found in
   *  the schema cache" (PGRST204), which names one column at a time. Then every write leaves the key out and the older
   *  columns carry what they always did, so nothing breaks before a migration is applied. Re-learned on every new client. */
  const missingColumns = new Set<string>();

  async function writeCustomFood(row: CustomFoodRow, run: (sent: CustomFoodRow) => Promise<CustomFoodRow | null>): Promise<CustomFoodRow | null> {
    for (;;) {
      const sent = withoutColumns(row, missingColumns);
      try {
        return await run(sent);
      } catch (error) {
        if (!(error instanceof SyncError) || error.code !== "PGRST204") throw error;
        const present = LATER_CUSTOM_COLUMNS.filter((column) => sent[column] !== undefined);
        if (!present.length) throw error;
        const named = present.filter((column) => column === error.missingColumn);
        // No name in the message: drop the newest one only, so an older column that does exist keeps its data. Each pass drops
        // at least one column, so this ends.
        for (const column of named.length ? named : present.slice(-1)) missingColumns.add(column);
      }
    }
  }

  function getDay(date: string): Promise<DayRow | null> {
    return first<DayRow>(send("GET", "diary_days", params({ owner_id: `eq.${owner}`, local_date: `eq.${date}`, limit: "1" }), undefined, null, true));
  }

  return {
    rest: (method, table, query, body, prefer) => send(method, table, query, body, prefer, true),
    async ensureDay(date, timezone) {
      const inserted = await first<DayRow>(
        send(
          "POST",
          "diary_days",
          params({ on_conflict: "owner_id,local_date" }),
          // A day created only to hold entries carries no content, so it is stamped at the epoch:
          // any real write (a completion) must beat it in the `updated_at.lt` compare-and-set, even
          // when this device's clock is behind the server's `now()` default.
          { owner_id: owner, local_date: date, timezone, updated_at: new Date(0).toISOString() },
          IGNORE,
          true,
        ),
      );
      if (inserted) return inserted;
      const existing = await getDay(date);
      if (!existing) throw new SyncError("conflict", t("The day row is not readable yet."));
      return existing;
    },
    getDay,
    getDaysByIds(ids) {
      if (!ids.length) return Promise.resolve([]);
      return send("GET", "diary_days", params({ owner_id: `eq.${owner}`, id: `in.(${ids.join(",")})` }), undefined, null, true) as Promise<DayRow[]>;
    },
    patchDay(date, body) {
      return first<DayRow>(
        send(
          "PATCH",
          "diary_days",
          params({ owner_id: `eq.${owner}`, local_date: `eq.${date}`, updated_at: `lt.${body.updated_at}` }),
          body,
          REP,
          true,
        ),
      );
    },
    insertCustomFood(row) {
      return writeCustomFood(row, (sent) =>
        first<CustomFoodRow>(send("POST", "custom_foods", params({ on_conflict: "owner_id,client_entry_id" }), sent, IGNORE, true)),
      );
    },
    patchCustomFood(row, expectedVersion) {
      return writeCustomFood(row, (sent) => {
        // Mutable body: everything except identity and created_at.
        const { id: _id, owner_id: _owner, client_entry_id: _client, created_at: _created, ...body } = sent;
        void _id; void _owner; void _client; void _created;
        return first<CustomFoodRow>(
          send(
            "PATCH",
            "custom_foods",
            params({
              owner_id: `eq.${owner}`,
              client_entry_id: `eq.${sent.client_entry_id}`,
              ...(expectedVersion !== undefined ? { edit_version: `eq.${expectedVersion}` } : { or: casFilter(sent.edit_version, sent.updated_at) }),
            }),
            body,
            REP,
            true,
          ),
        );
      });
    },
    getCustomFood(clientId) {
      return first<CustomFoodRow>(
        send("GET", "custom_foods", params({ owner_id: `eq.${owner}`, client_entry_id: `eq.${clientId}`, limit: "1" }), undefined, null, true),
      );
    },
    getCustomFoodsByIds(ids) {
      if (!ids.length) return Promise.resolve([]);
      return send("GET", "custom_foods", params({ owner_id: `eq.${owner}`, id: `in.(${ids.join(",")})` }), undefined, null, true) as Promise<CustomFoodRow[]>;
    },
    insertEntry(row) {
      return first<EntryRow>(send("POST", "diary_entries", params({ on_conflict: "owner_id,client_entry_id" }), row, IGNORE, true));
    },
    patchEntry(row, expectedVersion) {
      // ONLY the columns the immutable-snapshot trigger allows to change.
      const body = {
        grams: row.grams,
        meal: row.meal,
        added_at: row.added_at,
        updated_at: row.updated_at,
        edit_version: row.edit_version,
        deleted_at: row.deleted_at,
      };
      return first<EntryRow>(
        send(
          "PATCH",
          "diary_entries",
          params({
            owner_id: `eq.${owner}`,
            client_entry_id: `eq.${row.client_entry_id}`,
            // A row that is on another day is not this entry: never "move" it (immutable).
            diary_day_id: `eq.${row.diary_day_id}`,
            ...(expectedVersion !== undefined ? { edit_version: `eq.${expectedVersion}` } : { or: casFilter(row.edit_version, row.updated_at) }),
          }),
          body,
          REP,
          true,
        ),
      );
    },
    getEntry(clientEntryId) {
      return first<EntryRow>(
        send("GET", "diary_entries", params({ owner_id: `eq.${owner}`, client_entry_id: `eq.${clientEntryId}`, limit: "1" }), undefined, null, true),
      );
    },
    pull(table: SyncTable, request: PullRequest) {
      const query = params({ owner_id: `eq.${owner}`, order: "updated_at.asc,id.asc", limit: String(request.limit) });
      if (request.after) query.set("or", keysetFilter(request.after));
      else if (request.from) query.set("updated_at", `gte.${request.from}`);
      return send("GET", table, query, undefined, null, true) as Promise<never>;
    },
    getMigration(clientMigrationId) {
      return first<GuestMigrationRow>(
        send("GET", "guest_migrations", params({ user_id: `eq.${owner}`, client_migration_id: `eq.${clientMigrationId}`, limit: "1" }), undefined, null, true),
      );
    },
    insertMigration(clientMigrationId) {
      const row: GuestMigrationRow = {
        user_id: owner,
        client_migration_id: clientMigrationId,
        status: "pending",
        imported_counts: null,
        completed_at: null,
      };
      return first<GuestMigrationRow>(send("POST", "guest_migrations", params({ on_conflict: "user_id,client_migration_id" }), row, IGNORE, true));
    },
    completeMigration(clientMigrationId, counts, completedAt) {
      return first<GuestMigrationRow>(
        send(
          "PATCH",
          "guest_migrations",
          params({ user_id: `eq.${owner}`, client_migration_id: `eq.${clientMigrationId}` }),
          { status: "completed", imported_counts: counts, completed_at: completedAt },
          REP,
          true,
        ),
      );
    },
  };
}
