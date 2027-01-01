import { isLabelRegion } from "../labelRegion";
/** Sync wiring · adapter between the app's local diary and the sync core (S-02).
 *
 *  The local diary has no `edit_version`, no tombstones and no snapshot, and
 *  it hard-deletes. Rather than change that format (it is shared with the
 *  iPhone app), the sync side keeps its OWN per-owner ledger — the SHADOW — of
 *  what it last knew about every entry and custom food:
 *
 *      local state ──diff vs shadow──▶ SyncEntry / SyncCustomFood ──▶ outbox
 *      remote batch ──merge vs shadow──▶ local diary + custom foods (+ shadow)
 *
 *  Everything here is PURE or storage-backed; no React, no network.
 *
 *  RULES THE DIFF FOLLOWS
 *   - add             → editVersion 1.
 *   - grams/meal/addedAt change → editVersion + 1 (the only columns the server lets change).
 *   - delete          → soft delete: tombstone, editVersion + 1. Never a hard delete.
 *   - undo of delete  → restore: live again, editVersion + 1 (beats the tombstone).
 *   - food/date/name changed on the SAME local id → the old row is tombstoned and a NEW
 *     `clientEntryId` (`<localId>~<time>`) carries the entry on (snapshots are immutable).
 *   - Removals are only ever inferred from a prev→next TRANSITION of this tab's own state
 *     (or from a fresh read of disk at start-up), never from "this tab's copy lacks a row
 *     that the shadow has": a stale tab must not tombstone another tab's food.
 *   - Entries the account must never receive (the local diary was claimed by ANOTHER
 *     account) are flagged `localOnly` and are never enqueued, edited or tombstoned.
 *   - PROVENANCE (S-02-R3): rows known to belong to ANOTHER account (`shadow.foreign`, carried across
 *     sign-outs inside the last-synced snapshot) are flagged `localOnly` for this account.
 *   - SIGNED-OUT CHANGES (S-02-R3): what the device did while the account was signed out is NOT
 *     inferred from "this row is missing". The provider records an explicit, owner-scoped JOURNAL
 *     (`recordSignedOutChange`); on re-sign-in `planSignedOutCarry` turns it (and positive evidence:
 *     a row that differs, a row that is new) into CARRY MARKS. A mark is a compare-and-set against the
 *     edit_version the account last confirmed: the controller reads the server row first and only
 *     sends the change when the server has not moved on; otherwise the server copy wins locally and the
 *     local copy is kept as a conflict record (see `settleCarried` in controller.ts).
 *
 *  REMOTE MERGE follows §8.3 through `mergeEntry` / `mergeCustomFood`: higher edit_version
 *  wins; at the same version the remote (server) row wins (no clock decides, R6-SYNC), and a remote row that
 *  cannot be resolved to a food this device knows is kept through a hidden quick-macro
 *  custom food built from the row's own per-100 g snapshot — food is never dropped.
 *
 *  CRASH ORDER: an op is enqueued BEFORE the shadow records it (a crash in between just
 *  re-enqueues on the next start, which coalesces); a remote batch is written to the local
 *  store BEFORE the shadow records it (the cursor has not moved, so the pull replays). */

import type { CustomFood, DiaryEntry } from "../storage";
import { sanitizeUncookedServing } from "../cookedWeight";
import { agentMarkerFromSnapshot, isAgentSnapshot } from "../agentSource";
import { GRAMS_UNIT, loggedAmountOf, rescaleLoggedAmount, type LoggedAmount } from "../loggedAmount";
import type { Food } from "../../data/foodTypes";
import { clearDocumentsDeviceState, clearDocumentsSession, retainDocumentsBaseline } from "./documents";
import { mergeCustomFood, mergeEntry, sameAmounts, type Overridden } from "./merge";
import type { KeyValueStore } from "./outbox";
import { createOutbox, outboxStorageKey, setAsideStorageKey } from "./outbox";
import type { RemoteBatch } from "./engine";
import {
  CUSTOM_FOOD_COLUMNS,
  packServingsSnapshot,
  parseTime,
  sameInstant,
  toIso,
  unpackFoodId,
  type CustomNutrientKey,
  type FoodRefType,
  type FoodSource,
  type MealSlot,
  type NutrientMap,
  type SyncCustomFood,
  type SyncEntry,
} from "./types";

/* ------------------------------------------------------------------ shapes */

export interface LocalSnapshot {
  diary: DiaryEntry[];
  customFoods: CustomFood[];
}

export type FoodLookup = (id: string) => Food | undefined;

export interface AdapterContext {
  /** Builds a food lookup over the given custom foods (the real one is `getFoodResolver`). */
  lookupFor: (customFoods: CustomFood[]) => FoodLookup;
  now: number;
  /** S-02-R4 (privacy): who may a row this shadow has never seen be sent for? `userId` = the signed-in account,
   *  `ownerOf` = the device's row-owner registry. Only a row stamped with `userId` is admitted (a row created while signed in,
   *  pulled from the account, or handed over by the person's explicit "Add"). A row stamped with ANOTHER account is never
   *  admitted, and neither is an UNOWNED row: that is guest data, which no path hands to an account silently (R5-D1LEGACY).
   *  Absent = no gate (core tests, pure callers). */
  owners?: { userId: string; ownerOf: (key: string) => string | null };
}

/** Rows this account may enqueue. A refused row is marked local-only (and foreign when its owner is known). */
function admitted(shadow: ShadowState, ctx: AdapterContext, key: string): boolean {
  const owners = ctx.owners;
  if (!owners) return true;
  const owner = owners.ownerOf(key);
  if (owner === owners.userId) return true;
  shadow.localOnly[key] = true;
  if (owner) shadow.foreign = { ...(shadow.foreign ?? {}), [key]: owner };
  return false;
}

/* ------------------------------------------------------------------ row owners (S-02-R4) */

/** Device-level registry: which account CREATED (or pulled) each local row. Stamped at creation while signed in and on
 *  every pull, so privacy never depends on a sign-out having happened (a killed tab writes no provenance). Rows that
 *  were never stamped are guest rows: unowned until the person adds them to an account (R5-D1LEGACY). Holds only account ids
 *  and row ids: no token, no content. One slot per device, shared by every tab. */
export const ROW_OWNERS_KEY = "mike:sync:row-owners:v1";

interface RowOwnersDoc {
  version: 1;
  users: string[];
  rows: Record<string, number>;
}

export interface RowOwners {
  /** The account a row was created / pulled under, or null (unowned guest row). */
  ownerOf(key: string): string | null;
  /** Stamp rows with `userId`. Never re-assigns a row that already has an owner. */
  stamp(userId: string, keys: readonly string[]): void;
  /** The subset of `keys` nobody owns (one read of the registry, not one per key). */
  unowned(keys: readonly string[]): string[];
  /** The subset of `keys` stamped with `userId` (one read of the registry). */
  ownedBy(userId: string, keys: readonly string[]): Set<string>;
}

export function createRowOwners(store: KeyValueStore, fallback?: KeyValueStore | null): RowOwners {
  let memory: RowOwnersDoc = { version: 1, users: [], rows: {} };
  function read(): RowOwnersDoc {
    for (const source of [store, fallback ?? null]) {
      if (!source) continue;
      try {
        const raw = source.getItem(ROW_OWNERS_KEY);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Partial<RowOwnersDoc> | null;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.users) && parsed.rows && typeof parsed.rows === "object") {
          memory = parsed as RowOwnersDoc;
          return memory;
        }
      } catch {
        // unreadable: fall through to memory
      }
    }
    return memory;
  }
  return {
    ownerOf(key) {
      const doc = read();
      const index = doc.rows[key];
      return typeof index === "number" ? doc.users[index] ?? null : null;
    },
    unowned(keys) {
      const doc = read();
      return keys.filter((key) => typeof doc.rows[key] !== "number");
    },
    ownedBy(userId, keys) {
      const doc = read();
      const index = doc.users.indexOf(userId);
      return new Set(index < 0 ? [] : keys.filter((key) => doc.rows[key] === index));
    },
    stamp(userId, keys) {
      if (!keys.length) return;
      const doc = clone(read());
      let index = doc.users.indexOf(userId);
      if (index < 0) {
        doc.users.push(userId);
        index = doc.users.length - 1;
      }
      let changed = false;
      for (const key of keys) {
        if (doc.rows[key] !== undefined) continue;
        doc.rows[key] = index;
        changed = true;
      }
      if (!changed) return;
      memory = doc;
      const body = JSON.stringify(doc);
      for (const target of [store, fallback ?? null]) {
        if (!target) continue;
        try {
          target.setItem(ROW_OWNERS_KEY, body);
          return;
        } catch {
          // try the fallback store; memory still holds it
        }
      }
    },
  };
}

