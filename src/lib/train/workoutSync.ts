/** Opt-in copy of the person's workouts, routines and custom exercises in their account
 *  (tables: supabase/migrations/20261222010000_workout_sync.sql).
 *
 *  The device stays the source of truth and the switch starts OFF. While it is off, or nobody is signed in, this makes
 *  no request at all. While it is on:
 *    - one run = read the switch, pull what changed, merge it, push what is newer here;
 *    - a removal is only sent when the person removed the item in Mike (a session's `deletedAt`, or a routine that went
 *      away while the app was open). An item that is merely missing (an unreadable or replaced store) is fetched back;
 *    - when two devices changed the same item, the later change wins;
 *    - items another account on this device already saved are never sent to this one;
 *    - workouts that came from Apple Health are never sent.
 *  Turning it off deletes the account copy (a database trigger does it) after one last pull, so nothing that was only
 *  in the account is lost.
 */
import { hashValue } from "../hash";
import type { RestRequest } from "../sync/client";
import { SyncError, toSyncError, type KeyValueStore } from "../sync";
import type { CustomPlan } from "./plans";
import type { Exercise, WorkoutSession } from "./types";
import { isCustomExercise, registerCustomExercises, type Training } from "./workout";
import { isDay, isPlanBody, isRecord, isSessionBody, type WorkoutItemKind, type WorkoutItemRow } from "./workoutItems";

export const WORKOUT_SYNC_KEY = "mike:workout-sync:v1";
const PAGE = 500;
const PUSH_ROWS = 100;
const PUSH_BYTES = 500_000;
/** The table refuses bodies over 128 KB. Nothing the app makes comes near it. */
const MAX_BODY = 100_000;
/** Rows are stamped before they commit, so each pull looks a little further back than the last row it saw. */
const OVERLAP_MS = 5 * 60_000;
const GONE = "x";

/** What the account last held for an item: version, content fingerprint, and the item's own `updatedAt`. */
interface Saved { v: number; h: string; u: string }

export interface WorkoutSyncState {
  v: 1;
  owner: string | null;
  on: boolean;
  /** The account's `enabled_at` this baseline belongs to. */
  since: string | null;
  cursor: string | null;
  items: Record<string, Saved>;
  /** Routines and exercises removed here and not sent yet: key → when. */
  removed: Record<string, string>;
  /** Items another account on this device saved: key → that account. */
  foreign: Record<string, string>;
  at: number | null;
}

const blank = (): WorkoutSyncState => ({ v: 1, owner: null, on: false, since: null, cursor: null, items: {}, removed: {}, foreign: {}, at: null });

interface LocalItem { kind: WorkoutItemKind; id: string; date: string | null; body: object; hash: string; at: string; deletedAt: string | null }

export interface Change { kind: WorkoutItemKind; id: string; expect: string | null; body: object | null; deletedAt: string | null }

const keyOf = (kind: WorkoutItemKind, id: string) => `${kind}:${id}`;
const time = (value: string | null | undefined) => { const n = Date.parse(value ?? ""); return Number.isNaN(n) ? 0 : n; };

const hashes = new WeakMap<object, string>();
function fingerprint(body: object): string {
  let hash = hashes.get(body);
  if (!hash) { hash = hashValue(body); hashes.set(body, hash); }
  return hash;
}

/** Finished workouts, routines and custom exercises as sync items. Drafts, settings and Apple Health workouts are not. */
export function localItems(data: Pick<Training, "sessions" | "plans" | "customExercises">): Map<string, LocalItem> {
  const out = new Map<string, LocalItem>();
  for (const s of data.sessions) {
    if (!s.endedAt || s.id.startsWith("health:") || !isDay(s.date)) continue;
    out.set(keyOf("session", s.id), { kind: "session", id: s.id, date: s.date, body: s, at: s.updatedAt,
      hash: s.deletedAt ? GONE : fingerprint(s), deletedAt: s.deletedAt ?? null });
  }
  for (const p of data.plans) out.set(keyOf("routine", p.id), { kind: "routine", id: p.id, date: null, body: p, at: p.updatedAt, hash: fingerprint(p), deletedAt: null });
  for (const e of data.customExercises ?? []) out.set(keyOf("exercise", e.id), { kind: "exercise", id: e.id, date: null, body: e, at: "", hash: fingerprint(e), deletedAt: null });
  return out;
}

/* ── Reading a row back ──────────────────────────────────────────────── */

/** The account copy is only applied when the rest of Train can read it. */
function usable(row: WorkoutItemRow): boolean {
  if (row.deleted_at) return true;
  if (!isRecord(row.body) || row.body.id !== row.item_id) return false;
  return row.kind === "session" ? isSessionBody(row.body) : row.kind === "routine" ? isPlanBody(row.body) : isCustomExercise(row.body);
}

