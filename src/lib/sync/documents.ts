/** Account documents (ticket M2-D1, round 2): the small per-account settings that are not diary rows, backed up to the
 *  signed-in account so "sign in" really means "always backed up".
 *
 *    nutrition_profile  the My Goals profile (sex, age, height, weight, activity, goal, pace, first name)
 *    diet_preferences   diet + exclusions
 *    custom_recipes     the person's own recipes
 *    saved_portions     pinned food + portion shortcuts
 *    diary_food_order   food display order per day and meal
 *    diary_meals        the person's meals (names, order, hidden / removed): a list merged per meal id, the NEWER
 *                       `updatedAt` winning a clash (not "this device wins"), then the order normalised. A meal is never
 *                       deleted (hide / remove is an `archivedAt` stamp), so no meal is ever dropped by a merge. It is a
 *                       device setting, not account-owned content: it skips the per-account provenance registry.
 *
 *  Each is ONE row in `account_documents` (migration 202612040008, applied to production 2026-12-04) whose
 *  body is `{ v: 1, value }`. The account stores only the current value; what makes the sync safe is what THIS device
 *  remembers about its last agreement with the account (`baseline.items`: item id / goal field -> content hash):
 *
 *  MERGE (D1-R2). A document is resolved ITEM BY ITEM (a recipe / saved portion by `id`, a goals or diet field by name)
 *  as a three-way merge of  this device (local) · the account (remote) · what both agreed on last time (base):
 *    - only the account changed an item, or only this device did  → that side wins, INCLUDING a deletion: a recipe
 *      deleted on one device is gone on the other if that one did not touch it (no tombstone rows are needed: "was in
 *      the last agreement, now absent" IS the tombstone, held by every device that ever saw the item);
 *    - both changed the same item → this device's edit wins once it has synced before; on a FIRST sync (no base) the
 *      account's copy wins a clash (a guest's profile never overwrites an existing account's) and an item only one
 *      side has is kept (union);
 *    - an edit beats a stale delete (the side that edited keeps its edit).
 *
 *  PROVENANCE (D1-R2). Documents are not per-account on the device (sign-out keeps them), so the device keeps a
 *  registry `mike:sync:doc-owners:v1` (item -> the account it belongs to + its content hash), the same idea as the
 *  diary's `mike:sync:row-owners:v1`:
 *    - an item created / edited while an account is signed in, or pulled from it, is stamped with that account;
 *    - an item with no stamp (made as a guest, or before this existed) is GUEST data (R5-D1LEGACY): nobody's. It is never
 *      pushed, never counted as pending, never treated as deleted, and never stamped by a sync. Only the person's explicit
 *      "Add this iPhone's diary to your account?" (`adoptGuest()`) gives it to the account. A NEW item made while signed in, or
 *      an edit of one goals / diet FIELD, is stamped as that account's; an edit of a guest recipe or saved portion (a whole
 *      row of guest content) leaves it guest (R6-SYNC). The guest register `mike:sync:doc-guest:v1` is what tells an item
 *      present when the account signed in from one made since. An item stamped to an account whose content has drifted
 *      since, found when ANOTHER account's session starts, is released to guest (R6-SYNC: who changed it cannot be told);
 *    - an item stamped with ANOTHER account is invisible to this account's sync: never pushed (not even one field of
 *      it), never counted as pending, never treated as deleted. It stays on the device, and only an explicit edit made
 *      while this account is signed in (or this account's own copy replacing it) changes who owns it.
 *
 *  CROSS-ACCOUNT CHANGES (D1-R3). Every local change is attributed to the account that made it, because the device
 *  keeps a content copy of each stamped item (`mike:sync:doc-copies:v1`, device-level, erased with the rest of the
 *  device state):
 *    - another account DELETES or EDITS an item this account owns → the owner's last copy is SHELVED (kept for the
 *      owner, never sent anywhere). The change is that account's own: it is pushed only to ITS account (an edit takes the
 *      item over; a delete removes it from the device), never to the owner's. The owner's next sync puts the shelved copy
 *      back (and shelves the other account's version in turn), so neither account loses an item;
 *    - an item the owner's sync would replace with its account's copy while another account's version sits in the slot
 *      is shelved for that other account in the same way.
 *  A shared device therefore shows each signed-in account its own version of an item (the other account's change is a
 *  view of that session only, and is undone locally the moment the owner signs in); the UI is not changed.
 *
 *  SIGNED OUT (D1-R3). Sign-out keeps this account's baseline (item -> content hash, no content, no token) in ONE
 *  device-level slot (`mike:sync:docs-retained:v1`), like the diary's last-synced snapshot. The same account's next
 *  sign-in gets it back as its baseline, so a recipe deleted or edited while signed out is told apart from one the
 *  account simply has and is pushed; a DIFFERENT account discards it (normal union rules). A device whose data was wiped
 *  (no registry at all, none of the baseline's items left) discards it too: removals cannot be told from a wipe.
 *
 *  The table may not exist yet: a 404 / PGRST2xx / 42P01 answer means "keep these on the device" (`unavailable`),
 *  it is NOT an error of the diary sync, and it is retried after `unavailableRetryMs`. Guests never build one of
 *  these (the provider creates no controller for them), so a guest makes ZERO requests. */

import { hashValue } from "../hash";
import { defaultMealConfig, normalizeMealConfig } from "../diaryMeals";
import type { RestRequest } from "./client";
import type { KeyValueStore } from "./outbox";
import type { GuestSummary } from "./adoption";
import { SyncError, toIso, toSyncError } from "./types";

export const DOC_KEYS = ["nutrition_profile", "diet_preferences", "custom_recipes", "saved_portions", "diary_meals", "diary_food_order"] as const;
export type DocKey = (typeof DOC_KEYS)[number];
export type DocValues = Record<DocKey, unknown>;

