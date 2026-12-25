import { createContext, useContext } from "react";

/**
 * Train's pushed pages. The Train tab shows one route at a time inside a
 * SlideStackView, so every page gets the shared push/back motion and a 1:1
 * left-edge swipe back. "X just goes back"; nothing here ever asks to confirm.
 */
export type TrainRoute =
  | { name: "home" }
  | { name: "plans" }
  /** Create (no id) or edit a custom plan. */
  | { name: "plan"; id?: string }
  /** Weekly stats; `week` is the Monday (YYYY-MM-DD), default this week. */
  | { name: "stats"; week?: string }
  | { name: "history" }
  /** The muscle map; `week` is the Monday to open on, which only the canvas preview reads. */
  | { name: "muscles"; week?: string }
  /** Bring workouts over from another app. */
  | { name: "import" }
  | { name: "session"; id: string }
  /** Edit a finished session (past-session menu, "Edit workout"). */
  | { name: "edit-session"; id: string }
  | { name: "exercise"; id: string }
  | { name: "settings" }
  | { name: "acknowledgements" };

export interface TrainNav {
  route: TrainRoute;
  /** Push a page. */
  push: (route: TrainRoute) => void;
  /** Pop one page (back chevron, X, swipe back). */
  back: () => void;
  /** Replace the current page (e.g. after Save on a new plan). */
  replace: (route: TrainRoute) => void;
  /** Where the first page goes back to, when that is not Train. */
  backLabel?: string;
  /** Back to the Train hub. */
  home: () => void;
}

export const TrainNavContext = createContext<TrainNav | null>(null);

export function useTrainNav(): TrainNav {
  const nav = useContext(TrainNavContext);
  if (!nav) throw new Error("Missing Train navigation");
  return nav;
}

/** Stable key for SlideStackView. */
export function routeKey(route: TrainRoute): string {
  switch (route.name) {
    case "plan": return "plan:" + (route.id ?? "new");
    case "stats": return "stats";
    case "session": return "session:" + route.id;
    case "edit-session": return "edit-session:" + route.id;
    case "exercise": return "exercise:" + route.id;
    default: return route.name;
  }
}
