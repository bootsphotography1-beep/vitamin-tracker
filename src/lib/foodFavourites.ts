import { useEffect, useState, useSyncExternalStore } from "react";
import { preloadCatalogFor } from "../data/catalogAccess";
import type { QuickLogPick } from "./quickLog";
import type { DiaryEntry, SavedPortion } from "./storage";

/** Favourite foods: foods the person starred. Stored by id (never by
 *  nutrition snapshot) so a favourite always resolves to the live record, with
 *  just enough of the name to render an honest "no longer available" row when
 *  the record cannot be found after a reload.
 *
 *  Kept in its own device key, separate from the diary store, so starring never
 *  touches a diary write and a failed write can never lose a logged food. */
export const FAVOURITES_KEY = "mike:favourite-foods:v1";

export interface FavouriteFood {
  foodId: string;
  name: string;
  qualifier?: string;
  starredAt: number;
}

export interface FavouriteInput {
  foodId: string;
  name: string;
  qualifier?: string;
}

/** Newest star first, one row per food, anything malformed dropped. */
export function parseFavourites(raw: string | null | undefined): FavouriteFood[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: FavouriteFood[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const { foodId, name, qualifier, starredAt } = item as Record<string, unknown>;
    if (typeof foodId !== "string" || !foodId || seen.has(foodId)) continue;
    if (typeof name !== "string" || !name.trim()) continue;
    seen.add(foodId);
    out.push({
      foodId,
      name,
      ...(typeof qualifier === "string" && qualifier ? { qualifier } : {}),
      starredAt: typeof starredAt === "number" && Number.isFinite(starredAt) ? starredAt : 0,
    });
  }
  return out.sort((a, b) => b.starredAt - a.starredAt);
}

export function isFavouriteIn(list: readonly FavouriteFood[], foodId: string): boolean {
  return list.some((fav) => fav.foodId === foodId);
}

/** Add the food, or take it back out when it is already starred. */
export function toggleFavouriteIn(
  list: readonly FavouriteFood[],
  food: FavouriteInput,
  now: number,
): FavouriteFood[] {
  if (isFavouriteIn(list, food.foodId)) return list.filter((fav) => fav.foodId !== food.foodId);
  return [
    {
      foodId: food.foodId,
      name: food.name,
      ...(food.qualifier ? { qualifier: food.qualifier } : {}),
      starredAt: now,
    },
    ...list,
  ];
}

// ---- the device store -------------------------------------------------------

const EMPTY: FavouriteFood[] = [];
let cache: { raw: string | null; list: FavouriteFood[] } = { raw: null, list: EMPTY };
/** Used only when the device refuses the write, so the star still works for
 *  this session instead of silently doing nothing. */
let fallback: FavouriteFood[] | null = null;
const listeners = new Set<() => void>();

function readRaw(): string | null | undefined {
  try {
    return localStorage.getItem(FAVOURITES_KEY);
  } catch {
    return undefined;
  }
}

/** A stable snapshot: the same array until the stored value changes. */
export function readFavourites(): FavouriteFood[] {
  const raw = readRaw();
  if (raw === undefined) return fallback ?? EMPTY;
  if (raw === cache.raw) return cache.list;
  cache = { raw, list: raw ? parseFavourites(raw) : EMPTY };
  fallback = null;
  return cache.list;
}

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function write(next: FavouriteFood[]): void {
  try {
    localStorage.setItem(FAVOURITES_KEY, JSON.stringify(next));
    fallback = null;
  } catch {
    fallback = next;
  }
  emit();
}

/** Returns true when the food is now a favourite. */
export function toggleFavourite(food: FavouriteInput, now: number = Date.now()): boolean {
  const next = toggleFavouriteIn(readFavourites(), food, now);
  write(next);
  return isFavouriteIn(next, food.foodId);
}

export function isFavourite(foodId: string): boolean {
  return isFavouriteIn(readFavourites(), foodId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === FAVOURITES_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The starred foods, newest first. Re-renders when any star changes. */
export function useFavouriteFoods(): FavouriteFood[] {
  return useSyncExternalStore(subscribe, readFavourites, () => EMPTY);
}

/** A favourite whose record lives in the lazily loaded USDA catalogue cannot
 *  resolve on the first paint after a reload. This loads the catalogue when a
 *  favourite needs it and returns a counter that changes once it is ready, so
 *  callers can include it in their memo inputs. */
export function useFavouriteCatalogReady(favourites: readonly FavouriteFood[]): number {
  const [ready, setReady] = useState(0);
  const key = favourites.map((fav) => fav.foodId).join("|");
  useEffect(() => {
    if (!key) return undefined;
    let active = true;
    preloadCatalogFor(key.split("|")).then(
      () => { if (active) setReady((n) => n + 1); },
      () => undefined,
    );
    return () => { active = false; };
  }, [key]);
  return ready;
}

// ---- adding a favourite through the normal Quick Log ------------------------

export type FavouriteAdd =
  | { kind: "pick"; pick: QuickLogPick; grams: number }
  /** The food has never been logged or saved at an amount, so Quick Log has no
   *  honest portion to add: the row opens the portion page instead. */
  | { kind: "choose" };

/** How a favourite joins the Quick Log batch. It reuses the portion the person
 *  last logged (a Recent pick) or last saved (a Saved pick), so the batch,
 *  the "included" state and the commit are exactly the ones the other lists
 *  already use. */
export function favouriteAdd(
  foodId: string,
  diary: readonly DiaryEntry[],
  savedPortions: readonly SavedPortion[],
): FavouriteAdd {
  let latest: DiaryEntry | undefined;
  for (const entry of diary) {
    if (entry.foodId !== foodId || !Number.isFinite(entry.grams) || entry.grams <= 0) continue;
    if (!latest || entry.addedAt > latest.addedAt) latest = entry;
  }
  if (latest) return { kind: "pick", pick: { kind: "recent", foodId, grams: latest.grams }, grams: latest.grams };

  let saved: SavedPortion | undefined;
  for (const portion of savedPortions) {
    if (portion.foodId !== foodId || !Number.isFinite(portion.grams) || portion.grams <= 0) continue;
    if (!saved || portion.savedAt > saved.savedAt) saved = portion;
  }
  if (saved) return { kind: "pick", pick: { kind: "saved", savedId: saved.id }, grams: saved.grams };

  return { kind: "choose" };
}