/** S-02-R5 · the goals profile lives under its own localStorage key and raises no state change, so a write is announced by
 *  name: the writer calls `announceDocumentsChanged()` right after a successful write and the sync provider (when an
 *  account is signed in) claims the edit for that account in the same tick. Without it the edit would only be attributed
 *  by the 2.5 s watcher, and a reload inside that window would hand it to whichever account owned the field before. */
export const DOCUMENTS_CHANGED_EVENT = "mike:documents-changed";

export function announceDocumentsChanged(): void {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(DOCUMENTS_CHANGED_EVENT));
  } catch {
    // an environment without events: the watcher still finds the edit
  }
}

export const DOCUMENTS_TABLE = "account_documents";
export const DOCUMENT_VERSION = 1;

interface DocSpec {
  kind: "object" | "list";
  empty: unknown;
}

const SPEC: Record<DocKey, DocSpec> = {
  nutrition_profile: { kind: "object", empty: {} },
  diet_preferences: { kind: "object", empty: { diet: "none", exclusions: [] } },
  custom_recipes: { kind: "list", empty: [] },
  saved_portions: { kind: "list", empty: [] },
  diary_food_order: { kind: "list", empty: [] },
  // The untouched four defaults say nothing: they are never pushed on their own.
  diary_meals: { kind: "list", empty: defaultMealConfig().meals },
};

/** Device settings that follow the device, not an account: no provenance stamps, no guest / adopt step (see diary_meals above). */
function isDeviceDoc(key: DocKey): boolean {
  return key === "diary_meals";
}

/** Who wins when both sides changed the same item. Meals and food orders use the newer `updatedAt` (ties: the lexicographically larger
 *  JSON, so every device picks the same one); everything else: `clash` says. */
function clashPick(key: DocKey, l: unknown, r: unknown, clash: "local" | "remote"): "l" | "r" {
  if (key === "diary_meals" || key === "diary_food_order") {
    const at = (v: unknown) => (isObject(v) && typeof v.updatedAt === "string" ? Date.parse(v.updatedAt) || 0 : 0);
    const dl = at(l);
    const dr = at(r);
    if (dl !== dr) return dl > dr ? "l" : "r";
    return JSON.stringify(l) >= JSON.stringify(r) ? "l" : "r";
  }
  return clash === "local" ? "l" : "r";
}

/** A merged diary_meals list in one canonical shape (sorted by order then id, orders 0..n-1) so every device writes and hashes
 *  the same value whatever order it merged in. Other documents pass through. */
function finalizeMerge(key: DocKey, entries: Array<[string, unknown]>): Array<[string, unknown]> {
  if (key !== "diary_meals") return entries;
  const meals = entries.map(([, v]) => v) as Array<{ id: string; order?: number }>;
  meals.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return normalizeMealConfig({ v: 1, meals }).meals.map((m) => [m.id, m] as [string, unknown]);
}

/** What the app stores locally for the documents. `read` is a FRESH, normalised read; `write` makes the value durable
 *  (and mirrors it into app state) and throws when it cannot. */
export interface DocumentsLocal {
  read(): DocValues;
  write(key: DocKey, value: unknown): void;
}

export interface DocumentsSyncOptions {
  ownerId: string;
  rest: RestRequest;
  local: DocumentsLocal;
  /** Where the per-document baseline lives (localStorage). */
  store: KeyValueStore;
  now?: () => number;
  /** After "table missing", ask again no sooner than this. 10 minutes by default. */
  unavailableRetryMs?: number;
}

export interface DocumentsRunResult {
  pushed: DocKey[];
  pulled: DocKey[];
  /** The account has no documents table yet (migration not applied): the documents stay on the device. */
  unavailable: boolean;
  /** A real problem (offline, signed out, refused). Null when fine or merely unavailable. */
  error: SyncError | null;
}

export interface DocumentsState {
  unavailable: boolean;
  /** Documents whose latest local value is not on the account yet. */
  pending: number;
  error: { kind: string; message: string } | null;
}

export interface DocumentsSync {
  sync(): Promise<DocumentsRunResult>;
  /** Cheap, offline: does any document differ from what this device last synced? */
  hasLocalChange(): boolean;
  /** Cheap, offline: changes whenever any local document changes (so a watcher reacts to a NEW edit only, not to a
   *  document that is merely still waiting while offline). */
  fingerprint(): string;
  getState(): DocumentsState;
  /** Cheap, offline: write down which account each local item belongs to (see PROVENANCE above). Called when a local
   *  edit is noticed and when the controller stops, so an edit made while signed in is this account's even if the
   *  account then signs out before it is pushed. */
  claim(): void;
  /** Cheap, offline: the guest items (nobody's) on this device, counted for the "Add this iPhone's diary?" confirm. */
  guestSummary(): Pick<GuestSummary, "recipes" | "savedPortions" | "goals" | "preferences">;
  /** The person said Add: every guest item becomes this account's (it is pushed by the next sync). Returns how many. */
  adoptGuest(): number;
}

export function docsStorageKey(ownerId: string): string {
  return `mike:sync:docs:v1:${ownerId}`;
}

/** Device-level (NOT per account, survives sign-out): which account each local document item belongs to. */
export const DOC_OWNERS_KEY = "mike:sync:doc-owners:v1";
/** Device-level: the last seen content of each stamped item, and the items displaced by another account (the shelf). */
export const DOC_COPIES_KEY = "mike:sync:doc-copies:v1";
/** Device-level, ONE slot: the signed-out account's documents baseline (hashes only), kept for its re-sign-in. */
export const DOC_RETAINED_KEY = "mike:sync:docs-retained:v1";
/** Device-level (R5-D1LEGACY): the guest items (no owner) this device held when an account's sync last looked, as item id ->
 *  content hash. It is what tells "was here before sign-in" (guest, stays unowned) from "made while signed in" (stamped). */
export const DOC_GUEST_KEY = "mike:sync:doc-guest:v1";
/** Device-level (R6-SYNC), ONE slot: the account whose documents sync started last and has not signed out since. Used ONLY to
 *  REFUSE, never to assign: when a different account starts and finds an item that drifted from what its owner last stamped, the
 *  drift cannot be told from the other account's edit (a tab that died between the write and its announce) or a guest's, so the
 *  item is released to guest and nobody pushes it. Holds an account id and a time: no token, no content. */
