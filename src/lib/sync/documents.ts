/** Account documents (ticket M2-D1): the small per-account settings that are not diary rows, backed up to the
 *  signed-in account so "sign in" really means "always backed up".
 *
 *    nutrition_profile  the My Goals profile (sex, age, height, weight, activity, goal, pace, first name)
 *    diet_preferences   diet + exclusions
 *    custom_recipes     the person's own recipes
 *    saved_portions     pinned food + portion shortcuts
 *
 *  Each is ONE whole-document row in `account_documents` (migration 202612040008, HELD FOR APPROVAL until the owner
 *  applies it). There is no per-field history, so a document is resolved against what THIS device last synced:
 *
 *    - only this device changed it            → push (conditional on the version we saw: `edit_version=eq.N`);
 *    - only the account changed it            → pull (applied to the device);
 *    - both changed it, or this is the first  → merge, then pull and/or push the merge: an object is merged field by
 *      sync of this device                      field, a list is unioned by `id`. On a FIRST sync the account's copy
 *                                               wins a field/id clash (the guest's profile never overwrites an
 *                                               existing account's); once a device has synced, its own newer change wins.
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
}

export function docsStorageKey(ownerId: string): string {
  return `mike:sync:docs:v1:${ownerId}`;
}

interface Baseline {
  /** hash of the local value when the account last matched it */
  local: string;
  /** hash of the account's value then */
  remote: string;
  version: number;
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
  return documentHash(key, value) === documentHash(key, SPEC[key].empty);
}

function validShape(key: DocKey, value: unknown): boolean {
  return SPEC[key].kind === "list" ? Array.isArray(value) && value.every(hasId) : isObject(value);
}

/** Merge two different values of one document. `first` = this device never synced it (the account wins clashes);
 *  `both` = both sides changed since the last sync (this device's newer change wins clashes). */
export function mergeDocument(key: DocKey, local: unknown, remote: unknown, mode: "first" | "both"): unknown {
  if (isEmptyDocument(key, remote)) return clone(local);
  if (isEmptyDocument(key, local)) return clone(remote);
  if (SPEC[key].kind === "object") {
    const a = isObject(local) ? local : {};
    const b = isObject(remote) ? remote : {};
    return clone(mode === "first" ? { ...a, ...b } : { ...b, ...a });
  }
  const winner = (mode === "first" ? remote : local) as Array<{ id: string }>;
  const loser = (mode === "first" ? local : remote) as Array<{ id: string }>;
  const ids = new Set(winner.map((item) => item.id));
  // Keep the account's order, then append what only this device has.
  const ordered = mode === "first" ? [...winner, ...loser.filter((item) => !ids.has(item.id))] : [...loser.filter((item) => !ids.has(item.id)), ...winner];
  return clone(ordered);
}

function isTableMissing(error: SyncError): boolean {
  return error.kind === "client" && (error.status === 404 || error.code === "42P01" || (error.code?.startsWith("PGRST2") ?? false));
}

/* ------------------------------------------------------------------ the sync */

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

  function readLocal(): DocValues {
    return local.read();
  }

  function pendingKeys(values: DocValues, baselines: BaselineMap): DocKey[] {
    return DOC_KEYS.filter((key) => {
      const base = baselines[key];
      const hash = documentHash(key, values[key]);
      return base ? base.local !== hash : !isEmptyDocument(key, values[key]);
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
    const current = readLocal()[key];
    const localHash = documentHash(key, current);
    const base = baselines[key];

    if (!remote) {
      if (isEmptyDocument(key, current)) return;
      const version = await insert(key, current);
      if (version !== null) {
        baselines[key] = { local: localHash, remote: localHash, version };
        result.pushed.push(key);
      }
      return;
    }

    const remoteHash = documentHash(key, remote.value);
    if (localHash === remoteHash) {
      baselines[key] = { local: localHash, remote: remoteHash, version: remote.version };
      return;
    }

    const localChanged = !base || base.local !== localHash;
    const remoteChanged = !base || base.remote !== remoteHash;
    if (!localChanged && !remoteChanged) return; // normalised differently on each side; stable, nothing to do

    if (!localChanged) {
      local.write(key, remote.value);
      const after = readLocal()[key];
      baselines[key] = { local: documentHash(key, after), remote: remoteHash, version: remote.version };
      result.pulled.push(key);
      return;
    }

    if (!remoteChanged) {
      const version = await patch(key, current, remote.version);
      if (version !== null) {
        baselines[key] = { local: localHash, remote: localHash, version };
        result.pushed.push(key);
      }
      return;
    }

    // Both sides moved (or this device never synced it): merge, then bring each side to the merge.
    const merged = mergeDocument(key, current, remote.value, base ? "both" : "first");
    const mergedHash = documentHash(key, merged);
    let writtenHash = localHash;
    if (mergedHash !== localHash) {
      local.write(key, merged);
      writtenHash = documentHash(key, readLocal()[key]);
      result.pulled.push(key);
    }
    if (mergedHash !== remoteHash) {
      const version = await patch(key, merged, remote.version);
      if (version === null) {
        baselines[key] = { local: writtenHash, remote: remoteHash, version: remote.version }; // account moved: next run resolves
        return;
      }
      baselines[key] = { local: writtenHash, remote: mergedHash, version };
      result.pushed.push(key);
      return;
    }
    baselines[key] = { local: writtenHash, remote: remoteHash, version: remote.version };
  }

  const api: DocumentsSync = {
    async sync() {
      const result: DocumentsRunResult = { pushed: [], pulled: [], unavailable: false, error: null };
      if (now() < unavailableUntil) {
        result.unavailable = true;
        return result;
      }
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
        return pendingKeys(readLocal(), readBaselines()).length > 0;
      } catch {
        return false;
      }
    },
    getState() {
      let pending = 0;
      try {
        pending = pendingKeys(readLocal(), readBaselines()).length;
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
  };
  return api;
}
