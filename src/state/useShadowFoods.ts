/** Shadow foods (ticket S3) · the read/write hook the Mike UI uses. The data and the calls live in `src/lib/shadowFoods`;
 *  this file only binds them to React.
 *
 *    const shadow = useShadowFoods(dayKey);   // dayKey: local day, YYYY-MM-DD
 *    shadow.byMeal.lunch                      // pending suggestions for that day, per meal
 *    shadow.unassigned                        // suggestions that name no meal
 *    await shadow.markAdded(id) / shadow.dismiss(id)
 *
 *  Guests and signed-out users get an empty result, `isLoading: false`, and their calls do nothing: no request is made.
 *  Nothing here writes to the diary; the suggestion carries no serving size, so none is shown. */

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { isUuid } from "../lib/sync";
import {
  getShadowFoodService,
  readBloodBuddySuggestionsEnabled,
  selectShadowFoodsForDay,
  shadowFoodStore,
  type ShadowFood,
  type ShadowFoodMeal,
} from "../lib/shadowFoods";
import { useAuthOptional } from "./AuthContext";

export type { ShadowFood, ShadowFoodMeal, ShadowFoodStatus } from "../lib/shadowFoods";

export interface UseShadowFoodsResult {
  /** Pending suggestions for `dayKey`, grouped by meal (every meal key present). Stable order: created_at, then food name. */
  byMeal: Record<ShadowFoodMeal, ShadowFood[]>;
  /** Pending suggestions for `dayKey` that name no meal. */
  unassigned: ShadowFood[];
  /** Every pending suggestion for `dayKey`. */
  all: ShadowFood[];
  /** `all.length`. */
  count: number;
  /** A pull is in flight for the signed-in account. */
  isLoading: boolean;
  /** Mark added. Resolves once the server has it; rejects (and the row comes back) when the write fails. */
  markAdded(id: string): Promise<void>;
  /** Dismiss. Same behaviour as `markAdded`. */
  dismiss(id: string): Promise<void>;
}

export function useShadowFoods(dayKey: string): UseShadowFoodsResult {
  const auth = useAuthOptional();
  const userId = auth && auth.status === "authenticated" && auth.user && isUuid(auth.user.id) ? auth.user.id : null;
  const state = useSyncExternalStore(shadowFoodStore.subscribe, shadowFoodStore.getSnapshot, shadowFoodStore.getSnapshot);
  // Rows are only ever shown for the account they were pulled for: a guest, or another account, sees none.
  const visible = readBloodBuddySuggestionsEnabled() && userId !== null && state.ownerId === userId;

  const day = useMemo(() => selectShadowFoodsForDay(visible ? state.rows : [], dayKey), [visible, state.rows, dayKey]);

  const markAdded = useCallback(
    async (id: string): Promise<void> => {
      if (!visible) return;
      await getShadowFoodService()?.markAdded(id);
    },
    [visible],
  );
  const dismiss = useCallback(
    async (id: string): Promise<void> => {
      if (!visible) return;
      await getShadowFoodService()?.dismiss(id);
    },
    [visible],
  );

  return {
    byMeal: day.byMeal,
    unassigned: day.unassigned,
    all: day.all,
    count: day.count,
    isLoading: visible && state.loading,
    markAdded,
    dismiss,
  };
}