/* ── Merge (pure) ────────────────────────────────────────────────────── */

/** Compares pulled rows with this device. Updates the baseline in `state` and returns what the device should take. */
export function reconcile(data: Training, state: WorkoutSyncState, rows: Iterable<WorkoutItemRow>): Change[] {
  const locals = localItems(data);
  const changes: Change[] = [];
  for (const row of rows) {
    const key = keyOf(row.kind, row.item_id);
    const saved = state.items[key];
    if ((saved && saved.v >= row.edit_version) || !usable(row)) continue;
    delete state.foreign[key]; // the account holds it, so it is this account's
    const remote = row.deleted_at ? GONE : fingerprint(row.body);
    const local = locals.get(key);
    const here = local?.hash ?? (state.removed[key] ? GONE : null);
    let take = true;
    if (here !== null && here !== remote && here !== saved?.h) {
      const mine = local ? local.deletedAt ?? local.at : state.removed[key];
      take = time(mine) <= time(row.deleted_at ?? (row.body.updatedAt as string | undefined));
    }
    state.items[key] = { v: row.edit_version, h: remote, u: row.deleted_at ? "" : String(row.body.updatedAt ?? "") };
    if (!take) continue;
    delete state.removed[key];
    if (here !== remote) changes.push({ kind: row.kind, id: row.item_id, expect: local?.hash ?? null, body: row.deleted_at ? null : row.body, deletedAt: row.deleted_at });
  }
  return changes;
}

/** Applies pulled changes to the newest Train data. An item the person changed since the comparison keeps their change,
 *  and the next push sends it. */
export function applyChanges(data: Training, changes: readonly Change[]): Training {
  const now = localItems(data);
  const due = changes.filter(c => (now.get(keyOf(c.kind, c.id))?.hash ?? null) === c.expect);
  if (!due.length) return data;
  function merge<T extends { id: string }>(list: readonly T[], kind: WorkoutItemKind, remove: (item: T, at: string) => T | null): T[] {
    const mine = new Map(due.filter(c => c.kind === kind).map(c => [c.id, c]));
    if (!mine.size) return list as T[];
    const next = list.flatMap(item => {
      const change = mine.get(item.id);
      if (!change) return [item];
      mine.delete(item.id);
      if (change.body) return [change.body as T];
      const kept = remove(item, change.deletedAt!);
      return kept ? [kept] : [];
    });
    for (const change of mine.values()) if (change.body) next.push(change.body as T);
    return next;
  }
  const customExercises = merge<Exercise>(data.customExercises ?? [], "exercise", () => null);
  registerCustomExercises(customExercises);
  return { ...data, customExercises,
    sessions: merge<WorkoutSession>(data.sessions, "session", (s, at) => ({ ...s, deletedAt: at, updatedAt: at, editVersion: (s.editVersion ?? 0) + 1 })),
    plans: merge<CustomPlan>(data.plans, "routine", () => null) };
}

/** What the account doesn't have yet. `refetch` = something here is older or missing: pull everything again first. */
export function pending(data: Training, state: WorkoutSyncState): { rows: (WorkoutItemRow & { saved: Saved })[]; refetch: boolean } {
  const owner = state.owner!;
  const locals = localItems(data);
  const rows: (WorkoutItemRow & { saved: Saved })[] = [];
  let refetch = false;
  const add = (kind: WorkoutItemKind, id: string, date: string | null, body: object | null, deletedAt: string | null, hash: string, u: string) =>
    rows.push({ owner_id: owner, kind, item_id: id, local_date: date, body: (body ?? {}) as Record<string, unknown>,
      edit_version: (state.items[keyOf(kind, id)]?.v ?? 0) + 1, deleted_at: deletedAt, saved: { v: 0, h: hash, u } });

  for (const [key, item] of locals) {
    if (!item.deletedAt) delete state.removed[key]; // removed, then undone
    const saved = state.items[key];
    if ((state.foreign[key] ?? owner) !== owner || saved?.h === item.hash || (!saved && item.deletedAt)) continue;
    if (saved && time(item.at) < time(saved.u)) { delete state.items[key]; refetch = true; continue; }
    if (item.deletedAt) add(item.kind, item.id, item.date, null, item.deletedAt, GONE, "");
    else if (JSON.stringify(item.body).length <= MAX_BODY) add(item.kind, item.id, item.date, item.body, null, item.hash, item.at);
  }
  for (const [key, saved] of Object.entries(state.items)) {
    if (locals.has(key)) continue;
    if (saved.h === GONE) { delete state.removed[key]; continue; }
    const at = state.removed[key];
    if (!at) { delete state.items[key]; refetch = true; continue; }
    const split = key.indexOf(":");
    add(key.slice(0, split) as WorkoutItemKind, key.slice(split + 1), null, null, at, GONE, "");
  }
  return { rows, refetch };
}

