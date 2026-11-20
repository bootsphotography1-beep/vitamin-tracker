import { createContext, useContext, useMemo, useReducer, type ReactNode } from "react";
import type { CustomFood, DiaryEntry, PersistedState, Preferences, SavedPortion } from "../lib/storage";
import { STORAGE_KEY, defaultState, loadState, readRawState, saveState } from "../lib/storage";
import type { MealSlot } from "../lib/nutrition";
import type { NutrientId } from "../data/nutrients";
import { sanitizeFirstMeal, type FirstMealState } from "../lib/firstMeal";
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
  reviewingMeal?: boolean;
}

/** The most recent successful add, for the sticky Undo above the thumb
 *  button. The ids are the exact rows that were created. */
export interface LastLog {
  ids: string[];
  label: string;
}

/** The transient save signal (the shared contract in
 *  docs/design/mike-motion/subagent-prompts.md).
 *
 *  It is set ONLY after a confirmed new save — the same durable write that
 *  records the diary entries — and it carries the committed entry ids, so a
 *  consumer can work out exactly which rows the save created. It is never
 *  persisted: it starts empty after a reload.
 *
 *  `id` is the event identity: the same save always produces the same id, so
 *  a consumer can treat a repeated id as the same event and never replay a
 *  reward for it. */
export interface LogReward {
  id: string;
  kind: "regular" | "first-meal";
  entryIds: string[];
}

/** The event identity of a save. Derived from the committed entry ids, so it
 *  is stable for the same rows and different for every new save. */
export function logRewardId(entryIds: string[]): string {
  if (entryIds.length === 0) return "";
  return `lr-${[...entryIds].sort().join("-")}`;
}

/** True when a reward belongs to the given rows: the reward names exactly
 *  these entries. */
