/** Shadow foods · the observable store (ticket S3). Framework-free: `subscribe` / `getSnapshot` plug straight into
 *  React's `useSyncExternalStore`. Every write installs a NEW state object (so a snapshot is only ever replaced, never
 *  mutated), and a write that changes nothing keeps the old one, so React does not re-render for it.
 *
 *  The store holds only what the signed-in account's own pull returned (pending rows in the day window) plus the
 *  optimistic edits in flight. It is bound to one owner; `clear()` (sign-out, account switch) drops everything. */

import { SHADOW_FOOD_MEALS, type ShadowFood, type ShadowFoodMeal } from "./types";

export interface ShadowFoodState {
  /** The account the rows belong to, or null when nothing is bound (guest, signed out, not attached). */
  ownerId: string | null;
  rows: readonly ShadowFood[];
  /** A pull is in flight. */
  loading: boolean;
}

export interface ShadowFoodStore {
  getSnapshot(): ShadowFoodState;
  subscribe(listener: () => void): () => void;
  /** Bind the store to an owner. A different owner (or null) drops every row first. */
  bind(ownerId: string | null): void;
  /** Replace the rows (a pull result). Sorted into the stable order on the way in. */
  setRows(rows: readonly ShadowFood[]): void;
  /** Remove one row (optimistic "added" / "dismissed"). Returns the removed row, or null. */
  removeRow(id: string): ShadowFood | null;
  /** Put a row back (rollback). A row with the same id is replaced, never duplicated. */
  putRow(row: ShadowFood): void;
  setLoading(loading: boolean): void;
  /** Sign-out / detach: no owner, no rows, not loading. */
  clear(): void;
}

const EMPTY_STATE: ShadowFoodState = Object.freeze({ ownerId: null, rows: Object.freeze([]) as readonly ShadowFood[], loading: false });

/** The stable order the UI shows: creation time, then the food's name, then id (so equal keys never swap places). */
export function compareShadowFoods(a: ShadowFood, b: ShadowFood): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.foodName !== b.foodName) return a.foodName < b.foodName ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function createShadowFoodStore(): ShadowFoodStore {
  let state: ShadowFoodState = EMPTY_STATE;
  const listeners = new Set<() => void>();

  function set(next: ShadowFoodState): void {
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    bind(ownerId) {
      if (state.ownerId === ownerId) return;
      set({ ownerId, rows: EMPTY_STATE.rows, loading: false });
    },
    setRows(rows) {
      const sorted = Object.freeze([...rows].sort(compareShadowFoods));
      set({ ...state, rows: sorted });
    },
    removeRow(id) {
      const found = state.rows.find((row) => row.id === id) ?? null;
      if (!found) return null;
      set({ ...state, rows: Object.freeze(state.rows.filter((row) => row.id !== id)) });
      return found;
    },
    putRow(row) {
      const rest = state.rows.filter((other) => other.id !== row.id);
      set({ ...state, rows: Object.freeze([...rest, row].sort(compareShadowFoods)) });
    },
    setLoading(loading) {
      if (state.loading === loading) return;
      set({ ...state, loading });
    },
    clear() {
      set(EMPTY_STATE);
    },
  };
}

export interface ShadowFoodDay {
  /** Breakfast, lunch, dinner, snacks (every key present, possibly empty). */
  byMeal: Record<ShadowFoodMeal, ShadowFood[]>;
  /** Suggestions that name no meal (`meal: null`). */
  unassigned: ShadowFood[];
  /** Every pending suggestion for the day, in stable order. */
  all: ShadowFood[];
  count: number;
}

/** The pending suggestions for one local day, grouped by meal. Pure. */
export function selectShadowFoodsForDay(rows: readonly ShadowFood[], dayKey: string): ShadowFoodDay {
  const byMeal = Object.fromEntries(SHADOW_FOOD_MEALS.map((meal) => [meal, [] as ShadowFood[]])) as Record<ShadowFoodMeal, ShadowFood[]>;
  const unassigned: ShadowFood[] = [];
  const all: ShadowFood[] = [];
  for (const row of [...rows].sort(compareShadowFoods)) {
    if (row.forDate !== dayKey || row.status !== "pending") continue;
    all.push(row);
    if (row.meal === null) unassigned.push(row);
    else byMeal[row.meal].push(row);
  }
  return { byMeal, unassigned, all, count: all.length };
}
