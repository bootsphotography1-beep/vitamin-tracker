/** Sync core · pure merge rules. No I/O, no clock reads (callers pass `now`).
 *
 *  R6-SYNC: per entry / custom food the HIGHER `edit_version` wins and NO client clock decides anything. At the same
 *  version with different content (two devices each made the next version from the same base) the SERVER copy wins: in
 *  these functions `remote` is the server's row, so `remote` wins ties. Nothing is ever dropped silently: every row that
 *  loses to a different winner is returned in `overridden` so a caller can surface it (the app keeps it as a copy). */

import { parseTime, sameInstant, toIso, type SyncCustomFood, type SyncDay, type SyncEntry } from "./types";

interface Versioned {
  editVersion: number;
  updatedAt: string;
  deletedAt: string | null;
}

/** > 0 when `a` is newer than `b`, < 0 when older, 0 when the versions are equal. `edit_version` is the only input: no
 *  timestamp (a client clock) ever decides which of two devices' changes is newer (R6-SYNC). */
export function compareVersions(a: Versioned, b: Versioned): number {
  return a.editVersion - b.editVersion;
}

/** Ordering of two queued edits of the SAME row on THIS device (two tabs of one session share one clock): version, then the
 *  later local edit time, then a tombstone. Used only to pick which of two local queue copies to keep, never to decide
 *  between two devices. */
export function compareLocalEdits(a: Versioned, b: Versioned): number {
  if (a.editVersion !== b.editVersion) return a.editVersion - b.editVersion;
  const ta = parseTime(a.updatedAt);
  const tb = parseTime(b.updatedAt);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
  const aDeleted = a.deletedAt != null;
  const bDeleted = b.deletedAt != null;
  if (aDeleted !== bDeleted) return aDeleted ? 1 : -1;
  return 0;
}

export type MergeSource = "local" | "remote" | "same";

export interface Overridden<T> {
  loser: T;
  winner: T;
  /** True when a live row lost to a tombstone, or grams/meal differed. */
  material: boolean;
}

export interface MergeResult<T> {
  value: T;
  source: MergeSource;
  overridden: Overridden<T> | null;
}

/** Content equality ignoring updated_at (a push restamps it). */
export function sameEntryContent(a: SyncEntry, b: SyncEntry): boolean {
  return (
    a.editVersion === b.editVersion &&
    (a.deletedAt != null) === (b.deletedAt != null) &&
    a.grams === b.grams &&
    a.meal === b.meal &&
    sameInstant(a.addedAt, b.addedAt) &&
    a.date === b.date
  );
}

export function mergeEntry(local: SyncEntry, remote: SyncEntry): MergeResult<SyncEntry> {
  // Same version and content: keep local (it may already carry a newer wire stamp).
  if (sameEntryContent(local, remote)) return { value: local, source: "same", overridden: null };
  // Same version, different content (two devices each made the next version from the same base): the SERVER's row wins on
  // every device, so they converge on the one copy the server holds and the local value is handed back as `overridden`.
  const winnerIsLocal = compareVersions(local, remote) > 0;
  const winner = winnerIsLocal ? local : remote;
  const loser = winnerIsLocal ? remote : local;
  const material = (loser.deletedAt == null && winner.deletedAt != null) || loser.grams !== winner.grams || loser.meal !== winner.meal;
  return {
    value: winner,
    source: winnerIsLocal ? "local" : "remote",
    overridden: { loser, winner, material },
  };
}

export interface MergeEntriesResult {
  merged: SyncEntry[];
  /** Rows whose merged value differs from the local row (apply these locally). */
  toApply: SyncEntry[];
  /** Local rows that beat the remote row or have no remote twin (push these). */
  toPush: SyncEntry[];
  overridden: Overridden<SyncEntry>[];
}

/** Merge two entry sets by `clientEntryId`. Pure; input order is preserved
 *  for local rows, remote-only rows are appended. */
