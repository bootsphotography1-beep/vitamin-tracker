import { createContext, useContext, useMemo, useReducer, type ReactNode } from "react";
import type { CustomFood, DiaryEntry, PersistedState, Preferences, SavedPortion } from "../lib/storage";
import { STORAGE_KEY, defaultState, loadState, saveState } from "../lib/storage";
import type { MealSlot } from "../lib/nutrition";
import {
  NO_SELECTION,
  defaultSelection,
  type QuickLogSelection,
  type QuickLogTab,
} from "../lib/quickLog";
import { getFoodResolver } from "../lib/foods";
import { selectionForTab } from "../lib/quickLog";

export type View =
  | "diary"
  | "nutrients"
  | "recommendations"
  | "preferences"
  | "education"
  | "account"
  | "signin"
  | "rhythm"
  | "reminders"
  | "dailyPlan"
  | "mealIdea"
  | "timing";

export interface PortionTarget {
  foodId: string;
  meal: MealSlot;
  /** Existing entry id when editing. */
  entryId?: string;
  presetGrams?: number;
}

export interface Draft {
  /** Retained draft when saving fails, so nothing is lost. */
  entry: DiaryEntry | null;
}

export interface QuickLogState {
  open: boolean;
  tab: QuickLogTab;
  /** The explicit destination meal. Never inferred from the clock. */
  meal: MealSlot;
  /** True once the user has chosen the meal by hand. An explicit choice
   *  wins over any later clock inference. */
  mealExplicit: boolean;
  /** Stored by reference so a removed food can never be resurrected. */
  selection: QuickLogSelection;
}

/** The most recent successful add, for the sticky Undo above the thumb
 *  button. The ids are the exact rows that were created. */
export interface LastLog {
  ids: string[];
  label: string;
}

export interface AppState {
  diary: DiaryEntry[];
  customFoods: CustomFood[];
  savedPortions: SavedPortion[];
  preferences: Preferences;
  demo: boolean;
  view: View;
  selectedDate: string;
  portion: PortionTarget | null;
  /** Search screen state */
  search: { open: boolean; query: string; tab: "all" | "my" };
  /** Custom food form draft (kept across navigation so blanks stay blank) */
  customOpen: boolean;
  customDraft: {
    name: string;
    servingGrams: string;
    values: Record<string, string>;
  } | null;
  quickLog: QuickLogState;
  lastLog: LastLog | null;
  toast: ToastState | null;
  storageError: string | null;
  /** contributors focus nutrient on the nutrients screen */
  contributors: string | null;
  /** The stable occurrence key of the meal idea being opened. */
  mealIdeaKey: string | null;
}

export interface ToastState {
  kind: "success" | "error" | "info";
  message: string;
  /** The rows an add created. Undo removes exactly these. */
  undoIds?: string[];
  /** A removed entry snapshot, so Undo can restore it. */
  undoEntry?: DiaryEntry;
  /** persists until dismissed (storage failure) */
  sticky?: boolean;
}

export const initialAppState = (): AppState => {
  const loaded = loadState();
  return {
    ...defaultState(),
    ...loaded.state,
    storageError: loaded.error,
    view: "diary",
    selectedDate: localToday(),
    portion: null,
    search: { open: false, query: "", tab: "all" },
    customOpen: false,
    customDraft: null,
    quickLog: closedQuickLog(),
    lastLog: null,
    toast: null,
    contributors: null,
    mealIdeaKey: null,
  };
};

function closedQuickLog(): QuickLogState {
  return { open: false, tab: "recent", meal: "breakfast", mealExplicit: false, selection: NO_SELECTION };
}

function localToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export type Action =
  | { type: "navigate"; view: View }
  | { type: "setDate"; date: string }
  | { type: "openPortion"; target: PortionTarget }
  | { type: "closePortion" }
  | { type: "openSearch"; meal?: MealSlot }
  | { type: "closeSearch" }
  | { type: "setSearchQuery"; query: string }
  | { type: "setSearchTab"; tab: "all" | "my" }
  | { type: "openCustom" }
  | { type: "closeCustom" }
  | { type: "saveEntry"; entry: DiaryEntry }
  | { type: "saveEntries"; entries: DiaryEntry[] }
  | { type: "removeEntry"; entryId: string }
  | { type: "undoToast" }
  | { type: "undoLastLog" }
  | { type: "dismissToast" }
  | { type: "saveCustomFood"; food: CustomFood }
  | { type: "setCustomDraft"; draft: AppState["customDraft"] }
  | { type: "setPreferences"; preferences: Preferences }
  | { type: "toast"; toast: ToastState | null }
  | { type: "retrySave" }
  | { type: "loadDemo"; entries: DiaryEntry[] }
  | { type: "clearDemo" }
  | { type: "openContributors"; nutrientId: string }
  | { type: "closeContributors" }
  | { type: "openMealIdea"; occurrenceKey: string }
  | { type: "closeMealIdea" }
  | { type: "openQuickLog"; meal?: MealSlot }
  | { type: "closeQuickLog" }
  | { type: "setQuickLogTab"; tab: QuickLogTab }
  | { type: "setQuickLogMeal"; meal: MealSlot }
  | { type: "selectQuickLog"; selection: QuickLogSelection }
  | { type: "saveSavedPortion"; portion: SavedPortion }
  | { type: "removeSavedPortion"; id: string };