/* ── Controller ──────────────────────────────────────────────────────── */

export type WorkoutSyncPhase = "off" | "syncing" | "synced" | "waiting" | "unavailable";
export interface WorkoutSyncView {
  /** Signed in to an account that can hold workouts. */
  available: boolean;
  on: boolean;
  phase: WorkoutSyncPhase;
  /** A switch change is on its way. */
  busy: boolean;
  /** The last switch change that didn't reach the account. After a failed "off" the copy is still there. */
  failed: "on" | "off" | null;
}

export interface WorkoutSyncOptions {
  store: KeyValueStore;
  read(): Training;
  /** Must save to the device before it returns: the baseline is written right after. Throws when it can't. */
  apply(merge: (data: Training) => Training): void;
  now?: () => number;
}

export function isMissingTable(error: SyncError): boolean {
  return error.kind === "client" && (error.status === 404 || error.code === "42P01" || (error.code?.startsWith("PGRST2") ?? false));
}

export function createWorkoutSync(options: WorkoutSyncOptions) {
  const now = options.now ?? Date.now;
  let state = load();
  let account: { id: string; rest: RestRequest } | null = null;
  let phase: WorkoutSyncPhase = "off";
  let busy = false;
  let failed: "on" | "off" | null = null;
  let current: Promise<void> | null = null;
  let again = false;
  /** Bumped when the device was erased or the account changed: a run from before must not write any more. */
  let era = 0;
  const listeners = new Set<() => void>();
  let view = build();

  function load(): WorkoutSyncState {
    try {
      const value = JSON.parse(options.store.getItem(WORKOUT_SYNC_KEY) ?? "null") as Partial<WorkoutSyncState> | null;
      if (value?.v === 1 && isRecord(value.items)) return { ...blank(), ...value };
    } catch { /* unreadable: off, and the next switch-on starts from the account */ }
    return blank();
  }
  function save() {
    try { options.store.setItem(WORKOUT_SYNC_KEY, JSON.stringify(state)); }
    catch { /* full: a run without a saved baseline is only slower next time */ }
  }
  function active() { return !!account && state.on && state.owner === account.id; }
  function build(): WorkoutSyncView {
    return { available: !!account, on: active(), phase: active() ? phase : phase === "unavailable" && account ? phase : "off", busy, failed };
  }
  function changed() { view = build(); for (const listener of [...listeners]) listener(); }

  /** Remembers whose items these were, and forgets everything else about the period. */
  function close() {
    if (state.owner) for (const key of Object.keys(state.items)) state.foreign[key] = state.owner;
    state = { ...blank(), foreign: state.foreign };
    save();
  }

  async function pull(rest: RestRequest, owner: string): Promise<Map<string, WorkoutItemRow>> {
    const rows = new Map<string, WorkoutItemRow>();
    let from = state.cursor ? new Date(time(state.cursor) - OVERLAP_MS).toISOString() : null;
    for (;;) {
      const page = await rest("GET", "workout_items", new URLSearchParams({
        select: "owner_id,kind,item_id,local_date,body,edit_version,updated_at,deleted_at", owner_id: `eq.${owner}`,
        ...(from ? { updated_at: `gte.${from}` } : {}), order: "updated_at.asc", limit: String(PAGE),
      }), undefined, null) as WorkoutItemRow[];
      for (const row of page) rows.set(keyOf(row.kind, row.item_id), row);
      const last = page.at(-1)?.updated_at ?? null;
      if (page.length < PAGE || !last || last === from) return rows;
      from = last;
    }
  }

  async function push(rest: RestRequest, rows: (WorkoutItemRow & { saved: Saved })[], mine: () => boolean): Promise<boolean> {
    let accepted: Set<string>;
    try {
      const answer = await rest("POST", "workout_items", new URLSearchParams({ on_conflict: "owner_id,kind,item_id", select: "kind,item_id" }),
        rows.map(({ saved: _saved, ...row }) => row), "resolution=merge-duplicates,return=representation") as WorkoutItemRow[];
      accepted = new Set(answer.map(r => keyOf(r.kind, r.item_id)));
    } catch (caught) {
      const error = toSyncError(caught);
      if (error.kind !== "client" || isMissingTable(error)) throw error;
      // One row the account can't store must not hold back the others.
      if (rows.length === 1) return true;
      const half = rows.length >> 1;
      const first = await push(rest, rows.slice(0, half), mine);
      return (await push(rest, rows.slice(half), mine)) && first;
    }
    if (!mine()) return true;
    for (const row of rows) {
      const key = keyOf(row.kind, row.item_id);
      if (!accepted.has(key)) continue;
      state.items[key] = { ...row.saved, v: row.edit_version };
      delete state.foreign[key];
      if (row.deleted_at) delete state.removed[key];
    }
    save();
    return accepted.size === rows.length;
  }

  async function once(pullOnly = false): Promise<void> {
    const mineEra = era;
    const mine = () => era === mineEra;
    const { id: owner, rest } = account!;
    const [flag] = await rest("GET", "workout_sync", new URLSearchParams({ select: "enabled,enabled_at", owner_id: `eq.${owner}`, limit: "1" }), undefined, null) as
      { enabled: boolean; enabled_at: string | null }[];
    if (!mine()) return;
    if (!flag?.enabled) return close(); // turned off on another device
    if (state.since !== flag.enabled_at) Object.assign(state, { since: flag.enabled_at, items: {}, removed: {}, cursor: null });

    for (let pass = 0; pass < 2; pass++) {
      const rows = await pull(rest, owner);
      if (!mine()) return;
      const changes = reconcile(options.read(), state, rows.values());
      if (changes.length) options.apply(data => applyChanges(data, changes));
      for (const row of rows.values()) if (time(row.updated_at) > time(state.cursor)) state.cursor = row.updated_at!;
      save();
      if (pullOnly) return;

      const { rows: due, refetch } = pending(options.read(), state);
      let complete = !refetch;
      while (due.length) {
        let bytes = 0, count = 0;
        while (count < due.length && count < PUSH_ROWS && (count === 0 || bytes < PUSH_BYTES)) bytes += JSON.stringify(due[count++].body).length;
        complete = (await push(rest, due.splice(0, count), mine)) && complete;
        if (!mine()) return;
      }
      if (complete) break;
      state.cursor = null; // the account knows something this device doesn't: read all of it, once
    }
    state.at = now();
    save();
  }

  function run(): Promise<void> {
    if (!active()) return Promise.resolve();
    if (current) { again = true; return current; }
    phase = "syncing"; changed();
    current = (async () => {
      const started = era;
      try {
        do { again = false; await once(); } while (again && era === started && active());
        if (era === started) phase = "synced";
      } catch (error) {
        if (era === started) {
          state = load(); // the baseline may be ahead of what was applied
          phase = isMissingTable(toSyncError(error)) ? "unavailable" : "waiting";
        }
      } finally {
        current = null;
        changed();
        if (again) { again = false; void run(); } // asked for by an account that signed in meanwhile
      }
    })();
    return current;
  }

  const setFlag = (enabled: boolean) => account!.rest("POST", "workout_sync", new URLSearchParams({ on_conflict: "owner_id" }),
    { owner_id: account!.id, enabled }, "resolution=merge-duplicates,return=representation");

  return {
    view: () => view,
    enabledFor: (owner: string | null) => active() && account?.id === owner,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },

    /** Null when nobody is signed in to a cloud account. */
    setAccount(next: { id: string; rest: RestRequest } | null) {
      if (account?.id !== next?.id) { era++; phase = "off"; failed = null; }
      account = next;
      changed();
    },

    /** Notices routines and exercises the person removes. Works signed out too: it is sent after the next sign-in. */
    observe(before: Training, after: Training) {
      if (!state.on || (before.plans === after.plans && before.customExercises === after.customExercises)) return;
      const have = localItems(after);
      const at = new Date(now()).toISOString();
      let noted = false;
      for (const [key, item] of localItems(before)) {
        if (item.kind === "session" || have.has(key) || !state.items[key] || state.items[key].h === GONE) continue;
        state.removed[key] = at;
        noted = true;
      }
      if (noted) save();
    },

    run,

    async turnOn(): Promise<void> {
      if (!account || busy || active()) return;
      const { id } = account;
      const started = era;
      busy = true; failed = null; changed();
      try {
        await setFlag(true);
        if (era !== started) return;
        if (state.owner && state.owner !== id) close();
        for (const [key, owner] of Object.entries(state.foreign)) if (owner === id) delete state.foreign[key];
        Object.assign(state, { owner: id, on: true });
        save();
      } catch (error) {
        if (era === started) {
          if (isMissingTable(toSyncError(error))) phase = "unavailable";
          else failed = "on";
        }
        return;
      } finally { busy = false; changed(); }
      await run();
    },

    /** Resolves true once the account copy is gone. */
    async turnOff(): Promise<boolean> {
      if (!active() || busy) return false;
      const started = era;
      busy = true; failed = null; changed();
      try {
        await current;
        if (era === started && active()) await once(true); // keep anything that is only in the account
        if (era === started && active()) {
          await setFlag(false);
          close();
        }
        phase = "off";
        return true;
      } catch {
        if (era === started) { state = load(); failed = "off"; }
        return false;
      } finally { busy = false; changed(); }
    },

    /** The device was erased: start from what storage holds now. */
    reset() { era++; state = load(); phase = "off"; changed(); },
  };
}

export type WorkoutSync = ReturnType<typeof createWorkoutSync>;