export function rewardMatches(reward: LogReward | null, entryIds: string[]): boolean {
  if (!reward || reward.entryIds.length === 0 || entryIds.length === 0) return false;
  if (reward.entryIds.length !== entryIds.length) return false;
  const wanted = new Set(entryIds);
  return reward.entryIds.every((id) => wanted.has(id));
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
  search: { open: boolean; query: string; tab: "all" | "my"; meal?: MealSlot };
  /** Custom food form draft (kept across navigation so blanks stay blank) */
  customOpen: boolean;
  customDraft: {
    name: string;
    servingGrams: string;
    values: Record<string, string>;
  } | null;
  quickLog: QuickLogState;
  lastLog: LastLog | null;
  /** The transient save signal. Null until a confirmed new save, and cleared
   *  by Undo or by an action that invalidates the saved rows. */
  logReward: LogReward | null;
  dismissedConfirmationId: string | null;
  toast: ToastState | null;
  storageError: string | null;
  /** First-run onboarding meal (M1). Mirrored from the durable write the
   *  useFirstMeal hook performs; the reducer never persists it inside a
   *  transaction path (see firstMealSync). */
  firstMeal: FirstMealState | null;
  nutrientDetail: NutrientId | null;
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
    // Transient: a reward never survives a reload.
    logReward: null,
    dismissedConfirmationId: null,
    toast: null,
    firstMeal: loaded.state.firstMeal ?? null,
    nutrientDetail: null,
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
  | { type: "dismissSaveConfirmation"; id: string }
  | { type: "dismissToast" }
  | { type: "saveCustomFood"; food: CustomFood; fromFirstMeal?: boolean }
  | { type: "setCustomDraft"; draft: AppState["customDraft"] }
  | { type: "setPreferences"; preferences: Preferences }
  | { type: "toast"; toast: ToastState | null }
  | { type: "retrySave" }
  | { type: "loadDemo"; entries: DiaryEntry[] }
  | { type: "clearDemo" }
  | { type: "openNutrient"; nutrientId: NutrientId }
  | { type: "closeNutrient" }
  | { type: "openMealIdea"; occurrenceKey: string }
  | { type: "closeMealIdea" }
  | { type: "openQuickLog"; meal?: MealSlot }
  | { type: "closeQuickLog" }
  | { type: "setQuickLogTab"; tab: QuickLogTab }
  | { type: "setQuickLogMeal"; meal: MealSlot }
  | { type: "selectQuickLog"; selection: QuickLogSelection }
  | { type: "reviewQuickLogMeal"; reviewing: boolean }
  | { type: "saveSavedPortion"; portion: SavedPortion }
  | { type: "removeSavedPortion"; id: string }
  /** A pull-to-refresh RE-READ of the diary that is on disk.
   *  PURE: it never writes. The selected day, the tab, the drafts and the
   *  transient state are all left exactly as they were. */
  | { type: "reloadDiary"; diary: DiaryEntry[] }
  /** Mirror of a first-meal durable write that ALREADY happened (the
   *  useFirstMeal hook writes storage itself, once, then dispatches this).
   *  PURE: no saveState here — the new onboarding transaction paths never
   *  persist inside the reducer. Merging is by exact id, so a StrictMode
   *  double dispatch is idempotent. */
  | {
      type: "firstMealSync";
      firstMeal: FirstMealState | null;
      addEntries?: DiaryEntry[];
      removeEntryIds?: string[];
    };

function persisted(state: AppState): PersistedState {
  return {
    version: 1,
    diary: state.diary,
    customFoods: state.customFoods,
    preferences: state.preferences,
    demo: state.demo,
    savedPortions: state.savedPortions,
    // undefined (not null) when onboarding never started, so an untouched
    // install keeps writing the exact pre-M1 payload shape.
    ...(state.firstMeal ? { firstMeal: state.firstMeal } : {}),
  };
}

/** The PersistedState a hook or caller needs to perform its own durable
 *  write. Same shape the reducer itself saves. */
export function toPersisted(state: AppState): PersistedState {
  return persisted(state);
}

function withSave(state: AppState, next: Partial<AppState>): AppState {
  const merged = { ...state, ...next };
  const error = saveState(mergeWithDisk(persisted(merged), state));
  return { ...merged, storageError: error };
}

/** Two writers share one bloom:v1 payload: the reducer (withSave, from its
 *  in-memory snapshot) and the useFirstMeal hook (one explicit write per
 *  action, then a pure firstMealSync mirror). A reducer action queued in
 *  the same React batch as a hook action can carry a snapshot that
 *  PREDATES the hook's write — writing it blindly would erase the hook's
 *  save marker and committed entries from disk while memory still has
 *  them (data loss on a crash before the next save). So every reducer
 *  save merges with the disk first:
 *
 *  - firstMeal: always taken from DISK. The reducer never mutates it and
 *    memory only lags disk (the mirror copies what the hook already
 *    wrote), so the disk value is at least as fresh as memory's.
 *  - hook-committed entries (ids listed in the on-disk receipt) that the
 *    reducer has NEVER seen — absent from both the pre-merge and the
 *    post-merge diary, i.e. a mirror still in flight — are re-added.
 *  - reversed entries never reappear if the Undo mirror is in flight.
 *    Entries the reducer deliberately removed (present pre-merge, gone
 *    post-merge) stay removed. */
function mergeWithDisk(snapshot: PersistedState, state: AppState): PersistedState {
  const disk = readRawState();
  const diskFirstMeal = sanitizeFirstMeal(disk?.firstMeal);
  if (!disk || !diskFirstMeal) return snapshot; // nothing hook-owned on disk
  const out: PersistedState = { ...snapshot, firstMeal: diskFirstMeal };
  const receipt = diskFirstMeal.receipt;
  if (receipt?.undone) {
    out.diary = removeIds(snapshot.diary, receipt.entryIds);
  } else if (receipt && receipt.entryIds.length > 0) {
    const knownBefore = new Set(state.diary.map((e) => e.id));
    const kept = new Set(snapshot.diary.map((e) => e.id));
    const inFlight = disk.diary.filter(
      (e) => receipt.entryIds.includes(e.id) && !knownBefore.has(e.id) && !kept.has(e.id),
    );
    if (inFlight.length > 0) out.diary = [...snapshot.diary, ...inFlight];
  }
  return out;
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

/** Drop the transient reward when the rows it names are gone: the reward
 *  described a save that no longer holds. */
function withoutReward(state: AppState, ids: string[]): LogReward | null {
  const reward = state.logReward;
  if (!reward) return null;
  return reward.entryIds.some((id) => ids.includes(id)) ? null : reward;
}

/** The ids of the rows a save CREATED.
 *
 *  A row that is already in the diary is an EDIT of that row, not a new
 *  save: an edit never raises a reward, so the celebration cannot replay on
 *  a correction. */
function createdEntryIds(state: AppState, entries: DiaryEntry[]): string[] {
  const known = new Set(state.diary.map((e) => e.id));
  return entries.filter((e) => !known.has(e.id)).map((e) => e.id);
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
        nutrientDetail: null,
        // The meal idea keeps its occurrence when it is the destination, and
        // while the education screen it opened is on top of it, so the
        // "back" action can return to the same idea.
        mealIdeaKey:
          action.view === "mealIdea" || action.view === "timing" ? state.mealIdeaKey : null,
      };
    }
    case "setDate": {
      return withSave(state, { selectedDate: action.date, nutrientDetail: null, quickLog: { ...state.quickLog, reviewingMeal: false } });
    }
    case "openPortion": {
      return { ...state, portion: action.target, search: { ...state.search, open: false } };
    }
    case "closePortion":
      return { ...state, portion: null };
    case "openSearch":
      return { ...state, search: { open: true, query: "", tab: "all", meal: action.meal }, portion: null };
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
      // An edit of a row that is already logged is not a new save.
      const created = createdEntryIds(state, [action.entry]);
      const next = withSave(state, {
        diary,
        portion: null,
        search: { ...state.search, open: false },
        quickLog: { ...state.quickLog, open: false },
        lastLog: { ids: [action.entry.id], label: `Added to ${labelMeal(action.entry.meal)}` },
        // The save signal is raised by the same write that records the row.
        // A failed write never reaches this point: `withSave` returns the
        // error and `failedWrite` restores the previous state, so a rejected
        // save can never look like a reward.
        logReward: created.length > 0
          ? { id: logRewardId(created), kind: "regular", entryIds: created }
          : state.logReward,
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
      const created = createdEntryIds(state, action.entries);
      const next = withSave(state, {
        diary,
        portion: null,
        search: { ...state.search, open: false },
        customOpen: false,
        quickLog: { ...state.quickLog, open: false },
        lastLog: { ids, label: `Added to ${labelMeal(meal)}` },
        logReward: created.length > 0
          ? { id: logRewardId(created), kind: "regular", entryIds: created }
          : state.logReward,
        toast: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "removeEntry": {
      const removed = state.diary.find((e) => e.id === action.entryId);
      return withSave(state, {
        diary: state.diary.filter((e) => e.id !== action.entryId),
        // Editing or removing a logged row is not a celebration: the reward
        // for it, if any, is dropped.
        logReward: withoutReward(state, [action.entryId]),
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
          logReward: withoutReward(state, toast.undoIds),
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
        // Undo takes the rows back, so the reward for them is withdrawn.
        logReward: withoutReward(state, state.lastLog.ids),
      });
    }
    case "dismissSaveConfirmation":
      return state.logReward?.id === action.id && state.dismissedConfirmationId !== action.id
        ? { ...state, dismissedConfirmationId: action.id }
        : state;
    case "dismissToast":
      return { ...state, toast: null };
    case "saveCustomFood": {
      const customFoods = [...state.customFoods.filter((c) => c.id !== action.food.id), action.food];
      const next = withSave(state, {
        customFoods,
        customDraft: null,
        customOpen: false,
        // Land back in search with My foods selected so the new food is findable.
        search: { open: !action.fromFirstMeal, query: "", tab: "my", meal: state.search.meal },
        toast: { kind: "success", message: "Saved to My foods" },
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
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
      return withSave(state, { diary: action.entries, demo: true, logReward: null });
    case "clearDemo": {
      const diary = state.diary.filter((e) => !e.id.startsWith("demo-"));
      return withSave(state, { diary, demo: false, logReward: null, toast: { kind: "info", message: "Sample diary cleared" } });
    }
    case "openNutrient":
      return { ...state, nutrientDetail: action.nutrientId };
    case "closeNutrient":
      return { ...state, nutrientDetail: null };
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
      return { ...state, quickLog: { ...state.quickLog, tab: action.tab, selection, reviewingMeal: false } };
    }
    case "setQuickLogMeal":
      // A hand-picked meal is an explicit choice: it wins over inference
      // until the user picks another one.
      return { ...state, quickLog: { ...state.quickLog, meal: action.meal, mealExplicit: true, reviewingMeal: false } };
    case "selectQuickLog":
      return { ...state, quickLog: { ...state.quickLog, selection: action.selection, reviewingMeal: false } };
    case "reviewQuickLogMeal":
      return { ...state, quickLog: { ...state.quickLog, reviewingMeal: action.reviewing && state.quickLog.selection.kind === "meal" } };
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
    case "reloadDiary": {
      // A refresh RE-READS what is on disk, and it never writes: the diary
      // is the only thing that changes. The selected day, the tab, the
      // drafts, the search and the transient signals are all untouched.
      return { ...state, diary: sortedDiary(action.diary) };
    }
    case "firstMealSync": {
      // PURE mirror of a durable write that already happened on disk.
      // No withSave: the hook's saveState wrote the same payload first.
      let diary = state.diary;
      if (action.removeEntryIds) {
        diary = removeIds(diary, action.removeEntryIds);
      }
      if (action.addEntries) {
        const ids = action.addEntries.map((e) => e.id);
        diary = sortedDiary([...removeIds(diary, ids), ...action.addEntries]);
      }
      // The onboarding commit is a real save, so it raises the signal too —
      // the mirror only ever arrives AFTER the durable write succeeded.
      // Undoing the batch withdraws it again, and a replayed mirror (the
      // same rows again) never raises a second one.
      const created = action.addEntries ? createdEntryIds(state, action.addEntries) : [];
      const logReward = created.length > 0
        ? { id: logRewardId(created), kind: "first-meal" as const, entryIds: created }
        : action.removeEntryIds
          ? withoutReward(state, action.removeEntryIds)
          : state.logReward;
      return { ...state, diary, firstMeal: action.firstMeal, logReward };
    }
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