/* ------------------------------------------------------------------ creation-time stamp (R6-SYNC) */

/** R6-SYNC: a row made while an account is signed in is stamped to that account AT CREATION, in the same synchronous step
 *  that writes it, by the app (`AppStateContext`). That is what protects a row whose tab dies before sync ever sees it: it
 *  already carries its owner. Nothing else assigns an unowned row to an account (R5D1LT-1): the S-02-R5 device-session record
 *  `mike:sync:session-owner:v1`, which stamped unowned rows to "the account whose session this was" on the next start, is
 *  gone, because that is an inference about guest data. Only the creation stamp (the session's own new row) and the person's
 *  Add on the legacy sheet give a row an owner. Never re-assigns a row that already has one. */
export function stampCreatedRows(
  userId: string,
  created: { entryIds?: readonly string[]; customFoodIds?: readonly string[] },
  stores: Array<KeyValueStore | null | undefined>,
): void {
  const keys = [
    ...(created.entryIds ?? []).map((id) => `entry:${id}`),
    ...(created.customFoodIds ?? []).filter((id) => !isSnapshotFoodId(id)).map((id) => `custom:${id}`),
  ];
  if (!keys.length) return;
  const [store, fallback] = stores;
  const target = store ?? fallback ?? null;
  if (!target) return;
  createRowOwners(target, store ? fallback ?? null : null).stamp(userId, keys);
}

/** The retired device-session record (see `stampCreatedRows`). It is never written or read any more; sign-out, account
 *  deletion and every controller start remove a copy an older build left behind. */
export const SESSION_OWNER_KEY = "mike:sync:session-owner:v1";

export function clearLegacySessionOwner(stores: Array<KeyValueStore | null | undefined>): void {
  for (const store of stores) {
    if (!store) continue;
    try {
      if (store.getItem(SESSION_OWNER_KEY) !== null) store.removeItem(SESSION_OWNER_KEY);
    } catch {
      // best effort
    }
  }
}

/** The account's session is over (sign-out, deletion, the app seen signed out): the retired record and the documents-session
 *  marker (`DOC_SESSION_KEY`, a refusal marker only) go. */
export function clearSessionOwner(stores: Array<KeyValueStore | null | undefined>): void {
  clearLegacySessionOwner(stores);
  for (const store of stores) clearDocumentsSession(store);
}

/** What the sync side last knew about one entry (the immutable snapshot is NOT stored: it is
 *  rebuilt from the food when an op needs it, which keeps this ledger small). */
export interface ShadowEntry {
  localId: string;
  clientEntryId: string;
  /** The app's local food id (what `DiaryEntry.foodId` holds). */
  foodId: string;
  date: string;
  refType: FoodRefType;
  customFoodClientId: string | null;
  name: string;
  qualifier: string | null;
  source: FoodSource;
  fdcId: number | null;
  grams: number;
  meal: MealSlot;
  addedAt: string;
  updatedAt: string;
  editVersion: number;
  deletedAt: string | null;
}

export interface ShadowState {
  version: 1;
  /** clientEntryId → record (tombstones are kept). */
  entries: Record<string, ShadowEntry>;
  customs: Record<string, SyncCustomFood>;
  /** local diary id → clientEntryId, only where they differ. */
  byLocalId: Record<string, string>;
  /** `entry:<localId>` / `custom:<id>` that never reach this account. */
  localOnly: Record<string, true>;
  /** Provenance (S-02-R3): `entry:<localId>` / `custom:<id>` → the account it was created under / synced from,
   *  for rows that belong to a DIFFERENT account than this shadow's. Never pushed to this account. */
  foreign?: Record<string, string>;
  /** Signed-out changes waiting for their compare-and-set check (S-02-R3). Keyed by clientEntryId / custom id. */
  carry?: { entries: Record<string, CarryMark<ShadowEntry>>; customs: Record<string, CarryMark<SyncCustomFood>> };
  /** Local copies that lost to a newer change from another device, kept inert (most recent 50). */
  conflicts?: ConflictRecord[];
}

/** One signed-out edit or removal, not yet sent: `next` is what the row becomes once the server confirms it has
 *  not moved past `base` (the edit_version the account last held). `madeAt` is when the user made the change
 *  (journal) or, when the device did not record it, the sign-out time — never the re-sign-in time. */
export interface CarryMark<T> {
  kind: "edit" | "remove";
  base: number;
  madeAt: number;
  next: T;
}

export interface ConflictRecord {
  kind: "entry" | "custom_food";
  id: string;
  name: string;
  date?: string;
  grams?: number;
  meal?: string;
  madeAt: string;
  localVersion: number;
  remoteVersion: number;
  /** S-02-R5: the lost local change was a removal (the row is still there). Absent otherwise. */
  deleted?: true;
  /** R6-SYNC: this is NOT a local change that lost: it is another device's value that this device's winning edit replaced
   *  (kept so the older value is never silently gone). `deleted` then means that value was a removal. Absent otherwise. */
  replaced?: true;
}

export function emptyShadow(): ShadowState {
  return { version: 1, entries: {}, customs: {}, byLocalId: {}, localOnly: {} };
}

export interface LocalChanges {
  entries: SyncEntry[];
  customFoods: SyncCustomFood[];
}

/** Ids of custom foods built from a pulled entry's own snapshot. They are hidden helpers,
 *  never synced as custom foods. */
const SNAP_PREFIX = "snap-";
export const isSnapshotFoodId = (id: string): boolean => id.startsWith(SNAP_PREFIX);

/* ------------------------------------------------------------------ shadow storage */

export const shadowStorageKey = (ownerId: string): string => `mike:sync:shadow:v1:${ownerId}`;

export interface ShadowStore {
  read(): ShadowState;
  /** Replace the stored shadow. Returns false when storage refused it (memory keeps it). */
  write(state: ShadowState): boolean;
  clear(): void;
}

