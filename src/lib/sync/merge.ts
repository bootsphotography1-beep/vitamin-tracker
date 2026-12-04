/** Sync core · pure merge rules. No I/O, no clock reads (callers pass `now`).
 *
 *  Plan §8.3: per entry, the HIGHER `edit_version` wins, then the LATER
 *  `updated_at`. Two tie-breakers keep the result deterministic on every
 *  device: a tombstone beats a live row, then the local copy is kept.
 *  Nothing is ever dropped silently: every row that loses to a different
 *  winner is returned in `overridden` so a caller can surface it. */

import { parseTime, sameInstant, toIso, type SyncCustomFood, type SyncDay, type SyncEntry } from "./types";

interface Versioned {
  editVersion: number;
  updatedAt: string;
  deletedAt: string | null;
}

/** > 0 when `a` is newer than `b`, < 0 when older, 0 when indistinguishable. */
export function compareVersions(a: Versioned, b: Versioned): number {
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
  let order = compareVersions(local, remote);
  if (order === 0) {
    // Same version, same stamp, different content (two devices raced): pick
    // the same winner on every device so they converge instead of swapping.
    // Instants, not raw text: the same moment written two ways must not decide the winner.
    const a = `${local.grams}|${local.meal}|${parseTime(local.addedAt) || local.addedAt}`;
    const b = `${remote.grams}|${remote.meal}|${parseTime(remote.addedAt) || remote.addedAt}`;
    order = a < b ? -1 : 1;
  }
  const winnerIsLocal = order > 0;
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
  return true;
}

export function mergeCustomFood(local: SyncCustomFood, remote: SyncCustomFood): MergeResult<SyncCustomFood> {
  const order = compareVersions(local, remote);
  const sameContent =
    local.editVersion === remote.editVersion &&
    (local.deletedAt != null) === (remote.deletedAt != null) &&
    local.name === remote.name &&
    local.servingGrams === remote.servingGrams &&
    local.servingLabel === remote.servingLabel;
  if (sameContent) return { value: local, source: "same", overridden: null };
  if (order >= 0) {
    return { value: local, source: "local", overridden: { loser: remote, winner: local, material: true } };
  }
  // Remote wins: take its columns but KEEP the local-only extras.
  const value: SyncCustomFood = { ...remote, ...(local.extra ? { extra: local.extra } : {}) };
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

/** Days have no edit_version: the later `updated_at` wins; a completed day is
 *  only un-completed by a strictly later write. */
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
