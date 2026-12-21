/** Shadow foods · the pull, the two status writes and the optimistic store updates (ticket S3).
 *
 *  Pure logic over an INJECTED client (`{ rest, ownerId }`, the same authenticated PostgREST call the account documents
 *  use, `createSyncClient(...).rest`), so a test supplies a fake and no network is ever touched by the module itself.
 *
 *  Every request names the owner (`owner_id=eq.<uid>`) on top of row-level security, and only ever touches its own rows.
 *  Writes are status-only: `status` is the one column a suggestion changes after it is created. */

import { SyncError, isUuid, type RestRequest } from "../sync";
import { addDays, getDayCutoffHour, localDateKey } from "../dates";
import { t } from "../../i18n";
import { type ShadowFoodStore } from "./store";
import {
  SHADOW_FOOD_SOURCE,
  SHADOW_FOOD_TABLE,
  shadowFoodFromRow,
  type ShadowFood,
  type ShadowFoodRow,
  type ShadowFoodStatus,
} from "./types";

export interface ShadowFoodClient {
  rest: RestRequest;
  /** The signed-in account. Every request filters on it. */
  ownerId: string;
}

export interface ShadowFoodWindow {
  /** Inclusive local day keys (YYYY-MM-DD). */
  fromDay: string;
  toDay: string;
}

/** Today − 1 … today + 1 in LOCAL days (Mike's day-key convention: no UTC slicing; the day-cutoff hour applies). */
export function suggestionWindow(now: Date = new Date(), cutoffHour: number = getDayCutoffHour()): ShadowFoodWindow {
  const today = localDateKey(now, cutoffHour);
  return { fromDay: addDays(today, -1), toDay: addDays(today, 1) };
}

/** The account's PENDING suggestions for the window, oldest first. Only `source = blood-buddy` rows are returned, and
 *  each one is re-checked on the way in (a row that does not map to a usable suggestion is dropped, never shown). */
export async function pullPendingSuggestions(client: ShadowFoodClient, window: ShadowFoodWindow): Promise<ShadowFood[]> {
  const query = new URLSearchParams({
    owner_id: `eq.${client.ownerId}`,
    source: `eq.${SHADOW_FOOD_SOURCE}`,
    status: "eq.pending",
    and: `(for_date.gte.${window.fromDay},for_date.lte.${window.toDay})`,
    order: "created_at.asc,food_name.asc",
    limit: "500",
  });
  const rows = await client.rest("GET", SHADOW_FOOD_TABLE, query, undefined, null);
  const out: ShadowFood[] = [];
  for (const raw of rows) {
    const food = shadowFoodFromRow(raw as ShadowFoodRow);
    if (!food || food.status !== "pending") continue;
    if (food.forDate < window.fromDay || food.forDate > window.toDay) continue;
    out.push(food);
  }
  return out;
}

export interface ShadowFoodService {
  /** Pull the window and replace the store's rows. Rejects (and keeps the rows shown) when the pull fails. */
  refresh(): Promise<void>;
  /** Mark a suggestion added. The row leaves the store at once; a failed write puts it back and rejects. A write that matches
   *  no row (gone, or not this account's) resolves and the row stays off the list. */
  markAdded(id: string): Promise<void>;
  /** Dismiss a suggestion. Same optimistic update and rollback as `markAdded`. */
  dismiss(id: string): Promise<void>;
  /** Stop: later results are dropped and later calls do nothing. The store itself is cleared by the caller. */
  dispose(): void;
}

export interface ShadowFoodServiceOptions {
  client: ShadowFoodClient;
  store: ShadowFoodStore;
  now?: () => Date;
  cutoffHour?: () => number;
}

export function createShadowFoodService(options: ShadowFoodServiceOptions): ShadowFoodService {
  const { client, store } = options;
  const now = options.now ?? (() => new Date());
  const cutoffHour = options.cutoffHour ?? (() => getDayCutoffHour());
  let disposed = false;
  /** Bumped by dispose(): results that come back after it are dropped. */
  let generation = 0;
  /** The newest refresh wins; an older one that finishes later is dropped. */
  let refreshTicket = 0;
  /** Local writes are numbered when they START. `touched` holds the number of the latest write per row. */
  let mutationSeq = 0;
  const touched = new Map<string, number>();
  /** Writes still on the wire, per row. A pull that began while one was in flight may have read the row's old state. */
  const inFlight = new Map<string, number>();
  const release = (id: string): void => {
    const left = (inFlight.get(id) ?? 0) - 1;
    if (left > 0) inFlight.set(id, left);
    else inFlight.delete(id);
  };

  async function refresh(): Promise<void> {
    if (disposed) return;
    const ticket = (refreshTicket += 1);
    const gen = generation;
    const startSeq = mutationSeq;
    const writingAtStart = new Set(inFlight.keys());
    store.setLoading(true);
    let fetched: ShadowFood[];
    try {
      fetched = await pullPendingSuggestions(client, suggestionWindow(now(), cutoffHour()));
    } catch (error) {
      if (!disposed && gen === generation && ticket === refreshTicket) store.setLoading(false);
      throw error;
    }
    if (disposed || gen !== generation || ticket !== refreshTicket) return;
    // A row this device wrote (or was writing) since this refresh began keeps its local state: the pull may have read the
    // row before the PATCH landed. Covers a write still in flight, one that finished after the pull began, and one that was
    // in flight when the pull began (it may have landed since). Everything else takes the server's state.
    const guarded = (id: string): boolean =>
      writingAtStart.has(id) || inFlight.has(id) || (touched.get(id) ?? 0) > startSeq;
    const keep = store.getSnapshot().rows.filter((row) => guarded(row.id));
    const incoming = fetched.filter((row) => !guarded(row.id));
    store.setRows([...incoming, ...keep]);
    store.setLoading(false);
  }

  async function change(id: string, status: Exclude<ShadowFoodStatus, "pending">): Promise<void> {
    if (disposed) return;
    if (!isUuid(id)) throw new SyncError("client", t("That suggestion has no valid id."));
    const gen = generation;
    mutationSeq += 1;
    touched.set(id, mutationSeq);
    inFlight.set(id, (inFlight.get(id) ?? 0) + 1);
    const removed = store.removeRow(id); // optimistic: the suggestion leaves the list at once
    let rows: unknown[];
    try {
      rows = await client.rest(
        "PATCH",
        SHADOW_FOOD_TABLE,
        new URLSearchParams({ owner_id: `eq.${client.ownerId}`, id: `eq.${id}` }),
        { status },
        "return=representation",
      );
    } catch (error) {
      // The write did not happen: put the row back, unless the store was cleared or a newer state came in.
      const stillGone = !store.getSnapshot().rows.some((row) => row.id === id);
      if (removed && stillGone && !disposed && gen === generation) store.putRow(removed);
      throw error;
    } finally {
      release(id);
    }
    // Zero rows: the suggestion is gone or is not this account's. It stays off the list and nothing is rolled back.
    if (rows.length === 0 && !disposed && gen === generation) store.removeRow(id);
  }

  return {
    refresh,
    markAdded: (id) => change(id, "added"),
    dismiss: (id) => change(id, "dismissed"),
    dispose() {
      disposed = true;
      generation += 1;
    },
  };
}