export const DOC_SESSION_KEY = "mike:sync:docs-session:v1";

interface CopiesDoc {
  v: 1;
  /** item registry id -> the content last seen on this device and the account it belonged to */
  copies: Record<string, { o: string; v: unknown }>;
  /** "<account>|<registry id>" -> that account's item, displaced locally by another account's delete / edit */
  shelf: Record<string, unknown>;
}

/** Sign-out: park the account's documents baseline in the single retained slot (no-op when there is none, so a second
 *  sign-out call never clobbers it). */
export function retainDocumentsBaseline(ownerId: string, store: KeyValueStore | null | undefined, now: number): void {
  if (!store) return;
  try {
    const raw = store.getItem(docsStorageKey(ownerId));
    if (!raw) return;
    const baselines = JSON.parse(raw) as unknown;
    if (!isObject(baselines)) return;
    // A baseline with no items cannot tell a deletion from anything: a union does the same, so nothing is kept.
    const hasItems = Object.values(baselines).some((b) => isObject(b) && isObject(b.items) && Object.keys(b.items).length > 0);
    if (!hasItems) return;
    store.setItem(DOC_RETAINED_KEY, JSON.stringify({ v: 1, ownerId, savedAt: now, baselines }));
  } catch {
    // Not retained: a signed-out change then comes back through the normal union (nothing is lost).
  }
}

/** Account deleted, device data KEPT (D2-R3): the deleted account's retained baseline is dropped (nobody can sign in as it
 *  again), but the registry (`doc-owners`) and the copies stay, so every kept recipe / goal / preference item remains
 *  stamped to that account id. No other account ever adopts, pushes or deletes them: they stay local. A baseline retained
 *  by a DIFFERENT account is left alone. */
export function dropRetainedDocumentsBaseline(ownerId: string, store: KeyValueStore | null | undefined): void {
  if (!store) return;
  try {
    const raw = store.getItem(DOC_RETAINED_KEY);
    if (!raw) return;
    let retainedOwner: unknown = null;
    try {
      retainedOwner = (JSON.parse(raw) as { ownerId?: unknown } | null)?.ownerId;
    } catch {
      // unreadable: nobody can use it either
    }
    if (retainedOwner === null || retainedOwner === ownerId) store.removeItem(DOC_RETAINED_KEY);
  } catch {
    // best effort
  }
}

/** The account's documents session is over (sign-out, account deletion, the app seen signed out): forget the marker. */
export function clearDocumentsSession(store: KeyValueStore | null | undefined): void {
  if (!store) return;
  try {
    if (store.getItem(DOC_SESSION_KEY) !== null) store.removeItem(DOC_SESSION_KEY);
  } catch {
    // best effort
  }
}

/** "Erase this device": every device-level documents key (registry, copies + shelf, retained baseline). */
export function clearDocumentsDeviceState(store: KeyValueStore | null | undefined): void {
  if (!store) return;
  for (const key of [DOC_OWNERS_KEY, DOC_COPIES_KEY, DOC_RETAINED_KEY, DOC_GUEST_KEY, DOC_SESSION_KEY]) {
    try {
      store.removeItem(key);
    } catch {
      // best effort
    }
  }
}

interface OwnerEntry {
  /** the account the item belongs to */
  o: string;
  /** content hash of the item when it was stamped (a different hash later = it was edited) */
  h: string;
}
type OwnerMap = Record<string, OwnerEntry>;

interface Baseline {
  /** hash of this account's view of the local value when the account last matched it */
  local: string;
  /** hash of the account's value then */
  remote: string;
  version: number;
  /** item id / field name -> content hash of what both sides agreed on (the base of the three-way merge). Absent in a
   *  baseline written before D1-R2: treated as "no base" (a first-sync style union, no deletions inferred). */
  items?: Record<string, string>;
}
type BaselineMap = Partial<Record<DocKey, Baseline>>;

interface RemoteDoc {
  value: unknown;
  version: number;
}