export function mergeEntries(local: readonly SyncEntry[], remote: readonly SyncEntry[]): MergeEntriesResult {
  const remoteById = new Map(remote.map((entry) => [entry.clientEntryId, entry]));
  const seen = new Set<string>();
  const merged: SyncEntry[] = [];
  const toApply: SyncEntry[] = [];
  const toPush: SyncEntry[] = [];
  const overridden: Overridden<SyncEntry>[] = [];
  for (const entry of local) {
    seen.add(entry.clientEntryId);
    const twin = remoteById.get(entry.clientEntryId);
    if (!twin) {
      merged.push(entry);
      toPush.push(entry);
      continue;
    }
    const result = mergeEntry(entry, twin);
    merged.push(result.value);
    if (result.source === "remote") toApply.push(result.value);
    if (result.source === "local") toPush.push(result.value);
    if (result.overridden) overridden.push(result.overridden);
  }
  for (const entry of remote) {
    if (seen.has(entry.clientEntryId)) continue;
    merged.push(entry);
    toApply.push(entry);
  }
  return { merged, toApply, toPush, overridden };
}

/** Every synced column of a custom food (name, serving, tombstone and each nutrient), ignoring version and stamps. Two
 *  devices that wrote the SAME edit_version are the same food only if all of this matches (S-02-R5). */
export function sameCustomContent(a: SyncCustomFood, b: SyncCustomFood): boolean {
  if ((a.deletedAt != null) !== (b.deletedAt != null)) return false;
  if (a.name !== b.name || a.servingGrams !== b.servingGrams || a.servingLabel !== b.servingLabel) return false;
  const keys = new Set([...Object.keys(a.perServing), ...Object.keys(b.perServing)]);
  for (const key of keys) {
    if ((a.perServing[key as keyof typeof a.perServing] ?? null) !== (b.perServing[key as keyof typeof b.perServing] ?? null)) return false;
  }
  // The rest of the amounts only count when both sides carry the full map (one from a server without the column has none).
  if (a.fullPerServing && b.fullPerServing && !sameAmounts(a.fullPerServing, b.fullPerServing)) return false;
  // So does the sharing choice: a side that does not know it is not a different food.
  if (typeof a.shareOptOut === "boolean" && typeof b.shareOptOut === "boolean" && a.shareOptOut !== b.shareOptOut) return false;
  return true;
}

/** Two per-serving maps hold the same known amounts (an absent amount and a blank one are the same: unknown). */
export function sameAmounts(a: Readonly<Record<string, number | null | undefined>>, b: Readonly<Record<string, number | null | undefined>>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if ((a[key] ?? null) !== (b[key] ?? null)) return false;
  return true;
}

export function mergeCustomFood(local: SyncCustomFood, remote: SyncCustomFood): MergeResult<SyncCustomFood> {
  const order = compareVersions(local, remote);
  const sameContent = local.editVersion === remote.editVersion && sameCustomContent(local, remote);
  if (sameContent) return { value: local, source: "same", overridden: null };
  if (order > 0) {
    return { value: local, source: "local", overridden: { loser: remote, winner: local, material: true } };
  }
  // Remote wins: take its columns but KEEP the local-only extras, and a sharing choice the remote row does not have.
  const shareOptOut = remote.shareOptOut ?? local.shareOptOut;
  const value: SyncCustomFood = { ...remote, ...(shareOptOut !== undefined ? { shareOptOut } : {}), ...(local.extra ? { extra: local.extra } : {}) };
  return { value, source: "remote", overridden: { loser: local, winner: value, material: true } };
}

export function mergeCustomFoods(local: readonly SyncCustomFood[], remote: readonly SyncCustomFood[]) {
  const remoteById = new Map(remote.map((food) => [food.clientId, food]));
  const seen = new Set<string>();
  const merged: SyncCustomFood[] = [];
  const toApply: SyncCustomFood[] = [];
  const toPush: SyncCustomFood[] = [];
  for (const food of local) {
    seen.add(food.clientId);
    const twin = remoteById.get(food.clientId);
    if (!twin) {
      merged.push(food);
      toPush.push(food);
      continue;
    }
    const result = mergeCustomFood(food, twin);
    merged.push(result.value);
    if (result.source === "remote") toApply.push(result.value);
    if (result.source === "local") toPush.push(result.value);
  }
  for (const food of remote) {
    if (seen.has(food.clientId)) continue;
    merged.push(food);
    toApply.push(food);
  }
  return { merged, toApply, toPush };
}

