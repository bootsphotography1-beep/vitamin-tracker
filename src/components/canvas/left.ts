import { useEffect, useMemo, type Context } from "react";
import type { MapScope } from "../../lib/train/muscleMap";
import type { MuscleGroup } from "../../lib/train/types";
import { TrainNavContext, useTrainNav, type TrainNav, type TrainRoute } from "../train/nav";

/** Where somebody was when they opened a page from here. Train shows one page at a time, so without this the way back would start over at this week. */
interface Left { train: { week: string | null } | null; muscles: { scope: MapScope; key: string | null; selected: MuscleGroup | null } | null }
const left: Left = { train: null, muscles: null };
/** Home Screen links request this week regardless of the last in-app drill-down. */
export function resetTrainBookmarks() {
  left.train = null;
  left.muscles = null;
}
export const wasAt = <K extends keyof Left>(page: K): Left[K] => left[page];

/** The navigation for a page's parts: the same one, which also remembers the place. Coming back uses the memory up, so a fresh visit starts fresh. */
export function useBookmark<K extends keyof Left>(page: K, now: NonNullable<Left[K]>, live = true): TrainNav {
  const nav = useTrainNav();
  useEffect(() => { if (live) left[page] = null; }, [page, live]);
  return useMemo(() => ({ ...nav, push: (route: TrainRoute) => { if (page === "train") left.muscles = null; left[page] = now as Left[K]; nav.push(route); } }), [nav, page, now]);
}
export const Bookmarked: Context<TrainNav | null>["Provider"] = TrainNavContext.Provider;