export function createShadowStore(ownerId: string, store: KeyValueStore): ShadowStore {
  const key = shadowStorageKey(ownerId);
  let memory: ShadowState | null = null;
  return {
    read() {
      try {
        const raw = store.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<ShadowState> | null;
          if (parsed && parsed.version === 1 && parsed.entries && parsed.customs) {
            memory = { ...emptyShadow(), ...parsed } as ShadowState;
            return clone(memory);
          }
        }
      } catch {
        // fall through to memory / empty
      }
      return clone(memory ?? emptyShadow());
    },
    write(state) {
      memory = clone(state);
      try {
        store.setItem(key, JSON.stringify(state));
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      memory = null;
      try {
        store.removeItem(key);
      } catch {
        // nothing to clear
      }
    },
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** R6-SYNC: the `guest_migrations` record of an Add that was not the first hand-over, kept until the service has it (ids + counts). */
export const adoptRecordKey = (ownerId: string): string => `mike:sync:adopt-record:v1:${ownerId}`;

/** Every sync key one owner has (outbox + backups + ledger, engine state, shadow). The device-level
 *  guest marker, the cross-tab lease and any quarantined `:corrupt:` copy are deliberately left. */
export function ownerSyncKeys(ownerId: string): string[] {
  const outbox = outboxStorageKey(ownerId);
  return [outbox, `${outbox}:prev`, `${outbox}:done`, setAsideStorageKey(ownerId), `mike:sync:state:v1:${ownerId}`, shadowStorageKey(ownerId), `mike:sync:docs:v1:${ownerId}`, adoptRecordKey(ownerId)];
}

/** Sign-out: forget everything sync knows about this owner. The local diary is NOT touched.
 *  (The last-synced snapshot below is NOT part of this: it is a separate, inert, device-level key.) */
function removeOwnerKeys(ownerId: string, stores: Array<KeyValueStore | null | undefined>): void {
  clearSessionOwner(stores); // the account's session is over: a later start cannot claim anything on its behalf
  for (const store of stores) {
    if (!store) continue;
    for (const key of ownerSyncKeys(ownerId)) {
      try {
        store.removeItem(key);
      } catch {
        // best effort
      }
    }
  }
}

/** Erase-this-device (account deletion): every owner key above PLUS the device-level documents state (item registry,
 *  content copies and shelf, retained baseline), which hold ids, hashes and copies of the account's recipes / goals.
 *  A plain sign-out must use `signOutOwnerSyncState`, which keeps those so the account's documents stay attributed. */
export function clearOwnerSyncState(ownerId: string, stores: Array<KeyValueStore | null | undefined>): void {
  removeOwnerKeys(ownerId, stores);
  for (const store of stores) clearDocumentsDeviceState(store);
}

/* ------------------------------------------------------------------ last-synced snapshot (S-02-R2) */

/** One device-level slot. Sign-out clears the engine's state (outbox, cursors, confirmed ledger, status,
 *  credentials) but must not make the device forget WHAT the account last held, otherwise a row edited or
 *  deleted while signed out can never be told apart from a row the account simply has (F1: the edit
 *  never reaches the account; F2: the deleted row is pulled back).
 *
 *  The snapshot is INERT: the per-row ledger (entry / custom-food id → edit_version + content the account
 *  last confirmed) tagged with its owner, plus the ids of changes that were still unconfirmed at sign-out.
 *  No token, no outbox, no cursor, no status. The SAME account signing in again gets it back as its
 *  shadow, so local differences since sign-out become ordinary edits / soft deletes; any other account
 *  (or an unreadable snapshot) discards it and gets the normal first-sign-in union. */
export const LAST_SYNCED_KEY = "mike:sync:last-synced:v1";

export interface LastSyncedSnapshot {
  version: 1;
  ownerId: string;
  savedAt: number;
  shadow: ShadowState;
  /** Entries / custom foods whose latest change was queued but not confirmed when the user signed out. */
  pending: { entries: string[]; customs: string[] };
  /** What the user did on this device since sign-out (S-02-R3). Present only once something was recorded. */
  journal?: SignedOutJournal;
}

/** One explicit signed-out action. `base` is the edit_version the account last held for the row (null = a new row). */
export interface JournalChange {
  op: "add" | "edit" | "delete";
  base: number | null;
  madeAt: number;
}

/** Keyed by the app's local id (diary entry id / custom food id). Owner-scoped: it lives inside the
 *  snapshot of the account that signed out, and goes with it. */
export interface SignedOutJournal {
  entries: Record<string, JournalChange>;
  customs: Record<string, JournalChange>;
}

function hasRows(shadow: ShadowState): boolean {
  return Object.keys(shadow.entries).length > 0 || Object.keys(shadow.customs).length > 0;
}

function ownRowKeys(shadow: ShadowState): string[] {
  const keys: string[] = [];
  for (const row of Object.values(shadow.entries)) if (!shadow.localOnly[`entry:${row.localId}`]) keys.push(`entry:${row.localId}`);
  for (const id of Object.keys(shadow.customs)) if (!isSnapshotFoodId(id) && !shadow.localOnly[`custom:${id}`]) keys.push(`custom:${id}`);
  return keys;
}

/** Row key → account, for every row this shadow knows (its own rows under `ownerId`, plus rows it already knew to be foreign). */
function ownersOf(shadow: ShadowState, ownerId: string): Record<string, string> {
  const out: Record<string, string> = { ...(shadow.foreign ?? {}) };
  for (const key of ownRowKeys(shadow)) out[key] = ownerId;
  return out;
}

/** Keep what the account last held, before the owner's sync state is cleared. Best effort; returns
 *  whether a snapshot was written. A shadow with no rows never overwrites an earlier snapshot.
 *
 *  Provenance (S-02-R3): the snapshot slot is one per device, so signing out of account B would forget that the
 *  rows of account A on this device are A's. The new snapshot therefore carries `shadow.foreign` — every row
 *  key the previous snapshot (and this shadow) knew to belong to another account. */
export function retainLastSynced(
  ownerId: string,
  store: KeyValueStore | null | undefined,
  fallback: KeyValueStore | null | undefined,
  now: number,
  shadow?: ShadowState,
): boolean {
  if (!store) return false;
  const live = clone(shadow ?? createShadowStore(ownerId, store).read());
  if (!hasRows(live)) return false;
  const previous = readLastSynced(store);
  const foreign: Record<string, string> = {};
  if (previous && previous !== "unreadable") {
    Object.assign(foreign, previous.ownerId === ownerId ? previous.shadow.foreign ?? {} : ownersOf(previous.shadow, previous.ownerId));
  }
  Object.assign(foreign, live.foreign ?? {});
  for (const key of ownRowKeys(live)) delete foreign[key];
  for (const key of Object.keys(foreign)) if (foreign[key] === ownerId) delete foreign[key];
  if (Object.keys(foreign).length) live.foreign = foreign;
  else delete live.foreign;
  const pending: LastSyncedSnapshot["pending"] = { entries: [], customs: [] };
  try {
    for (const op of createOutbox({ ownerId, store, fallback: fallback ?? null, now: () => now }).list()) {
      if (op.kind === "entry") pending.entries.push(op.payload.clientEntryId);
      else if (op.kind === "custom_food") pending.customs.push(op.payload.clientId);
    }
  } catch {
    // An unreadable outbox: the diff against the shadow still catches what differs from the last known state.
  }
  const snapshot: LastSyncedSnapshot = { version: 1, ownerId, savedAt: now, shadow: live, pending };
  try {
    store.setItem(LAST_SYNCED_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

/** Sign-out of `ownerId`: retain the inert snapshot, then forget everything else. */
export function signOutOwnerSyncState(
  ownerId: string,
  stores: Array<KeyValueStore | null | undefined>,
  now: number,
  shadow?: ShadowState,
): void {
  retainLastSynced(ownerId, stores[0], stores[1], now, shadow);
  retainDocumentsBaseline(ownerId, stores[0], now); // hashes only: the account's re-sign-in tells a signed-out delete from a missing item
  removeOwnerKeys(ownerId, stores);
}

export type RestoreStatus =
  /** The same account's snapshot is its shadow again. */
  | "restored"
  /** No snapshot on this device. */
  | "none"
  /** Another account's, unreadable, or the diary was replaced wholesale: removed, nothing carried over. */
  | "discarded"
  /** A live shadow already exists (a reload, another tab): it wins and the snapshot is dropped. */
  | "live";

export interface RestoreResult {
  status: RestoreStatus;
  pending: LastSyncedSnapshot["pending"];
  /** Rows known to belong to ANOTHER account (row key → account), read from the snapshot even when it is discarded. */
  foreign: Record<string, string>;
  /** Only for "restored": what the user did while signed out, and when the snapshot was taken. */
  journal?: SignedOutJournal;
  savedAt?: number;
}

function readLastSynced(store: KeyValueStore): LastSyncedSnapshot | "unreadable" | null {
  let raw: string | null;
  try {
    raw = store.getItem(LAST_SYNCED_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LastSyncedSnapshot> | null;
    if (
      parsed && parsed.version === 1 && typeof parsed.ownerId === "string" && parsed.shadow &&
      parsed.shadow.version === 1 && parsed.shadow.entries && parsed.shadow.customs && parsed.pending
    ) {
      return parsed as LastSyncedSnapshot;
    }
  } catch {
    // fall through
  }
  return "unreadable";
}

function dropLastSynced(store: KeyValueStore): void {
  try {
    store.removeItem(LAST_SYNCED_KEY);
  } catch {
    // best effort
  }
}

/** Sign-in of `ownerId`: turn the retained snapshot back into this account's shadow (or discard it).
 *  Call it BEFORE the first diff of the local diary and only under the bootstrap lock.
 *
 *  Never trusts the snapshot over what is on disk: when NONE of its live entries exists on this device any
 *  more (cleared site data, a backup restore, a different diary) the removals cannot be told from a
 *  replaced diary, so nothing is tombstoned: the snapshot is discarded and the account's food comes back
 *  through the normal union. */
export function restoreLastSynced(ownerId: string, store: KeyValueStore, local: LocalSnapshot): RestoreResult {
  const none: RestoreResult = { status: "none", pending: { entries: [], customs: [] }, foreign: {} };
  const snapshot = readLastSynced(store);
  if (snapshot === null) return none;
  if (snapshot === "unreadable") {
    dropLastSynced(store);
    return { ...none, status: "discarded" };
  }
  const foreign = ownersOf(snapshot.shadow, snapshot.ownerId);
  for (const key of Object.keys(foreign)) if (foreign[key] === ownerId) delete foreign[key];
  if (snapshot.ownerId !== ownerId) {
    dropLastSynced(store);
    return { ...none, status: "discarded", foreign };
  }
  let live: string | null = null;
  try {
    live = store.getItem(shadowStorageKey(ownerId));
  } catch {
    live = null;
  }
  if (live) {
    dropLastSynced(store);
    return { ...none, status: "live", foreign };
  }
  const localIds = new Set(local.diary.map((entry) => entry.id));
  const liveRows = Object.values(snapshot.shadow.entries).filter((row) => row.deletedAt == null && row.grams > 0);
  if (liveRows.length > 0 && !liveRows.some((row) => localIds.has(row.localId))) {
    dropLastSynced(store);
    return { ...none, status: "discarded", foreign };
  }
  const restoredShadow = { ...emptyShadow(), ...snapshot.shadow };
  if (!createShadowStore(ownerId, store).write(restoredShadow)) return { ...none, foreign }; // storage refused: keep the snapshot for a later try
  dropLastSynced(store);
  return {
    status: "restored",
    pending: snapshot.pending,
    foreign,
    ...(snapshot.journal ? { journal: snapshot.journal } : {}),
    savedAt: snapshot.savedAt,
  };
}

/** Rebuild the unconfirmed changes recorded at sign-out from the restored shadow (their latest state). */
export function carriedChanges(shadow: ShadowState, pending: LastSyncedSnapshot["pending"], lookup: FoodLookup): LocalChanges {
  const entries: SyncEntry[] = [];
  for (const id of new Set(pending.entries)) {
    const row = shadow.entries[id];
    if (row && !shadow.localOnly[`entry:${row.localId}`]) entries.push(shadowToSync(row, lookup));
  }
  const customFoods: SyncCustomFood[] = [];
  for (const id of new Set(pending.customs)) {
    const row = shadow.customs[id];
    if (row && !shadow.localOnly[`custom:${id}`]) customFoods.push(row);
  }
  return { entries, customFoods };
}

/** What the device did while signed out, counted against the restored shadow (nothing is mutated). */
export function countSignedOutChanges(shadow: ShadowState, local: LocalSnapshot, ctx: AdapterContext): { edited: number; removed: number; added: number } {
  const probe = clone(shadow);
  const changes = observeLocal(probe, null, local, ctx);
  let edited = 0;
  let removed = 0;
  let added = 0;
  for (const entry of changes.entries) {
    if (entry.deletedAt != null) removed += 1;
    else if (shadow.entries[entry.clientEntryId]) edited += 1;
    else added += 1;
  }
  for (const food of changes.customFoods) {
    if (food.deletedAt != null) removed += 1;
    else if (shadow.customs[food.clientId]) edited += 1;
    else added += 1;
  }
  return { edited, removed, added };
}

/* ------------------------------------------------------------------ signed-out journal + carry plan (S-02-R3) */

/** Record what the user just did while NO account is signed in (a previous account's snapshot exists). Called by
 *  the provider on every diary / custom-food transition of this tab when it has no controller. Absence of a row is
 *  recorded only here, at the moment the user removes it; a row that was never synced is simply dropped from the
 *  journal again. Returns whether anything was written. */
export function recordSignedOutChange(store: KeyValueStore | null | undefined, prev: LocalSnapshot, next: LocalSnapshot, now: number): boolean {
  if (!store) return false;
  const snapshot = readLastSynced(store);
  if (!snapshot || snapshot === "unreadable") return false;
  const shadow = snapshot.shadow;
  const journal: SignedOutJournal = { entries: { ...(snapshot.journal?.entries ?? {}) }, customs: { ...(snapshot.journal?.customs ?? {}) } };
  let touched = false;

  const note = (bucket: Record<string, JournalChange>, id: string, known: { editVersion: number; deletedAt: string | null } | undefined, gone: boolean) => {
    const live = known && known.deletedAt == null ? known : undefined;
    const existing = bucket[id];
    if (gone) {
      if (live) bucket[id] = { op: "delete", base: existing?.base ?? live.editVersion, madeAt: now };
      else delete bucket[id]; // added and removed again: nothing to tell the account
    } else if (live) {
      bucket[id] = { op: existing?.op === "add" ? "add" : "edit", base: existing?.base ?? live.editVersion, madeAt: now };
    } else {
      bucket[id] = { op: "add", base: null, madeAt: now };
    }
    touched = true;
  };

  const prevEntries = new Map(prev.diary.map((entry) => [entry.id, entry]));
  const nextEntries = new Map(next.diary.map((entry) => [entry.id, entry]));
  const entryOf = (id: string) => shadow.entries[shadow.byLocalId[id] ?? id];
  for (const [id, entry] of nextEntries) {
    if (shadow.localOnly[`entry:${id}`] || shadow.foreign?.[`entry:${id}`]) continue;
    const before = prevEntries.get(id);
    if (before && sameJson(before, entry)) continue;
    note(journal.entries, id, entryOf(id), false);
  }
  for (const id of prevEntries.keys()) {
    if (nextEntries.has(id) || shadow.localOnly[`entry:${id}`] || shadow.foreign?.[`entry:${id}`]) continue;
    note(journal.entries, id, entryOf(id), true);
  }

  const prevFoods = new Map(prev.customFoods.map((food) => [food.id, food]));
  const nextFoods = new Map(next.customFoods.map((food) => [food.id, food]));
  for (const [id, food] of nextFoods) {
    if (isSnapshotFoodId(id) || shadow.localOnly[`custom:${id}`] || shadow.foreign?.[`custom:${id}`]) continue;
    const before = prevFoods.get(id);
    if (before && sameJson(before, food)) continue;
    note(journal.customs, id, shadow.customs[id], false);
  }
  for (const id of prevFoods.keys()) {
    if (nextFoods.has(id) || isSnapshotFoodId(id) || shadow.localOnly[`custom:${id}`] || shadow.foreign?.[`custom:${id}`]) continue;
    note(journal.customs, id, shadow.customs[id], true);
  }

  if (!touched) return false;
  try {
    store.setItem(LAST_SYNCED_KEY, JSON.stringify({ ...snapshot, journal }));
    return true;
  } catch {
    return false;
  }
}

export interface SignedOutPlan {
  /** Rows that did not exist on the account: sent as inserts (insert-if-absent cannot overwrite anything). */
  adds: LocalChanges;
  counts: { edited: number; removed: number; added: number };
  /** Rows missing from the device that nothing proves were deleted: they stay on the account and come back. */
  declined: number;
}

/** What the device did while the account was signed out, as CARRY MARKS (edits, removals) and adds. Mutates
 *  `shadow` (the restored snapshot) IN PLACE: adds are committed; edits and removals stay at their base version
 *  and get a mark (they are sent only after the compare-and-set check); a removal the device cannot prove is
 *  dropped from the shadow, so the account's row is treated as unknown and comes back through the pull.
 *
 *  REMOVAL EVIDENCE — a row counts as removed when, in this order:
 *    1. it is still on the device but changed beyond what an edit can change (another food: the old row ends);
 *    2. the journal says the user deleted it;
 *    3. there is no journal at all AND most of the account's rows are still on the device (a diary that lost most of
 *       its rows is a replaced diary, not many deletes).
 *  A journal that exists but does not list the row means: the row was NOT deleted by the user. */
export function planSignedOutCarry(
  shadow: ShadowState,
  local: LocalSnapshot,
  ctx: AdapterContext,
  journal: SignedOutJournal | undefined,
  savedAt: number,
): SignedOutPlan {
  const base = clone(shadow);
  const probe = clone(shadow);
  const changes = observeLocal(probe, null, local, ctx);
  const presentEntries = new Set(local.diary.map((entry) => entry.id));
  const presentFoods = new Set(local.customFoods.map((food) => food.id));
  const survives = (live: number, kept: number) => live === 0 || kept * 2 >= live;
  const liveEntries = Object.values(base.entries).filter((row) => row.deletedAt == null && row.grams > 0 && !base.localOnly[`entry:${row.localId}`]);
  const entriesIntact = survives(liveEntries.length, liveEntries.filter((row) => presentEntries.has(row.localId)).length);
  // A handful of custom foods says nothing about whether the diary was replaced; the entries do.
  const foodsIntact = entriesIntact;

  const plan: SignedOutPlan = { adds: { entries: [], customFoods: [] }, counts: { edited: 0, removed: 0, added: 0 }, declined: 0 };
  const marks = shadow.carry ?? { entries: {}, customs: {} };
  for (const mark of Object.values(marks.entries)) plan.counts[mark.kind === "remove" ? "removed" : "edited"] += 1;
  for (const mark of Object.values(marks.customs)) plan.counts[mark.kind === "remove" ? "removed" : "edited"] += 1;

  for (const change of changes.customFoods) {
    const existing = base.customs[change.clientId];
    const next = probe.customs[change.clientId];
    if (!existing || !next) {
      if (next) {
        shadow.customs[change.clientId] = next;
        plan.adds.customFoods.push(change);
        plan.counts.added += 1;
      }
      continue;
    }
    const removal = change.deletedAt != null;
    if (removal && !(journal ? journal.customs[change.clientId]?.op === "delete" : foodsIntact) && !presentFoods.has(change.clientId)) {
      delete shadow.customs[change.clientId];
      plan.declined += 1;
      continue;
    }
    const madeAt = journal?.customs[change.clientId]?.madeAt ?? savedAt;
    (shadow.carry ??= { entries: {}, customs: {} }).customs[change.clientId] = {
      kind: removal ? "remove" : "edit",
      base: journal?.customs[change.clientId]?.base ?? existing.editVersion,
      madeAt,
      next: { ...next, updatedAt: toIso(madeAt), ...(removal ? { deletedAt: toIso(madeAt) } : {}) },
    };
    plan.counts[removal ? "removed" : "edited"] += 1;
  }

  for (const change of changes.entries) {
    const cid = change.clientEntryId;
    const existing = base.entries[cid];
    const next = probe.entries[cid];
    if (!existing || !next) {
      if (next) {
        shadow.entries[cid] = next;
        if (probe.byLocalId[next.localId] === cid) shadow.byLocalId[next.localId] = cid;
        plan.adds.entries.push(change);
        plan.counts.added += 1;
      }
      continue;
    }
    const removal = change.deletedAt != null;
    const localId = existing.localId;
    if (removal && !presentEntries.has(localId) && !(journal ? journal.entries[localId]?.op === "delete" : entriesIntact)) {
      delete shadow.entries[cid];
      if (shadow.byLocalId[localId] === cid) delete shadow.byLocalId[localId];
      plan.declined += 1;
      continue;
    }
    const entry = journal?.entries[localId];
    const madeAt = entry?.madeAt ?? savedAt;
    (shadow.carry ??= { entries: {}, customs: {} }).entries[cid] = {
      kind: removal ? "remove" : "edit",
      base: entry?.base ?? existing.editVersion,
      madeAt,
      next: { ...next, updatedAt: toIso(madeAt), ...(removal ? { deletedAt: toIso(madeAt) } : {}) },
    };
    plan.counts[removal ? "removed" : "edited"] += 1;
  }
  return plan;
}

/** Keep a local copy that lost to a newer change from another device (inert; the most recent 50). */
export function recordConflict(shadow: ShadowState, record: ConflictRecord): void {
  shadow.conflicts = [...(shadow.conflicts ?? []), record].slice(-50);
}

/* ------------------------------------------------------------------ mapping: local → sync */

const CUSTOM_KEYS = Object.keys(CUSTOM_FOOD_COLUMNS) as CustomNutrientKey[];
const COLUMN_KEYS: ReadonlySet<string> = new Set(CUSTOM_KEYS);
/** `extra` entries that are NOT per-serving amounts. Every other `extra` key is an amount outside the 10 columns, kept
 *  locally for as long as the server has no `per_serving` column (see SyncCustomFood.fullPerServing). */
const EXTRA_META_KEYS: ReadonlySet<string> = new Set(["brand", "gtinUpc", "labelRegion", "supplement", "sourceLabelPhotoScanned", "category", "quickMacro", "shareOptOut", "archived", "uncookedServing"]);

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function per100gOf(food: Food | undefined): NutrientMap {
  const out: NutrientMap = {};
  if (!food) return out;
  for (const [key, value] of Object.entries(food.per100g)) if (finite(value)) out[key] = value;
  return out;
}

export function customToSync(food: CustomFood, base: { editVersion: number; updatedAt: string; deletedAt: string | null; createdAt?: string }): SyncCustomFood {
  const perServing: SyncCustomFood["perServing"] = {};
  const fullPerServing: Record<string, number> = {};
  const amounts = food.perServing as Record<string, number | null | undefined>;
  for (const key of CUSTOM_KEYS) {
    const value = amounts[key];
    perServing[key] = finite(value) ? value : null;
  }
  const extra: Record<string, unknown> = {};
  if (food.brand) extra.brand = food.brand;
  if (food.gtinUpc) extra.gtinUpc = food.gtinUpc;
  if (food.labelRegion) extra.labelRegion = food.labelRegion;
  if (food.supplement) extra.supplement = true;
  if (food.sourceLabelPhotoScanned) extra.sourceLabelPhotoScanned = true;
  if (food.category) extra.category = food.category;
  if (food.quickMacro) extra.quickMacro = true;
  if (food.shareOptOut) extra.shareOptOut = true;
  if (food.archived) extra.archived = true;
  if (food.uncookedServing) extra.uncookedServing = food.uncookedServing;
  for (const [key, value] of Object.entries(amounts)) {
    if (finite(value)) fullPerServing[key] = value;
    if (!COLUMN_KEYS.has(key) && value !== undefined && (value === null || finite(value))) extra[key] = value;
  }
  return {
    clientId: food.id,
    name: food.name,
    servingGrams: food.servingGrams,
    servingLabel: food.servingLabel,
    perServing,
    fullPerServing,
    // Quick macro entries are never submitted either, and other devices cannot tell that they are quick entries.
    shareOptOut: food.shareOptOut === true || food.quickMacro === true ? true : food.shareUnknown ? null : false,
    createdAt: base.createdAt ?? (finite(food.createdAt) ? toIso(food.createdAt) : toIso(Date.now())),
    updatedAt: base.updatedAt,
    editVersion: base.editVersion,
    deletedAt: base.deletedAt,
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

export function customFromSync(food: SyncCustomFood): CustomFood {
  const perServing: Record<string, number | null> = {};
  for (const key of CUSTOM_KEYS) {
    const value = food.perServing[key];
    perServing[key] = value == null ? null : value;
  }
  const extra = food.extra ?? {};
  if (food.fullPerServing) {
    // The server carried the whole map: it is the truth for everything outside the 10 columns (a blank there stays blank).
    for (const [key, value] of Object.entries(food.fullPerServing)) if (!COLUMN_KEYS.has(key) && finite(value)) perServing[key] = value;
  } else {
    for (const [key, value] of Object.entries(extra)) {
      if (EXTRA_META_KEYS.has(key) || COLUMN_KEYS.has(key)) continue;
      if (value === null || finite(value)) perServing[key] = value as number | null;
    }
  }
  const created = parseTime(food.createdAt);
  const uncookedServing = sanitizeUncookedServing(extra.uncookedServing);
  // Private once, private always: neither the account nor this device can turn the other's opt-out off.
  const shareOptOut = extra.shareOptOut === true || (food.shareOptOut === true && extra.quickMacro !== true);
  const shareUnknown = !shareOptOut && extra.quickMacro !== true && typeof food.shareOptOut !== "boolean";
  return {
    id: food.clientId,
    name: food.name,
    ...(typeof extra.brand === "string" && extra.brand ? { brand: extra.brand } : {}),
    ...(typeof extra.gtinUpc === "string" && extra.gtinUpc ? { gtinUpc: extra.gtinUpc } : {}),
    ...(isLabelRegion(extra.labelRegion) ? { labelRegion: extra.labelRegion } : {}),
    ...(extra.supplement === true ? { supplement: true } : {}),
    ...(extra.sourceLabelPhotoScanned === true ? { sourceLabelPhotoScanned: true } : {}),
    ...(typeof extra.category === "string" && extra.category ? { category: extra.category } : {}),
    servingGrams: food.servingGrams,
    servingLabel: food.servingLabel,
    ...(extra.quickMacro === true ? { quickMacro: true } : {}),
    ...(shareOptOut ? { shareOptOut: true } : {}),
    ...(shareUnknown ? { shareUnknown: true } : {}),
    ...(extra.archived === true ? { archived: true } : {}),
    ...(uncookedServing ? { uncookedServing } : {}),
    perServing: perServing as CustomFood["perServing"],
    createdAt: Number.isFinite(created) ? created : 0,
  };
}

function customContentDiffers(a: SyncCustomFood, b: SyncCustomFood): boolean {
  if (a.name !== b.name || a.servingGrams !== b.servingGrams || a.servingLabel !== b.servingLabel) return true;
  if (CUSTOM_KEYS.some((key) => (a.perServing[key] ?? null) !== (b.perServing[key] ?? null))) return true;
  // The rest of the amounts are only comparable when BOTH sides carry the map: a row that did not (a server without the
  // `per_serving` column) keeps them local, so they never make a food look edited, which keeps two devices from
  // pushing the same food back and forth.
  return a.fullPerServing !== undefined && b.fullPerServing !== undefined && !sameAmounts(a.fullPerServing, b.fullPerServing);
}

/** A pulled entry whose food this device cannot resolve keeps its nutrients through a hidden
 *  quick-macro food made from the row's own snapshot (per 100 g). */
function snapshotFood(entry: SyncEntry): CustomFood {
  const perServing: Record<string, number | null> = {};
  for (const [key, value] of Object.entries(entry.per100gSnapshot ?? {})) if (finite(value)) perServing[key] = value;
  const added = parseTime(entry.addedAt);
  const id = `${SNAP_PREFIX}${entry.clientEntryId}`;
  return {
    id,
    // Archived helpers still resolve in the diary, but stay out of search, meals and quick add.
    ...(isAgentSnapshot(id) ? { archived: true } : {}),
    name: entry.name,
    servingGrams: 100,
    servingLabel: "100 g",
    quickMacro: true,
    perServing: perServing as CustomFood["perServing"],
    createdAt: Number.isFinite(added) ? added : 0,
  };
}

/** The full wire-neutral entry for a shadow record, with its immutable snapshot rebuilt. */
export function shadowToSync(shadow: ShadowEntry, lookup: FoodLookup): SyncEntry {
  const food = lookup(shadow.foodId);
  return {
    clientEntryId: shadow.clientEntryId,
    date: shadow.date,
    refType: shadow.refType,
    customFoodClientId: shadow.customFoodClientId,
    name: shadow.name,
    qualifier: shadow.qualifier,
    source: shadow.source,
    fdcId: shadow.fdcId,
    catalogueVersion: null,
    per100gSnapshot: per100gOf(food),
    servingsSnapshot: packServingsSnapshot(shadow.foodId, food?.servings),
    grams: shadow.grams,
    meal: shadow.meal,
    addedAt: shadow.addedAt,
    updatedAt: shadow.updatedAt,
    editVersion: shadow.editVersion,
    deletedAt: shadow.deletedAt,
  };
}

function isoOrNow(ms: number, now: number): string {
  return toIso(finite(ms) ? ms : now);
}

function newShadowEntry(entry: DiaryEntry, clientEntryId: string, customIds: ReadonlySet<string>, lookup: FoodLookup, now: number): ShadowEntry {
  // A hidden snapshot helper is never a synced custom food: the entry carries its nutrients itself.
  const custom = customIds.has(entry.foodId) && !isSnapshotFoodId(entry.foodId);
  const food = lookup(entry.foodId);
  return {
    localId: entry.id,
    clientEntryId,
    foodId: entry.foodId,
    date: entry.date,
    refType: custom ? "custom" : "catalogue",
    customFoodClientId: custom ? entry.foodId : null,
    name: entry.name,
    qualifier: entry.qualifier ?? null,
    source: custom ? "label" : food?.source ?? "usda",
    fdcId: custom ? null : food?.fdcId ?? null,
    grams: entry.grams,
    meal: entry.meal,
    addedAt: isoOrNow(entry.addedAt, now),
    updatedAt: toIso(now),
    editVersion: 1,
    deletedAt: null,
  };
}

function immutableChanged(shadow: ShadowEntry, entry: DiaryEntry): boolean {
  return shadow.date !== entry.date || shadow.foodId !== entry.foodId || shadow.name !== entry.name || (shadow.qualifier ?? null) !== (entry.qualifier ?? null);
}

function mutableChanged(shadow: ShadowEntry, entry: DiaryEntry, now: number): boolean {
  return shadow.grams !== entry.grams || shadow.meal !== entry.meal || !sameInstant(shadow.addedAt, isoOrNow(entry.addedAt, now));
}

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function uniqueClientId(shadow: ShadowState, localId: string, now: number): string {
  let candidate = `${localId}~${now.toString(36)}`;
  for (let n = 1; shadow.entries[candidate]; n += 1) candidate = `${localId}~${now.toString(36)}.${n}`;
  return candidate;
}

/* ------------------------------------------------------------------ local → outbox */

/** Compare this tab's local state with the shadow and return what must be enqueued, updating
 *  `shadow` IN PLACE (callers persist it after enqueueing).
 *
 *  `prev` = the previous state of this tab (a transition: removals and unchanged rows are known
 *  precisely) or `null` = a fresh read of disk at start-up (everything is compared, and a shadow row
 *  with no local twin counts as a removal). */
export function observeLocal(shadow: ShadowState, prev: LocalSnapshot | null, next: LocalSnapshot, ctx: AdapterContext): LocalChanges {
  const changes: LocalChanges = { entries: [], customFoods: [] };
  const lookup = ctx.lookupFor(next.customFoods);
  const customIds = new Set(next.customFoods.map((food) => food.id));
  const now = ctx.now;

  /* ---- custom foods ---- */
  const prevFoods = prev ? new Map(prev.customFoods.map((food) => [food.id, food])) : null;
  const nextFoodIds = new Set<string>();
  for (const food of next.customFoods) {
    nextFoodIds.add(food.id);
    if (isSnapshotFoodId(food.id) || shadow.localOnly[`custom:${food.id}`] || shadow.carry?.customs[food.id]) continue;
    const before = prevFoods?.get(food.id);
    if (before && sameJson(before, food)) continue;
    const known = shadow.customs[food.id];
    if (food.archived) {
      // An archived food was deleted by the person but is kept here because diary entries use it: on the account it is a
      // delete, so other devices hide it too. Never created remotely, and a tombstone already sent is left alone.
      if (known && known.deletedAt == null) {
        const archived = { ...known, deletedAt: toIso(now), editVersion: known.editVersion + 1, updatedAt: toIso(now) };
        shadow.customs[food.id] = archived;
        changes.customFoods.push(archived);
      }
      continue;
    }
    if (!known) {
      if (!admitted(shadow, ctx, `custom:${food.id}`)) continue;
      const created = customToSync(food, { editVersion: 1, updatedAt: toIso(now), deletedAt: null });
      shadow.customs[food.id] = created;
      changes.customFoods.push(created);
      continue;
    }
    if (known.deletedAt != null) {
      // A food kept locally after a remote delete (entries still use it) is not a local edit, and a start-up read
      // proves nothing. A food that comes back during a session (Undo of a delete, before or after its tombstone
      // was sent) is a restore; one that changed while kept is an edit. Both bring the food back on the account.
      if (!prev) continue;
      const restored = customToSync(food, { editVersion: known.editVersion + 1, updatedAt: toIso(now), deletedAt: null, createdAt: known.createdAt });
      shadow.customs[food.id] = restored;
      changes.customFoods.push(restored);
      continue;
    }
    const mapped = customToSync(food, { editVersion: known.editVersion, updatedAt: known.updatedAt, deletedAt: null, createdAt: known.createdAt });
    // An opt-out the account does not have yet (made before the column existed) is an edit: other devices need it.
    if (customContentDiffers(known, mapped) || (food.shareOptOut === true && known.shareOptOut !== true)) {
      const edited = { ...mapped, editVersion: known.editVersion + 1, updatedAt: toIso(now) };
      shadow.customs[food.id] = edited;
      changes.customFoods.push(edited);
    } else if (!sameJson(known.extra ?? {}, mapped.extra ?? {}) || (known.shareOptOut ?? null) !== (mapped.shareOptOut ?? null)) {
      // Local-only fields change nothing on the server: remember them, bump nothing.
      shadow.customs[food.id] = { ...known, shareOptOut: mapped.shareOptOut, ...(mapped.extra ? { extra: mapped.extra } : { extra: undefined }) };
    }
  }
  const goneFoods = prevFoods ? [...prevFoods.keys()].filter((id) => !nextFoodIds.has(id)) : Object.keys(shadow.customs).filter((id) => !nextFoodIds.has(id));
  for (const id of goneFoods) {
    const known = shadow.customs[id];
    if (!known || known.deletedAt != null || isSnapshotFoodId(id) || shadow.localOnly[`custom:${id}`] || shadow.carry?.customs[id]) continue;
    const deleted = { ...known, deletedAt: toIso(now), editVersion: known.editVersion + 1, updatedAt: toIso(now) };
    shadow.customs[id] = deleted;
    changes.customFoods.push(deleted);
  }

  /* ---- diary entries ---- */
  const prevEntries = prev ? new Map(prev.diary.map((entry) => [entry.id, entry])) : null;
  const nextIds = new Set<string>();
  for (const entry of next.diary) {
    nextIds.add(entry.id);
    if (shadow.localOnly[`entry:${entry.id}`]) continue;
    const before = prevEntries?.get(entry.id);
    if (before && sameJson(before, entry)) continue;
    const cid = shadow.byLocalId[entry.id] ?? entry.id;
    if (shadow.carry?.entries[cid]) continue; // a signed-out change waiting for its check: not a new local change
    const known = shadow.entries[cid];
    if (!known) {
      if (!admitted(shadow, ctx, `entry:${entry.id}`)) continue;
      const created = newShadowEntry(entry, cid, customIds, lookup, now);
      shadow.entries[cid] = created;
      changes.entries.push(shadowToSync(created, lookup));
      continue;
    }
    if (immutableChanged(known, entry)) {
      // The snapshot is immutable: end the old row and carry the entry on under a new client id.
      if (known.deletedAt == null) {
        const ended = { ...known, deletedAt: toIso(now), editVersion: known.editVersion + 1, updatedAt: toIso(now) };
        shadow.entries[cid] = ended;
        changes.entries.push(shadowToSync(ended, lookup));
      }
      const replacementId = uniqueClientId(shadow, entry.id, now);
      const created = newShadowEntry(entry, replacementId, customIds, lookup, now);
      shadow.entries[replacementId] = created;
      shadow.byLocalId[entry.id] = replacementId;
      changes.entries.push(shadowToSync(created, lookup));
      continue;
    }
    if (known.deletedAt != null) {
      // The row came back (Undo of a delete): a live version above the tombstone. A fresh start-up
      // read (`prev` null) is no proof of an explicit restore, so the tombstone stands there.
      if (!prev) continue;
      const restored: ShadowEntry = {
        ...known,
        grams: entry.grams,
        meal: entry.meal,
        addedAt: isoOrNow(entry.addedAt, now),
        deletedAt: null,
        editVersion: known.editVersion + 1,
        updatedAt: toIso(now),
      };
      shadow.entries[cid] = restored;
      changes.entries.push(shadowToSync(restored, lookup));
      continue;
    }
    if (mutableChanged(known, entry, now)) {
      const edited: ShadowEntry = {
        ...known,
        grams: entry.grams,
        meal: entry.meal,
        addedAt: isoOrNow(entry.addedAt, now),
        editVersion: known.editVersion + 1,
        updatedAt: toIso(now),
      };
      shadow.entries[cid] = edited;
      changes.entries.push(shadowToSync(edited, lookup));
    }
  }
  const goneIds = prevEntries
    ? [...prevEntries.keys()].filter((id) => !nextIds.has(id))
    : Object.values(shadow.entries)
        // A remote row the local store cannot hold (grams <= 0) was never put on disk: not a removal.
        .filter((row) => row.grams > 0 && Number.isFinite(row.grams))
        .map((row) => row.localId)
        .filter((id) => !nextIds.has(id));
  for (const localId of goneIds) {
    if (shadow.localOnly[`entry:${localId}`]) continue;
    const cid = shadow.byLocalId[localId] ?? localId;
    if (shadow.carry?.entries[cid]) continue;
    const known = shadow.entries[cid];
    if (!known || known.deletedAt != null) continue;
    const deleted = { ...known, deletedAt: toIso(now), editVersion: known.editVersion + 1, updatedAt: toIso(now) };
    shadow.entries[cid] = deleted;
    changes.entries.push(shadowToSync(deleted, lookup));
  }
  return changes;
}

/** Mark everything currently on this device as never-to-sync (the diary belongs to another account). */
export function markAllLocalOnly(shadow: ShadowState, local: LocalSnapshot, isOwn: (key: string) => boolean = () => false): void {
  for (const entry of local.diary) if (!isOwn(`entry:${entry.id}`)) shadow.localOnly[`entry:${entry.id}`] = true;
  for (const food of local.customFoods) if (!isOwn(`custom:${food.id}`)) shadow.localOnly[`custom:${food.id}`] = true;
}

/** First sign-in / migration: EVERY local row as a SyncEntry (a row the shadow already holds keeps
 *  its current version), recorded in `shadow`. Used for the guest-migration input. */
export function allLocalForMigration(shadow: ShadowState, local: LocalSnapshot, ctx: AdapterContext): LocalChanges {
  const diff = observeLocal(shadow, null, local, ctx);
  const lookup = ctx.lookupFor(local.customFoods);
  const entries: SyncEntry[] = [];
  for (const entry of local.diary) {
    if (shadow.localOnly[`entry:${entry.id}`]) continue;
    const known = shadow.entries[shadow.byLocalId[entry.id] ?? entry.id];
    if (known) entries.push(shadowToSync(known, lookup));
  }
  const customFoods: SyncCustomFood[] = [];
  for (const food of local.customFoods) {
    if (isSnapshotFoodId(food.id) || shadow.localOnly[`custom:${food.id}`]) continue;
    const known = shadow.customs[food.id];
    if (known) customFoods.push(known);
  }
  // A shadow carried over a sign-out can say a row was REMOVED on this device: that tombstone travels with
  // the hand-over (a plain first sign-in has an empty shadow, so there is none).
  for (const gone of diff.entries) if (gone.deletedAt != null && !entries.some((e) => e.clientEntryId === gone.clientEntryId)) entries.push(gone);
  for (const gone of diff.customFoods) if (gone.deletedAt != null && !customFoods.some((f) => f.clientId === gone.clientId)) customFoods.push(gone);
  return { entries, customFoods };
}

/* ------------------------------------------------------------------ remote → local */

export interface RemoteApplyResult {
  local: LocalSnapshot;
  changed: boolean;
  /** Local rows that lost to a different remote winner (never dropped silently: the caller may surface them). */
  overridden: Overridden<SyncEntry>[];
}

function lite(shadow: ShadowEntry): SyncEntry {
  return {
    clientEntryId: shadow.clientEntryId,
    date: shadow.date,
    refType: shadow.refType,
    customFoodClientId: shadow.customFoodClientId,
    name: shadow.name,
    qualifier: shadow.qualifier,
    source: shadow.source,
    fdcId: shadow.fdcId,
    catalogueVersion: null,
    per100gSnapshot: {},
    servingsSnapshot: null,
    grams: shadow.grams,
    meal: shadow.meal,
    addedAt: shadow.addedAt,
    updatedAt: shadow.updatedAt,
    editVersion: shadow.editVersion,
    deletedAt: shadow.deletedAt,
  };
}

/** Merge one pulled batch into `local` (not mutated) and `shadow` (mutated in place). */
export function applyRemoteBatch(shadow: ShadowState, local: LocalSnapshot, batch: RemoteBatch, ctx: AdapterContext): RemoteApplyResult {
  let changed = false;
  const foods = new Map(local.customFoods.map((food) => [food.id, food]));
  const diary = new Map(local.diary.map((entry) => [entry.id, entry]));
  const overridden: Overridden<SyncEntry>[] = [];

  /* ---- custom foods first: entries below may point at them ---- */
  for (const remote of batch.customFoods) {
    const known = shadow.customs[remote.clientId];
    if (!known) {
      shadow.customs[remote.clientId] = remote;
      if (remote.deletedAt == null) {
        foods.set(remote.clientId, customFromSync(remote));
        changed = true;
      }
      continue;
    }
    const result = mergeCustomFood(known, remote);
    if (result.source !== "remote") {
      // Local wins (it is queued) or identical. The one gap: the account has the column but not this opt-out, because it was
      // sent before the migration. Forget that it was sent, and the next start-up read sends it again.
      if (result.source === "same" && remote.shareOptOut === null && known.shareOptOut === true) shadow.customs[remote.clientId] = { ...known, shareOptOut: null };
      continue;
    }
    shadow.customs[remote.clientId] = result.value;
    if (result.value.deletedAt != null) {
      // Entries that still use the food keep it: a deleted food must not blank their nutrients.
      const used = [...diary.values()].some((entry) => entry.foodId === remote.clientId);
      if (!used) {
        if (foods.delete(remote.clientId)) changed = true;
      } else {
        // Kept for those entries, but hidden from lists and barcode matches like a food deleted here.
        const kept = foods.get(remote.clientId);
        if (kept && !kept.archived) {
          foods.set(remote.clientId, { ...kept, archived: true });
          changed = true;
        }
      }
    } else {
      foods.set(remote.clientId, customFromSync(result.value));
      changed = true;
    }
  }

  /* ---- diary entries ---- */
  const lookup = ctx.lookupFor([...foods.values()]);
  const byClient = new Map<string, string>();
  for (const [localId, cid] of Object.entries(shadow.byLocalId)) byClient.set(cid, localId);
  for (const remote of batch.entries) {
    const cid = remote.clientEntryId;
    const known = shadow.entries[cid];
    if (known) {
      const result = mergeEntry(lite(known), remote);
      if (result.source !== "remote") {
        if (result.overridden) overridden.push(result.overridden);
        continue;
      }
      if (result.overridden) overridden.push(result.overridden);
    }
    const localId = known?.localId ?? byClient.get(cid) ?? cid;
    if (remote.deletedAt != null) {
      shadow.entries[cid] = remoteToShadow(remote, localId, known?.foodId ?? foodIdOf(remote) ?? localId);
      if (diary.delete(localId)) changed = true;
      continue;
    }
    let foodId = known?.foodId ?? foodIdOf(remote);
    if (!foodId || !lookup(foodId)) {
      const helper = snapshotFood(remote);
      foodId = helper.id;
      if (!foods.has(helper.id)) {
        foods.set(helper.id, helper);
        changed = true;
      }
    }
    shadow.entries[cid] = remoteToShadow(remote, localId, foodId);
    if (!(remote.grams > 0) || !Number.isFinite(remote.grams)) continue; // the local store cannot hold it; the shadow still knows it
    const added = parseTime(remote.addedAt);
    // The connected-agent marker lives in the servings snapshot; keep it on the local entry so Today can say who logged it.
    const agent = agentMarkerFromSnapshot(remote.servingsSnapshot);
    const next: DiaryEntry = {
      id: localId,
      date: remote.date,
      foodId,
      grams: remote.grams,
      name: remote.name,
      ...(remote.qualifier ? { qualifier: remote.qualifier } : {}),
      meal: remote.meal,
      addedAt: Number.isFinite(added) ? added : ctx.now,
      ...(agent ? { agent } : {}),
    };
    const current = diary.get(localId);
    // Only grams travel (the remote row and its servings snapshot stay exactly as they are). The unit a food was logged
    // in is local. New agent snapshots can also carry a counted serving.
    const logged = current ? rescaleLoggedAmount(current, remote.grams)
      : (isAgentSnapshot(foodId) ? agentPortion(remote) : null) ?? { amount: remote.grams, unit: GRAMS_UNIT };
    if (!current || !sameJson(withoutLoggedAmount(current), next) || !sameLoggedAmount(loggedAmountOf(current), logged)) {
      diary.set(localId, { ...next, ...logged });
      changed = true;
    }
  }
  return { local: { diary: [...diary.values()], customFoods: [...foods.values()] }, changed, overridden };
}

/** Restore the original counted portion on first pull. A later edit may have changed the weight. */
function agentPortion(entry: SyncEntry): LoggedAmount | null {
  const snapshot = entry.servingsSnapshot as { agent?: { serving?: { count?: number; label?: string } }; servings?: { grams?: number }[] } | null;
  const serving = snapshot?.agent?.serving;
  const grams = snapshot?.servings?.[0]?.grams;
  if (!serving || typeof serving.label !== "string" || !serving.label.trim() || !finite(serving.count) || serving.count <= 0 || !finite(grams) || grams <= 0) return null;
  return rescaleLoggedAmount({ amount: serving.count, unit: serving.label, grams: grams * serving.count }, entry.grams);
}

function withoutLoggedAmount(entry: DiaryEntry): Omit<DiaryEntry, "amount" | "unit"> {
  const { amount: _amount, unit: _unit, ...rest } = entry;
  return rest;
}

function sameLoggedAmount(a: LoggedAmount, b: LoggedAmount): boolean {
  return a.unit === b.unit && Math.abs(a.amount - b.amount) < 1e-9;
}

function foodIdOf(remote: SyncEntry): string | null {
  const packed = unpackFoodId(remote.servingsSnapshot);
  if (packed) return packed;
  if (remote.refType === "custom") return remote.customFoodClientId;
  return remote.fdcId != null ? `usda-${remote.fdcId}` : null;
}

function remoteToShadow(remote: SyncEntry, localId: string, foodId: string): ShadowEntry {
  return {
    localId,
    clientEntryId: remote.clientEntryId,
    foodId,
    date: remote.date,
    refType: remote.refType,
    customFoodClientId: remote.customFoodClientId,
    name: remote.name,
    qualifier: remote.qualifier ?? null,
    source: remote.source,
    fdcId: remote.fdcId,
    grams: remote.grams,
    meal: remote.meal,
    addedAt: remote.addedAt,
    updatedAt: remote.updatedAt,
    editVersion: remote.editVersion,
    deletedAt: remote.deletedAt,
  };
}