/** Days have no edit_version column, so this is the one place a timestamp still orders two writes: the later `updated_at`
 *  wins; a completed day is only un-completed by a strictly later write. (A server `edit_version` on `diary_days` would
 *  remove it; see the R6-SYNC report.) */
export function mergeDay(local: SyncDay, remote: SyncDay): MergeResult<SyncDay> {
  const tl = parseTime(local.updatedAt);
  const tr = parseTime(remote.updatedAt);
  if (sameInstant(local.completedAt, remote.completedAt) && local.timezone === remote.timezone) {
    return { value: local, source: "same", overridden: null };
  }
  const remoteWins = Number.isFinite(tr) && (!Number.isFinite(tl) || tr > tl);
  return {
    value: remoteWins ? remote : local,
    source: remoteWins ? "remote" : "local",
    overridden: { loser: remoteWins ? local : remote, winner: remoteWins ? remote : local, material: true },
  };
}

/* ------------------------------------------------------------------ first sign-in union */

export interface UnionResult {
  entries: SyncEntry[];
  /** Local rows the account has never seen. */
  localOnly: SyncEntry[];
  /** Account rows this device has never seen. */
  remoteOnly: SyncEntry[];
  /** Present on both sides (merged by the normal rules). */
  both: number;
  overridden: Overridden<SyncEntry>[];
}

/** First sign-in with a local diary: keep EVERY entry from both sides. The
 *  same `clientEntryId` on both sides is merged by the normal rules; two
 *  different ids that describe the same meal are deliberately NOT collapsed
 *  (dropping food is the worse failure). */
export function unionDiaries(local: readonly SyncEntry[], remote: readonly SyncEntry[]): UnionResult {
  const result = mergeEntries(local, remote);
  const remoteIds = new Set(remote.map((entry) => entry.clientEntryId));
  const localIds = new Set(local.map((entry) => entry.clientEntryId));
  return {
    entries: result.merged,
    localOnly: local.filter((entry) => !remoteIds.has(entry.clientEntryId)),
    remoteOnly: remote.filter((entry) => !localIds.has(entry.clientEntryId)),
    both: local.filter((entry) => remoteIds.has(entry.clientEntryId)).length,
    overridden: result.overridden,
  };
}

/* ------------------------------------------------------------------ edit helpers */

/** An edit. Only grams/meal/addedAt can change remotely (immutable snapshot
 *  trigger); every edit bumps edit_version and restamps updated_at. */
export function editEntry(
  entry: SyncEntry,
  patch: Partial<Pick<SyncEntry, "grams" | "meal" | "addedAt">>,
  now: number,
): SyncEntry {
  return { ...entry, ...patch, editVersion: entry.editVersion + 1, updatedAt: toIso(now) };
}

/** Soft delete: a tombstone with a bumped version. Never a hard delete. */
export function softDeleteEntry(entry: SyncEntry, now: number): SyncEntry {
  return { ...entry, deletedAt: toIso(now), editVersion: entry.editVersion + 1, updatedAt: toIso(now) };
}

/** Undo a delete: a live row with a version higher than the tombstone. */
export function restoreEntry(entry: SyncEntry, now: number): SyncEntry {
  return { ...entry, deletedAt: null, editVersion: entry.editVersion + 1, updatedAt: toIso(now) };
}

export function softDeleteCustomFood(food: SyncCustomFood, now: number): SyncCustomFood {
  return { ...food, deletedAt: toIso(now), editVersion: food.editVersion + 1, updatedAt: toIso(now) };
}
