/** Account documents (ticket M2-D1, round 2): the small per-account settings that are not diary rows, backed up to the
 *  signed-in account so "sign in" really means "always backed up".
 *
 *    nutrition_profile  the My Goals profile (sex, age, height, weight, activity, goal, pace, first name)
 *    diet_preferences   diet + exclusions
 *    custom_recipes     the person's own recipes
 *    saved_portions     pinned food + portion shortcuts
 *
 *  Each is ONE row in `account_documents` (migration 202612040008, HELD FOR APPROVAL until the owner applies it) whose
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
 *    - an item with no stamp (made as a guest, or before this existed) is adopted by the account that signs in: the
 *      documented first-sign-in union;
 *    - an item stamped with ANOTHER account is invisible to this account's sync: never pushed (not even one field of
 *      it), never counted as pending, never treated as deleted. It stays on the device, and only an explicit edit made
 *      while this account is signed in (or this account's own copy replacing it) changes who owns it.
 *
 *  The table may not exist yet: a 404 / PGRST2xx / 42P01 answer means "keep these on the device" (`unavailable`),
 *  it is NOT an error of the diary sync, and it is retried after `unavailableRetryMs`. Guests never build one of
 *  these (the provider creates no controller for them), so a guest makes ZERO requests. */

import { hashValue } from "../hash";
import type { RestRequest } from "./client";
import type { KeyValueStore } from "./outbox";
import { SyncError, toIso, toSyncError } from "./types";

export const DOC_KEYS = ["nutrition_profile", "diet_preferences", "custom_recipes", "saved_portions"] as const;
export type DocKey = (typeof DOC_KEYS)[number];
export type DocValues = Record<DocKey, unknown>;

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
};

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
}

export function docsStorageKey(ownerId: string): string {
  return `mike:sync:docs:v1:${ownerId}`;
}

/** Device-level (NOT per account, survives sign-out): which account each local document item belongs to. */
export const DOC_OWNERS_KEY = "mike:sync:doc-owners:v1";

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
      else pick = clash === "local" ? "l" : "r";
    } else if (!inL) pick = "r";
    else if (!inR) pick = "l";
    else if (clash === "remote" && k in defaults && hashValue(defaults[k]) === rh && lh !== rh) pick = "l"; // the account only holds the default
    else pick = clash === "local" ? "l" : "r";
    if (pick === "l") out.push([k, l.get(k)]);
    else if (pick === "r") out.push([k, r.get(k)]);
  }
  return out;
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
      // Not remembered: items then count as nobody's and are adopted by the next account to sign in — but only after
      // this account's own claim, which runs on every sync, so this account's items are stamped again first.
    }
  }
  const ownerKey = (key: DocKey, item: string): string => `${key}:${item}`;

  /** Stamp the items on this device. `live` = this account is in use right now: an item it has edited (or that nobody
   *  owned) becomes its own. `absorb` (when this sync is created, before anything could have been edited in this
   *  session) only records that another account's item drifted while signed out — it keeps its owner. */
  function claimLocal(mode: "live" | "absorb"): void {
    let values: DocValues;
    try {
      values = local.read();
    } catch {
      return;
    }
    const owners = readOwners();
    let changed = false;
    for (const key of DOC_KEYS) {
      const live = new Set<string>();
      for (const [item, value] of itemEntries(key, values[key])) {
        if (isDefaultField(key, item, value)) continue;
        const id = ownerKey(key, item);
        live.add(id);
        const h = hashValue(value);
        const entry = owners[id];
        if (!entry || (entry.o !== ownerId && mode === "live" && entry.h !== h)) {
          owners[id] = { o: ownerId, h };
          changed = true;
        } else if (entry.h !== h) {
          entry.h = h;
          changed = true;
        }
      }
      for (const id of Object.keys(owners)) {
        if (id.startsWith(`${key}:`) && !live.has(id)) {
          delete owners[id];
          changed = true;
        }
      }
    }
    if (changed) writeOwners(owners);
  }

  /** After a write: every item that is part of the merge is now this account's (it was pulled from, or equals, its
   *  copy); an item that is no longer on the device loses its stamp. */
  function restamp(key: DocKey, ownedItems: ReadonlySet<string>): void {
    let fresh: unknown;
    try {
      fresh = local.read()[key];
    } catch {
      return;
    }
    const owners = readOwners();
    const live = new Set<string>();
    for (const [item, value] of itemEntries(key, fresh)) {
      if (isDefaultField(key, item, value)) continue;
      const id = ownerKey(key, item);
      live.add(id);
      if (ownedItems.has(item)) owners[id] = { o: ownerId, h: hashValue(value) };
    }
    for (const id of Object.keys(owners)) if (id.startsWith(`${key}:`) && !live.has(id)) delete owners[id];
    writeOwners(owners);
  }

  function splitOwned(key: DocKey, value: unknown, owners: OwnerMap): Split {
    const mine: Array<[string, unknown]> = [];
    const foreign: Array<[string, unknown]> = [];
    for (const entry of itemEntries(key, value)) {
      const owner = owners[ownerKey(key, entry[0])];
      (owner && owner.o !== ownerId ? foreign : mine).push(entry);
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

  claimLocal("absorb");

  const api: DocumentsSync = {
    async sync() {
      const result: DocumentsRunResult = { pushed: [], pulled: [], unavailable: false, error: null };
      if (now() < unavailableUntil) {
        result.unavailable = true;
        return result;
      }
      claimLocal("live");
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
  };
  return api;
}