/* ------------------------------------------------------------------ pure helpers (exported for tests) */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasId(value: unknown): value is { id: string } {
  return isObject(value) && typeof value.id === "string";
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The value in its canonical form: lists are sorted by id so two devices with the same rows hash the same. */
function canonical(key: DocKey, value: unknown): unknown {
  if (SPEC[key].kind === "list") {
    const list = Array.isArray(value) ? value : [];
    return [...list].sort((a, b) => (hasId(a) && hasId(b) ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : 0));
  }
  return isObject(value) ? value : {};
}

export function documentHash(key: DocKey, value: unknown): string {
  return hashValue(canonical(key, value));
}

export function isEmptyDocument(key: DocKey, value: unknown): boolean {
  if (documentHash(key, value) === documentHash(key, SPEC[key].empty)) return true;
  if (key === "diary_meals" && Array.isArray(value) && value.length === 0) return true; // no meals read = nothing to say
  // An object whose every field is the default (or that has no field) says nothing: `{}` is "no preferences" too.
  if (SPEC[key].kind === "object" && isObject(value)) {
    const defaults = SPEC[key].empty as Record<string, unknown>;
    return Object.entries(value).every(([k, v]) => v === undefined || (k in defaults && hashValue(v) === hashValue(defaults[k])));
  }
  return false;
}

function validShape(key: DocKey, value: unknown): boolean {
  return SPEC[key].kind === "list" ? Array.isArray(value) && value.every(hasId) : isObject(value);
}

/** The items of a document: a list's rows keyed by `id`, an object's fields keyed by name. */
function itemEntries(key: DocKey, value: unknown): Array<[string, unknown]> {
  if (SPEC[key].kind === "list") {
    const seen = new Set<string>();
    const out: Array<[string, unknown]> = [];
    for (const item of Array.isArray(value) ? value : []) {
      if (!hasId(item) || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push([item.id, item]);
    }
    return out;
  }
  return isObject(value) ? Object.entries(value).filter(([, v]) => v !== undefined) : [];
}

/** A field still at its default (diet "none", no exclusions) carries nothing of anyone's: it is never stamped. */
function isDefaultField(key: DocKey, item: string, value: unknown): boolean {
  const defaults = SPEC[key].kind === "object" && isObject(SPEC[key].empty) ? (SPEC[key].empty as Record<string, unknown>) : null;
  return !!defaults && item in defaults && hashValue(defaults[item]) === hashValue(value);
}

function buildValue(key: DocKey, entries: Array<[string, unknown]>): unknown {
  return SPEC[key].kind === "list" ? entries.map(([, v]) => v) : Object.fromEntries(entries);
}

function itemHashes(entries: Array<[string, unknown]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of entries) out[k] = hashValue(v);
  return out;
}

/** Three-way merge of one document, item by item (see MERGE above).
 *   `base`   what both sides agreed on last time (item -> hash), or undefined when there is none;
 *   `clash`  who wins when both sides changed the same item (or, with no base, both hold different copies);
 *   `foreign` items of another account on this device: never part of the merge, but the account's own copy of one
 *            replaces it (the other account's copy lives on that account). */
function merge3(
  key: DocKey,
  local: Array<[string, unknown]>,
  remote: Array<[string, unknown]>,
  foreign: ReadonlySet<string>,
  base: Record<string, string> | undefined,
  clash: "local" | "remote",
): Array<[string, unknown]> {
  const l = new Map(local);
  const r = new Map(remote);
  const defaults = SPEC[key].kind === "object" && isObject(SPEC[key].empty) ? (SPEC[key].empty as Record<string, unknown>) : {};
  const order: string[] = [];
  for (const [k] of [...remote, ...local]) if (!order.includes(k)) order.push(k);
  const out: Array<[string, unknown]> = [];
  for (const k of order) {
    const inR = r.has(k);
    if (foreign.has(k)) {
      if (inR) out.push([k, r.get(k)]);
      continue;
    }
    const inL = l.has(k);
    const lh = inL ? hashValue(l.get(k)) : undefined;
    const rh = inR ? hashValue(r.get(k)) : undefined;
    let pick: "l" | "r" | "none";
    if (lh === rh) pick = inL ? "l" : "none";
    else if (base) {
      const bh = base[k];
      if (lh === bh) pick = inR ? "r" : "none"; // this device did not touch it: the account's state (incl. a delete) wins
      else if (rh === bh) pick = inL ? "l" : "none"; // the account did not touch it: this device's state (incl. a delete) wins
      else if (!inL) pick = "r"; // deleted here, edited there: the edit wins
      else if (!inR) pick = "l"; // deleted there, edited here: the edit wins
      else pick = clashPick(key, l.get(k), r.get(k), clash);
    } else if (!inL) pick = "r";
    else if (!inR) pick = "l";
    else if (clash === "remote" && k in defaults && hashValue(defaults[k]) === rh && lh !== rh) pick = "l"; // the account only holds the default
    else pick = clashPick(key, l.get(k), r.get(k), clash);
    if (pick === "none" && key === "diary_meals") pick = inL ? "l" : "r"; // a meal is never dropped by a merge
    if (pick === "l") out.push([k, l.get(k)]);
    else if (pick === "r") out.push([k, r.get(k)]);
  }
  return finalizeMerge(key, out);
}

/** Merge two different values of one document with NO shared base (first sync, or the pure helper). `first` = this
 *  device never synced it (the account wins clashes); `both` = this device's change wins clashes. A merge that has a
 *  base (the normal case on a synced device) is `merge3` through the sync below. */
export function mergeDocument(key: DocKey, local: unknown, remote: unknown, mode: "first" | "both"): unknown {
  if (isEmptyDocument(key, remote)) return clone(local);
  if (isEmptyDocument(key, local)) return clone(remote);
  return clone(buildValue(key, merge3(key, itemEntries(key, local), itemEntries(key, remote), new Set(), undefined, mode === "first" ? "remote" : "local")));
}

function isTableMissing(error: SyncError): boolean {
  return error.kind === "client" && (error.status === 404 || error.code === "42P01" || (error.code?.startsWith("PGRST2") ?? false));
}

/* ------------------------------------------------------------------ the sync */

interface Split {
  /** this account's items (its own, or nobody's yet) */
  mine: Array<[string, unknown]>;
  /** items another account owns */
  foreign: Array<[string, unknown]>;
  /** list rows with no id (cannot be synced; kept as they are) */
  rest: unknown[];
}

export function createDocumentsSync(options: DocumentsSyncOptions): DocumentsSync {
  const { ownerId, rest, local, store } = options;
  const now = options.now ?? (() => Date.now());
  const retryMs = options.unavailableRetryMs ?? 10 * 60_000;
  const storageKey = docsStorageKey(ownerId);
  let unavailableUntil = 0;
  let lastError: SyncError | null = null;

  function readBaselines(): BaselineMap {
    try {
      const raw = store.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      return isObject(parsed) ? (parsed as BaselineMap) : {};
    } catch {
      return {};
    }
  }
  function writeBaselines(next: BaselineMap): void {
    try {
      store.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Not remembered: the next run treats the document as "first sync" and merges, which loses nothing.
    }
  }

  /* ---- provenance registry (device level) ---- */

  function readOwners(): OwnerMap {
    try {
      const raw = store.getItem(DOC_OWNERS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      const items = isObject(parsed) && isObject(parsed.items) ? parsed.items : {};
      const out: OwnerMap = {};
      for (const [id, entry] of Object.entries(items)) {
        if (isObject(entry) && typeof entry.o === "string" && typeof entry.h === "string") out[id] = { o: entry.o, h: entry.h };
      }
      return out;
    } catch {
      return {};
    }
  }
  function writeOwners(next: OwnerMap): void {
    try {
      if (Object.keys(next).length === 0 && store.getItem(DOC_OWNERS_KEY) === null) return; // nothing to remember: no key
      store.setItem(DOC_OWNERS_KEY, JSON.stringify({ v: 1, items: next }));
    } catch {
      // Not remembered: items then count as nobody's (guest) and the person is asked before any account takes them — but
      // this account's own claim, which runs on every sync, stamps what it edits or creates again first.
    }
  }
  const ownerKey = (key: DocKey, item: string): string => `${key}:${item}`;

  /* ---- guest register (device level): items nobody owns, as item id -> content hash ---- */

  function readGuest(): Record<string, string> {
    try {
      const raw = store.getItem(DOC_GUEST_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      const items = isObject(parsed) && isObject(parsed.items) ? parsed.items : {};
      const out: Record<string, string> = {};
      for (const [id, h] of Object.entries(items)) if (typeof h === "string") out[id] = h;
      return out;
    } catch {
      return {};
    }
  }
  function writeGuest(next: Record<string, string>): void {
    try {
      if (Object.keys(next).length === 0) {
        if (store.getItem(DOC_GUEST_KEY) !== null) store.removeItem(DOC_GUEST_KEY);
        return;
      }
      const body = JSON.stringify({ v: 1, items: next });
      if (store.getItem(DOC_GUEST_KEY) !== body) store.setItem(DOC_GUEST_KEY, body);
    } catch {
      // Not remembered: the next look sees the same unowned items and records them as guest again; nothing is stamped.
    }
  }

  /* ---- content copies + shelf (device level) ---- */

  let copiesRaw: string | null = null;
  function readCopies(): CopiesDoc {
    const empty: CopiesDoc = { v: 1, copies: {}, shelf: {} };
    try {
      const raw = store.getItem(DOC_COPIES_KEY);
      copiesRaw = raw;
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (!isObject(parsed)) return empty;
      const copies: CopiesDoc["copies"] = {};
      if (isObject(parsed.copies)) {
        for (const [id, c] of Object.entries(parsed.copies)) if (isObject(c) && typeof c.o === "string" && "v" in c) copies[id] = { o: c.o, v: c.v };
      }
      return { v: 1, copies, shelf: isObject(parsed.shelf) ? { ...parsed.shelf } : {} };
    } catch {
      return empty;
    }
  }
  function writeCopies(doc: CopiesDoc): void {
    try {
      if (Object.keys(doc.copies).length === 0 && Object.keys(doc.shelf).length === 0 && store.getItem(DOC_COPIES_KEY) === null) return;
      const next = JSON.stringify(doc);
      if (next !== copiesRaw) store.setItem(DOC_COPIES_KEY, next);
    } catch {
      // Not remembered: a delete / edit by another account is then not shelved (the owner's account still holds what it synced).
    }
  }
  /** Keep the owner's last copy of `id` for the owner: another account is deleting or editing over it. */
  function shelve(doc: CopiesDoc, owner: string, id: string): void {
    const copy = doc.copies[id];
    if (copy && copy.o === owner) doc.shelf[`${owner}|${id}`] = copy.v;
  }

  /** Stamp the items on this device. `live` = this account is in use right now: an item it has edited (or that nobody
   *  owned) becomes its own, an item it deleted is gone for good, and what it deleted / edited of ANOTHER account's is
   *  shelved for that account (D1-R3). `absorb` (when this sync is created, before anything could have been edited in
   *  this session) only records that another account's item drifted while signed out — it keeps its owner — and drops
   *  items removed while signed out (nobody's change to push on anyone's behalf but the owner's own baseline). */
  function claimLocal(mode: "live" | "absorb", otherSession: boolean = false): void {
    let values: DocValues;
    try {
      values = local.read();
    } catch {
      return;
    }
    const owners = readOwners();
    const doc = readCopies();
    const guest = readGuest();
    const guestBefore = JSON.stringify(guest);
    let changed = false;
    for (const key of DOC_KEYS) {
      if (isDeviceDoc(key)) continue;
      const live = new Set<string>();
      for (const [item, value] of itemEntries(key, values[key])) {
        if (isDefaultField(key, item, value)) continue;
        const id = ownerKey(key, item);
        live.add(id);
        const h = hashValue(value);
        const entry = owners[id];
        if (!entry) {
          // R5-D1LEGACY: an item nobody owns is GUEST data. It stays nobody's unless it is NEW (not on this device when the
          // account's sync last looked) or EDITED since, while this account is signed in: those are the account's own.
          const known = guest[id];
          if (known === undefined && mode === "absorb") {
            guest[id] = h; // present before this account's session: a guest item (or one a killed tab never stamped)
            continue;
          }
          if (known !== undefined && (known === h || mode === "absorb")) {
            guest[id] = h;
            continue;
          }
          // R6-SYNC (R5D1LT-2): a whole guest ROW (a recipe, a saved portion) that is edited while signed in is still the guest's
          // content (its name, ingredients, ...): one edit must not upload it. It stays guest, with its new content, until the
          // person's Add. A goals / diet FIELD is different: the edit replaces the field's value with what the person just typed,
          // so that field alone becomes the account's and the other (guest) fields stay guest.
          if (known !== undefined && SPEC[key].kind === "list") {
            guest[id] = h;
            continue;
          }
          delete guest[id];
          owners[id] = { o: ownerId, h };
          doc.copies[id] = { o: ownerId, v: value };
          changed = true;
        } else if (mode === "absorb" && entry.h !== h && (entry.o !== ownerId || otherSession)) {
          // R6-SYNC: an item stamped to someone whose content changed since it was stamped, found at the START of a session. Who
          // changed it (a different account whose tab died before its edit was claimed, a guest, the owner while signed out) cannot
          // be told, so it is never pushed under the stamp's owner: the owner's last copy is shelved for the owner, and the item is
          // released to guest (nobody's; the person is asked before any account takes it).
          if (entry.o !== ownerId) shelve(doc, entry.o, id);
          else if (doc.copies[id]) doc.shelf[`${ownerId}|${id}`] = doc.copies[id].v;
          delete owners[id];
          delete doc.copies[id];
          guest[id] = h;
          changed = true;
        } else if (entry.o !== ownerId && mode === "live" && entry.h !== h) {
          shelve(doc, entry.o, id); // taken over by an edit: the owner gets its own version back on its next sync
          owners[id] = { o: ownerId, h };
          doc.copies[id] = { o: ownerId, v: value };
          changed = true;
        } else {
          if (entry.h !== h) {
            entry.h = h;
            changed = true;
          }
          doc.copies[id] = { o: entry.o, v: value };
        }
      }
      for (const id of Object.keys(owners)) {
        if (id.startsWith(`${key}:`) && !live.has(id)) {
          const entry = owners[id];
          if (mode === "live" && entry && entry.o !== ownerId) shelve(doc, entry.o, id); // deleted by another account
          delete owners[id];
          delete doc.copies[id];
          changed = true;
        }
      }
      for (const id of Object.keys(guest)) if (id.startsWith(`${key}:`) && (!live.has(id) || owners[id])) delete guest[id]; // deleted, or stamped since
    }
    for (const id of Object.keys(doc.copies)) if (!owners[id]) delete doc.copies[id];
    if (changed) writeOwners(owners);
    if (JSON.stringify(guest) !== guestBefore) writeGuest(guest);
    writeCopies(doc);
  }

  /** After a write: every item that is part of the merge is now this account's (it was pulled from, or equals, its
   *  copy); an item that is no longer on the device loses its stamp. */
  function restamp(key: DocKey, ownedItems: ReadonlySet<string>): void {
    if (isDeviceDoc(key)) return;
    let fresh: unknown;
    try {
      fresh = local.read()[key];
    } catch {
      return;
    }
    const owners = readOwners();
    const doc = readCopies();
    const live = new Set<string>();
    for (const [item, value] of itemEntries(key, fresh)) {
      if (isDefaultField(key, item, value)) continue;
      const id = ownerKey(key, item);
      live.add(id);
      if (ownedItems.has(item)) owners[id] = { o: ownerId, h: hashValue(value) };
      if (owners[id]) doc.copies[id] = { o: owners[id].o, v: value };
    }
    for (const id of Object.keys(owners)) {
      if (id.startsWith(`${key}:`) && !live.has(id)) {
        delete owners[id];
        delete doc.copies[id];
      }
    }
    writeOwners(owners);
    writeCopies(doc);
    const guest = readGuest();
    let guestChanged = false;
    for (const id of Object.keys(guest)) {
      if (id.startsWith(`${key}:`) && (!live.has(id) || owners[id])) {
        delete guest[id];
        guestChanged = true;
      }
    }
    if (guestChanged) writeGuest(guest);
  }

  function withItem(key: DocKey, value: unknown, item: string, next: unknown): unknown {
    if (SPEC[key].kind === "list") {
      const list = Array.isArray(value) ? value : [];
      return [...list.filter((row) => !(hasId(row) && row.id === item)), clone(next)];
    }
    return { ...(isObject(value) ? value : {}), [item]: clone(next) };
  }

  /** This account's items another account deleted or edited over on this device come back, and the other account's
   *  version goes on the shelf for it. Runs at the start of every sync, before the merge reads the device. */
  function restoreShelf(result: DocumentsRunResult): void {
    const doc = readCopies();
    const prefix = `${ownerId}|`;
    const shelved = Object.keys(doc.shelf).filter((k) => k.startsWith(prefix));
    if (shelved.length === 0) return;
    let values: DocValues;
    try {
      values = local.read();
    } catch {
      return;
    }
    const owners = readOwners();
    const next: Partial<Record<DocKey, unknown>> = {};
    for (const shelfKey of shelved) {
      const id = shelfKey.slice(prefix.length);
      const key = DOC_KEYS.find((k) => id.startsWith(`${k}:`));
      if (!key) {
        delete doc.shelf[shelfKey];
        continue;
      }
      const item = id.slice(key.length + 1);
      const current = key in next ? next[key] : values[key];
      const present = itemEntries(key, current).find(([k]) => k === item);
      const holder = owners[id];
      if (present) {
        if (holder && holder.o === ownerId) {
          delete doc.shelf[shelfKey]; // already has its own copy
          continue;
        }
        if (!holder) continue; // somebody's unstamped item with the same id: leave both alone
        doc.shelf[`${holder.o}|${id}`] = present[1]; // the other account's version is shelved for it
      }
      next[key] = withItem(key, current, item, doc.shelf[shelfKey]);
      owners[id] = { o: ownerId, h: hashValue(doc.shelf[shelfKey]) };
      doc.copies[id] = { o: ownerId, v: doc.shelf[shelfKey] };
      delete doc.shelf[shelfKey];
    }
    try {
      for (const key of DOC_KEYS) {
        if (key in next) {
          local.write(key, next[key]);
          if (!result.pulled.includes(key)) result.pulled.push(key);
        }
      }
    } catch {
      return; // the device refused the write: shelf and registry stay as they were, tried again next run
    }
    writeOwners(owners);
    writeCopies(doc);
  }

  /** Sign-in: this account's baseline retained at its last sign-out becomes its baseline again; another account's, or
   *  one the device can no longer vouch for, is discarded. Always consumes the slot. */
  function restoreRetained(): void {
    let raw: string | null;
    try {
      raw = store.getItem(DOC_RETAINED_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    try {
      store.removeItem(DOC_RETAINED_KEY);
    } catch {
      // best effort
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isObject(parsed) || parsed.v !== 1 || parsed.ownerId !== ownerId || !isObject(parsed.baselines)) return;
      if (store.getItem(storageKey) !== null) return; // a live baseline (reload, another tab) wins
      const registryKnown = store.getItem(DOC_OWNERS_KEY) !== null;
      const values = local.read();
      const restored: BaselineMap = {};
      for (const key of DOC_KEYS) {
        const base = (parsed.baselines as Record<string, unknown>)[key];
        if (!isObject(base) || typeof base.local !== "string" || typeof base.remote !== "string" || !isObject(base.items)) continue;
        const itemIds = Object.keys(base.items);
        const present = new Set(itemEntries(key, values[key]).map(([k]) => k));
        // A device that lost its data (no registry at all, none of the baseline's items left) cannot tell a removal
        // from a wipe: nothing is inferred as deleted, the account's items come back through the union.
        if (itemIds.length > 0 && !registryKnown && !itemIds.some((k) => present.has(k))) continue;
        restored[key] = base as unknown as Baseline;
      }
      if (Object.keys(restored).length > 0) store.setItem(storageKey, JSON.stringify(restored));
    } catch {
      // unreadable: discarded
    }
  }

  function splitOwned(key: DocKey, value: unknown, owners: OwnerMap): Split {
    const mine: Array<[string, unknown]> = [];
    const foreign: Array<[string, unknown]> = [];
    for (const entry of itemEntries(key, value)) {
      if (isDeviceDoc(key)) {
        mine.push(entry);
        continue;
      }
      const owner = owners[ownerKey(key, entry[0])];
      // Another account's item, or one nobody owns (guest): neither is this account's to push, count or delete.
      (!owner || owner.o !== ownerId ? foreign : mine).push(entry);
    }
    const noId = SPEC[key].kind === "list" && Array.isArray(value) ? value.filter((item) => !hasId(item)) : [];
    return { mine, foreign, rest: noId };
  }

  function readLocal(): DocValues {
    return local.read();
  }

  function pendingKeys(values: DocValues, baselines: BaselineMap, owners: OwnerMap): DocKey[] {
    return DOC_KEYS.filter((key) => {
      const base = baselines[key];
      const mine = buildValue(key, splitOwned(key, values[key], owners).mine);
      const hash = documentHash(key, mine);
      return base ? base.local !== hash : !isEmptyDocument(key, mine);
    });
  }

  function parseRemote(rows: unknown[]): Map<DocKey, RemoteDoc> {
    const out = new Map<DocKey, RemoteDoc>();
    for (const row of rows) {
      if (!isObject(row)) continue;
      const key = DOC_KEYS.find((k) => k === row.doc_key);
      if (!key) continue; // a document this build does not know (newer app): left alone
      const body = row.body;
      if (!isObject(body) || body.v !== DOCUMENT_VERSION || !validShape(key, body.value)) continue; // unreadable: never overwritten
      out.set(key, { value: body.value, version: Number(row.edit_version) || 1 });
    }
    return out;
  }

  function rowBody(_key: DocKey, value: unknown): { v: number; value: unknown } {
    return { v: DOCUMENT_VERSION, value: clone(value) };
  }

  /** Insert a document the account does not have. Returns the stored version, or null if a row appeared meanwhile. */
  async function insert(key: DocKey, value: unknown): Promise<number | null> {
    const stamp = toIso(now());
    const rows = await rest(
      "POST",
      DOCUMENTS_TABLE,
      new URLSearchParams({ on_conflict: "owner_id,doc_key" }),
      { owner_id: ownerId, doc_key: key, body: rowBody(key, value), edit_version: 1, created_at: stamp, updated_at: stamp },
      "resolution=ignore-duplicates,return=representation",
    );
    return rows.length ? 1 : null;
  }

  /** Conditional update: only if the account is still at `version`. Null = it moved (resolved next run). */
  async function patch(key: DocKey, value: unknown, version: number): Promise<number | null> {
    const rows = await rest(
      "PATCH",
      DOCUMENTS_TABLE,
      new URLSearchParams({ owner_id: `eq.${ownerId}`, doc_key: `eq.${key}`, edit_version: `eq.${version}` }),
      { body: rowBody(key, value), edit_version: version + 1, updated_at: toIso(now()) },
      "return=representation",
    );
    return rows.length ? version + 1 : null;
  }

  async function syncOne(key: DocKey, remote: RemoteDoc | undefined, baselines: BaselineMap, result: DocumentsRunResult): Promise<void> {
    const full = readLocal()[key];
    const split = splitOwned(key, full, readOwners());
    const mineValue = buildValue(key, split.mine);
    const mineHash = documentHash(key, mineValue);
    const base = baselines[key];

    if (!remote) {
      if (isEmptyDocument(key, mineValue)) return; // nothing of this account's to put there (another account's items never are)
      const version = await insert(key, mineValue);
      if (version !== null) {
        baselines[key] = { local: mineHash, remote: mineHash, version, items: itemHashes(split.mine) };
        result.pushed.push(key);
      }
      return;
    }

    const remoteHash = documentHash(key, remote.value);
    if (mineHash === remoteHash) {
      baselines[key] = { local: mineHash, remote: remoteHash, version: remote.version, items: itemHashes(split.mine) };
      return;
    }
    if (base && base.local === mineHash && base.remote === remoteHash) return; // normalised differently on each side; stable, nothing to do

    // Item by item against what both sides agreed on last time (nothing agreed yet → a first-sync union).
    const remoteEntries = itemEntries(key, remote.value);
    const foreignIds = new Set(split.foreign.map(([k]) => k));
    const mergedEntries = merge3(key, split.mine, remoteEntries, foreignIds, base?.items, base?.items ? "local" : "remote");
    const mergedValue = buildValue(key, mergedEntries);
    const mergedHash = documentHash(key, mergedValue);
    const mergedIds = new Set(mergedEntries.map(([k]) => k));

    // The account's own copy replaces another account's version of an item: that version is shelved for it.
    const replacedForeign = split.foreign.filter(([k]) => mergedIds.has(k));
    if (replacedForeign.length > 0) {
      const holders = readOwners();
      const doc = readCopies();
      for (const [k, v] of replacedForeign) {
        const holder = holders[ownerKey(key, k)];
        // A guest item the account's own copy replaced is kept (never lost, never sent), under "guest".
        doc.shelf[`${holder ? holder.o : "guest"}|${ownerKey(key, k)}`] = v;
      }
      writeCopies(doc);
    }

    // The device keeps another account's items the merge did not replace, and anything it cannot sync.
    const keptForeign = split.foreign.filter(([k]) => !mergedIds.has(k));
    const combinedEntries = [...mergedEntries, ...keptForeign];
    const combined = buildValue(key, combinedEntries);
    const combinedValue = Array.isArray(combined) ? [...combined, ...split.rest] : combined;
    if (documentHash(key, combinedValue) !== documentHash(key, full)) {
      local.write(key, combinedValue);
      result.pulled.push(key);
    }
    restamp(key, mergedIds);
    const after = splitOwned(key, readLocal()[key], readOwners());
    const mineAfterHash = documentHash(key, buildValue(key, after.mine));

    if (mergedHash !== remoteHash) {
      const version = await patch(key, mergedValue, remote.version);
      if (version === null) {
        // The account moved meanwhile. This device already holds the merge, but the account does not: keep the older
        // agreement (or none) so the next run merges again instead of mistaking the merge for "nothing changed here".
        if (!base) delete baselines[key];
        return;
      }
      baselines[key] = { local: mineAfterHash, remote: mergedHash, version, items: itemHashes(mergedEntries) };
      result.pushed.push(key);
      return;
    }
    baselines[key] = { local: mineAfterHash, remote: remoteHash, version: remote.version, items: itemHashes(mergedEntries) };
  }

  restoreRetained();
  const otherSession = ((): boolean => {
    try {
      const raw = store.getItem(DOC_SESSION_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      return isObject(parsed) && typeof parsed.ownerId === "string" && parsed.ownerId !== ownerId;
    } catch {
      return false;
    }
  })();
  claimLocal("absorb", otherSession);
  try {
    store.setItem(DOC_SESSION_KEY, JSON.stringify({ v: 1, ownerId, at: now() }));
  } catch {
    // Not remembered: a drifted item is then attributed as before (to its stamp's owner) only when no other account drifted it.
  }

  const api: DocumentsSync = {
    async sync() {
      const result: DocumentsRunResult = { pushed: [], pulled: [], unavailable: false, error: null };
      if (now() < unavailableUntil) {
        result.unavailable = true;
        return result;
      }
      claimLocal("live");
      restoreShelf(result);
      const baselines = readBaselines();
      try {
        const rows = await rest(
          "GET",
          DOCUMENTS_TABLE,
          new URLSearchParams({ owner_id: `eq.${ownerId}`, select: "doc_key,body,edit_version,updated_at", limit: "50" }),
          undefined,
          null,
        );
        const remote = parseRemote(rows);
        for (const key of DOC_KEYS) {
          try {
            await syncOne(key, remote.get(key), baselines, result);
          } catch (error) {
            const failure = toSyncError(error);
            if (failure.stopsRun || isTableMissing(failure)) throw failure;
            result.error = result.error ?? failure; // a refused document does not stop the others
          }
        }
        lastError = result.error;
      } catch (error) {
        const failure = toSyncError(error);
        if (isTableMissing(failure)) {
          unavailableUntil = now() + retryMs;
          result.unavailable = true;
          lastError = null;
        } else {
          result.error = failure;
          lastError = failure;
        }
      } finally {
        writeBaselines(baselines);
      }
      if (!result.unavailable && !result.error) unavailableUntil = 0;
      return result;
    },
    fingerprint() {
      try {
        const values = readLocal();
        return DOC_KEYS.map((key) => documentHash(key, values[key])).join(".");
      } catch {
        return "";
      }
    },
    hasLocalChange() {
      try {
        return pendingKeys(readLocal(), readBaselines(), readOwners()).length > 0;
      } catch {
        return false;
      }
    },
    getState() {
      let pending = 0;
      try {
        pending = pendingKeys(readLocal(), readBaselines(), readOwners()).length;
      } catch {
        pending = 0;
      }
      const unavailable = now() < unavailableUntil;
      return {
        unavailable,
        pending: unavailable ? 0 : pending,
        error: lastError ? { kind: lastError.kind, message: lastError.message } : null,
      };
    },
    claim() {
      claimLocal("live");
    },
    guestSummary() {
      const out = { recipes: 0, savedPortions: 0, goals: false, preferences: false };
      try {
        const values = readLocal();
        const owners = readOwners();
        const guest = readGuest();
        for (const key of DOC_KEYS) {
          if (isDeviceDoc(key)) continue;
          let n = 0;
          for (const [item, value] of itemEntries(key, values[key])) {
            const id = ownerKey(key, item);
            if (isDefaultField(key, item, value) || owners[id] || guest[id] === undefined) continue;
            n += 1;
          }
          if (key === "custom_recipes") out.recipes = n;
          else if (key === "saved_portions") out.savedPortions = n;
          else if (key === "nutrition_profile") out.goals = n > 0;
          else if (key === "diet_preferences") out.preferences = n > 0;
        }
      } catch {
        // unreadable: nothing is offered
      }
      return out;
    },
    adoptGuest() {
      let values: DocValues;
      try {
        values = readLocal();
      } catch {
        return 0;
      }
      const owners = readOwners();
      const doc = readCopies();
      const guest = readGuest();
      let n = 0;
      for (const key of DOC_KEYS) {
        if (isDeviceDoc(key)) continue;
        for (const [item, value] of itemEntries(key, values[key])) {
          const id = ownerKey(key, item);
          if (isDefaultField(key, item, value) || owners[id] || guest[id] === undefined) continue;
          owners[id] = { o: ownerId, h: hashValue(value) };
          doc.copies[id] = { o: ownerId, v: value };
          delete guest[id];
          n += 1;
        }
      }
      if (n > 0) {
        writeOwners(owners);
        writeCopies(doc);
        writeGuest(guest);
      }
      return n;
    },
  };
  return api;
}