function persisted(state: AppState): PersistedState {
  return {
    version: 1,
    diary: state.diary,
    customFoods: state.customFoods,
    preferences: state.preferences,
    demo: state.demo,
    savedPortions: state.savedPortions,
  };
}

function withSave(state: AppState, next: Partial<AppState>): AppState {
  const merged = { ...state, ...next };
  const error = saveState(persisted(merged));
  return { ...merged, storageError: error };
}

/** A failed write must not look like a success: the diary is left untouched,
 *  the screen stays where it is and the error uses the sticky treatment. The
 *  banner is reserved for unreadable stored data, so a rejected commit shows
 *  one message, not two. */
function failedWrite(state: AppState, error: string): AppState {
  return {
    ...state,
    toast: { kind: "error", message: error, sticky: true },
  };
}

function sortedDiary(diary: DiaryEntry[]): DiaryEntry[] {
  return [...diary].sort((a, b) => a.addedAt - b.addedAt);
}

function removeIds(diary: DiaryEntry[], ids: string[]): DiaryEntry[] {
  const removing = new Set(ids);
  return diary.filter((e) => !removing.has(e.id));
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "navigate": {
      return {
        ...state,
        view: action.view,
        portion: null,
        quickLog: state.quickLog.open ? { ...state.quickLog, open: false } : state.quickLog,
        search: action.view === "diary" || action.view === "nutrients" || action.view === "recommendations" || action.view === "preferences"
          ? { open: false, query: "", tab: "all" }
          : state.search,
        contributors: null,
        // The meal idea keeps its occurrence when it is the destination, and
        // while the education screen it opened is on top of it, so the
        // "back" action can return to the same idea.
        mealIdeaKey:
          action.view === "mealIdea" || action.view === "timing" ? state.mealIdeaKey : null,
      };
    }
    case "setDate": {
      return withSave(state, { selectedDate: action.date, contributors: null });
    }
    case "openPortion": {
      return { ...state, portion: action.target, search: { ...state.search, open: false } };
    }
    case "closePortion":
      return { ...state, portion: null };
    case "openSearch":
      return { ...state, search: { open: true, query: "", tab: "all" }, portion: null };
    case "closeSearch":
      return { ...state, search: { ...state.search, open: false } };
    case "setSearchQuery":
      return { ...state, search: { ...state.search, query: action.query } };
    case "setSearchTab":
      return { ...state, search: { ...state.search, tab: action.tab } };
    case "openCustom":
      return {
        ...state,
        search: { ...state.search, open: false },
        portion: null,
        customOpen: true,
        customDraft: state.customDraft ?? { name: "", servingGrams: "", values: {} },
      };
    case "closeCustom":
      return { ...state, customOpen: false };
    case "saveEntry": {
      const existing = state.diary.filter((e) => e.id !== action.entry.id);
      const diary = sortedDiary([...existing, action.entry]);
      const next = withSave(state, {
        diary,
        portion: null,
        search: { ...state.search, open: false },
        quickLog: { ...state.quickLog, open: false },
        lastLog: { ids: [action.entry.id], label: `Added to ${labelMeal(action.entry.meal)}` },
        // The persistent Undo row above the thumb button is the success
        // feedback; a second transient toast would duplicate it and could sit
        // over the dominant action.
        toast: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "saveEntries": {
      if (action.entries.length === 0) return state;
      const ids = action.entries.map((e) => e.id);
      const diary = sortedDiary([...removeIds(state.diary, ids), ...action.entries]);
      const meal = action.entries[0].meal;
      const next = withSave(state, {
        diary,
        portion: null,
        search: { ...state.search, open: false },
        customOpen: false,
        quickLog: { ...state.quickLog, open: false },
        lastLog: { ids, label: `Added to ${labelMeal(meal)}` },
        toast: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "removeEntry": {
      const removed = state.diary.find((e) => e.id === action.entryId);
      return withSave(state, {
        diary: state.diary.filter((e) => e.id !== action.entryId),
        toast: removed
          ? { kind: "info", message: `Removed ${removed.name}`, undoEntry: removed }
          : null,
      });
    }
    case "undoToast": {
      const toast = state.toast;
      if (!toast) return state;
      // Undo of an ADD removes exactly the rows that add created. The old
      // implementation only cleared the toast when the entry already existed,
      // which made Undo a no-op for every freshly logged food.
      if (toast.undoIds && toast.undoIds.length > 0) {
        return withSave(state, {
          diary: removeIds(state.diary, toast.undoIds),
          toast: null,
          lastLog: null,
        });
      }
      if (toast.undoEntry) {
        const entry = toast.undoEntry;
        if (state.diary.some((e) => e.id === entry.id)) return withSave(state, { toast: null });
        return withSave(state, { diary: sortedDiary([...state.diary, entry]), toast: null });
      }
      return withSave(state, { toast: null });
    }
    case "undoLastLog": {
      if (!state.lastLog) return state;
      return withSave(state, {
        diary: removeIds(state.diary, state.lastLog.ids),
        lastLog: null,
        toast: null,
      });
    }
    case "dismissToast":
      return { ...state, toast: null };
    case "saveCustomFood": {
      const customFoods = [...state.customFoods.filter((c) => c.id !== action.food.id), action.food];
      return withSave(state, {
        customFoods,
        customDraft: null,
        customOpen: false,
        // Land back in search with My foods selected so the new food is findable.
        search: { open: true, query: "", tab: "my" },
        toast: { kind: "success", message: "Saved to My foods" },
      });
    }
    case "setCustomDraft":
      return { ...state, customDraft: action.draft };
    case "setPreferences":
      return withSave(state, { preferences: action.preferences });
    case "toast":
      return { ...state, toast: action.toast };
    case "retrySave":
      return withSave(state, {});
    case "loadDemo":
      return withSave(state, { diary: action.entries, demo: true });
    case "clearDemo": {
      const diary = state.diary.filter((e) => !e.id.startsWith("demo-"));
      return withSave(state, { diary, demo: false, toast: { kind: "info", message: "Sample diary cleared" } });
    }
    case "openContributors":
      return { ...state, contributors: action.nutrientId };
    case "closeContributors":
      return { ...state, contributors: null };
    case "openMealIdea":
      return { ...state, view: "mealIdea", mealIdeaKey: action.occurrenceKey, portion: null };
    case "closeMealIdea":
      return { ...state, view: "dailyPlan", mealIdeaKey: null };
    case "openQuickLog": {
      const getFood = getFoodResolver(state.customFoods);
      // The destination is FROZEN at open time. A hand-picked meal wins over
      // the inferred one; otherwise the clock suggestion is used. A minute
      // tick, a foreground refresh or a schedule change never moves it.
      const meal = state.quickLog.mealExplicit
        ? state.quickLog.meal
        : (action.meal ?? state.quickLog.meal);
      return {
        ...state,
        view: "diary",
        portion: null,
        search: { ...state.search, open: false },
        customOpen: false,
        quickLog: {
          open: true,
          tab: "recent",
          meal,
          mealExplicit: state.quickLog.mealExplicit,
          // Preselection is a convenience, never a record of food, and it is
          // always a row that is visible in the list.
          selection: defaultSelection(state.diary, getFood, meal),
        },
      };
    }
    case "closeQuickLog":
      return { ...state, quickLog: { ...state.quickLog, open: false } };
    case "setQuickLogTab": {
      // The visible list and the commit must always agree: a tab never keeps
      // a selection that belongs to another tab, so the commit can never log
      // a row the user cannot see.
      const getFood = getFoodResolver(state.customFoods);
      const belongs =
        (action.tab === "recent" && state.quickLog.selection.kind === "recent") ||
        (action.tab === "saved" && state.quickLog.selection.kind === "saved") ||
        (action.tab === "meals" && state.quickLog.selection.kind === "meal");
      const selection = belongs
        ? state.quickLog.selection
        : selectionForTab(action.tab, {
            diary: state.diary,
            savedPortions: state.savedPortions,
            getFood,
            excludeDate: state.selectedDate,
            excludeMeal: state.quickLog.meal,
          });
      return { ...state, quickLog: { ...state.quickLog, tab: action.tab, selection } };
    }
    case "setQuickLogMeal":
      // A hand-picked meal is an explicit choice: it wins over inference
      // until the user picks another one.
      return { ...state, quickLog: { ...state.quickLog, meal: action.meal, mealExplicit: true } };
    case "selectQuickLog":
      return { ...state, quickLog: { ...state.quickLog, selection: action.selection } };
    case "saveSavedPortion": {
      const savedPortions = [
        ...state.savedPortions.filter(
          (p) => p.id !== action.portion.id && !(p.foodId === action.portion.foodId && p.grams === action.portion.grams),
        ),
        action.portion,
      ];
      return withSave(state, {
        savedPortions,
        toast: { kind: "success", message: "Saved this portion" },
      });
    }
    case "removeSavedPortion":
      return withSave(state, {
        savedPortions: state.savedPortions.filter((p) => p.id !== action.id),
        toast: { kind: "info", message: "Removed from saved portions" },
      });
    default:
      return state;
  }
}

export function labelMeal(m: MealSlot): string {
  return { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" }[m];
}

interface Ctx {
  state: AppState;
  dispatch: React.Dispatch<Action>;
}

const AppStateContext = createContext<Ctx | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialAppState);

  const ctx = useMemo(() => ({ state, dispatch }), [state]);
  return <AppStateContext.Provider value={ctx}>{children}</AppStateContext.Provider>;
}

export function useAppState(): Ctx {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error("useAppState outside provider");
  return ctx;
}

export { STORAGE_KEY };
