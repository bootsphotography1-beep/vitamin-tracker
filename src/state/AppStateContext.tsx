import { t, useT } from "../i18n";
import { createContext, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { CustomFood, CustomRecipe, DiaryEntry, PersistedState, Preferences, SavedPortion } from "../lib/storage";
import { formatRowAmount } from "../lib/loggedAmount";
import { makeFoodOrder, moveFood, orderedFoods, type FoodOrder } from "../lib/diaryFoodOrder";
import { isSupplementEntry, supplementRowDose } from "../lib/supplements/foods";
import { STORAGE_KEY, commitState, defaultState, hasDinnerLog, loadStateWithStamp, mergeById, readCompletedDays, readRawState, readSnapshot, revOfStamp, sanitizePersistedState, saveState } from "../lib/storage";
import { isValidKey, todayKey } from "../lib/dates";
import { getMealConfig, mealName, defaultLogMeal, resolveLogMeal, subscribeMealConfig, type MealId } from "../lib/diaryMeals";
import type { NutrientId } from "../data/nutrients";
import { sanitizeFirstMeal, shouldShowFirstRun, type FirstMealState } from "../lib/firstMeal";
import { isNativeShell, parseWebPath, urlCarriesWebOAuthCallback, useWebRouteSync, webRoutingAvailable, type TrendsPage, type WebRoute } from "../lib/webRoutes";
import { useAuthOptional } from "./AuthContext";
import {
  NO_SELECTION,
  dropDestinationMealPicks,
  togglePick,
  type QuickLogPick,
  type QuickLogSelection,
  type QuickLogTab,
} from "../lib/quickLog";
import { getFoodResolver } from "../lib/foods";
import { purgeLeftoverFoods, syncDeletedFoods } from "../lib/deletedFoods";
import { isAppleHealthMealWriteEnabled } from "../lib/appleHealth";
import { diffDiaryForAppleHealth, syncDiaryDiffToAppleHealth } from "../lib/appleHealthSync";
import { readRefreshableSession } from "../lib/supabaseAuth";
import { stampCreatedRows } from "../lib/sync/adapter";
import { isUuid } from "../lib/sync/types";
import { mealIdeasEnabled } from "../lib/mikeFeatures";
import type { FoodSearchTab } from "../lib/search";
import {
  attachForegroundFlush,
  dropDeletedCustomFood,
  enqueueCustomFoodVerification,
  reconcileVerificationStatuses,
  verificationFingerprint,
} from "../lib/foodVerification/outbox";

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
  | "timing"
  | "help";

export interface PortionTarget {
  foodId: string;
  meal: MealId;
  /** Existing entry id when editing. */
  entryId?: string;
  presetGrams?: number;
  /** A starting amount in its own unit (the search's "Results for 5.5 oz" basis). Wins over presetGrams. */
  presetAmount?: { amount: number; unit: string };
  /** True when opened from the food search sheet so edge-swipe back restores search results. */
  fromSearch?: boolean;
  /** Cold-resume: restore the exact editor state of an unfinished log. */
}

export interface Draft {
  /** Retained draft when saving fails, so nothing is lost. */
  entry: DiaryEntry | null;
}

export interface QuickLogState {
  open: boolean;
  tab: QuickLogTab;
  date: string;
  /** The destination meal. Set when the sheet opens, from the clock by the same
   *  rule Mike logs by (mealMoment), and never moved while it is open. */
  meal: MealId;
  /** True once the user has chosen the meal by hand. An explicit choice
   *  wins over the clock while the clock still points at the same meal. */
  mealExplicit: boolean;
  /** The clock's meal when the hand pick was made. Once the clock moves on
   *  (lunch to dinner), the pick expires and + follows the clock again. */
  pickedDuring?: MealId;
  /** The explicit batch: empty on open, grown one + tap at a time, in any tab.
   *  Stored by reference so a removed food can never be resurrected. */
  selection: QuickLogSelection;
  reviewingMeal?: boolean;
  /** The time of day the batch is logged at, "HH:mm". Empty or missing means "now" (the time Log Foods is tapped). */
  time?: string;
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

/** The transient log-to-ring motion (design handoff §3). It is raised ONLY by a
 *  new, durable `saveEntry` (a row that did not exist before), never by an edit,
 *  a Quick Log batch or the Mike notes. It is never persisted.
 *
 *  `previousEntries` is the diary as it stood BEFORE the log, so the animation
 *  can compare the ring before and after. `id` is unique per log. */
export interface PendingLogMotion {
  id: string;
  entry: DiaryEntry;
  previousEntries: DiaryEntry[];
  /** Epoch ms of the save: a motion that is not picked up promptly is stale. */
  startedAt: number;
}

/** A save just created these rows: Today scrolls to the first one and highlights them, once. Transient, never persisted. */
export interface LogLanding {
  id: string;
  entryIds: string[];
  date: string;
}

export interface AppState {
  diary: DiaryEntry[];
  foodOrders?: FoodOrder[];
  completedDays: string[];
  dayRewardDate: string | null;
  dayRewardDismissals: number;
  dayCompletionError: { date: string; message: string } | null;
  customFoods: CustomFood[];
  customRecipes: CustomRecipe[];
  savedPortions: SavedPortion[];
  preferences: Preferences;
  demo: boolean;
  view: View;
  selectedDate: string;
  portion: PortionTarget | null;
  /** Search screen state */
  /** `returned`: back from Food details or Custom food, with the same query still in the field.
   *  `logged`: rows logged while the search stayed open; leaving it raises their one save signal on Today. */
  search: { open: boolean; query: string; tab: FoodSearchTab; meal?: MealId; autoScan?: boolean; returned?: boolean; logged?: string[] };
  /** Custom food form draft (kept across navigation so blanks stay blank) */
  customOpen: boolean;
  customFromSearch?: boolean;
  customDraft: {
    name: string;
    brand?: string;
    gtinUpc?: string;
    ocrWarnings?: string[];
    sourceLabelPhotoScanned?: boolean;
    labelRegion?: "US" | "CA" | "EU" | "AU";
    /** Transient editing units carried from package review to Edit all fields. */
    labelBasis?: "serving" | "100";
    labelEnergy?: "kcal" | "kJ";
    supplement?: boolean;
    /** The scanned package's shelf, kept through the form so the saved food carries it. */
    category?: string;
    submitToDb?: boolean;
    /** Typed foods only: "Don’t add to public database" is on. Absent = off. */
    shareOptOut?: boolean;
    servingGrams: string;
    servingUnitId?: string;
    /** Optional weight of the serving after cooking, as typed, and its unit (lib/cookedWeight.ts). */
    cookedWeight?: string;
    cookedUnit?: "g" | "oz";
    /** The raw food this one is calculated from (lib/rawFood.ts). */
    rawFood?: import("../lib/rawFood").RawFoodSource;
    values: Record<string, string>;
  } | null;
  quickLog: QuickLogState;
  /** The transient save signal. Null until a confirmed new save, and cleared
   *  by Undo or by an action that invalidates the saved rows. */
  logReward: LogReward | null;
  /** The log-to-ring animation to play on Today. Transient, never persisted;
   *  cleared when it ends, on a tap, or when the rows it describes change. */
  pendingLogMotion: PendingLogMotion | null;
  /** Where the diary lands after a log: the new rows to scroll to and highlight. Consumed by Today. */
  logLanding: LogLanding | null;
  /** Ids of rows put back by an EXPLICIT restore (Undo of a removal). Transient
   *  and never persisted: Today reads it on mount so a restored row appears
   *  with no new-log event and no celebration. Cleared when the diary, date,
   *  or view changes. */
  restoredEntryIds?: readonly string[];
  toast: ToastState | null;
  /** W-02 · "Changed in another tab". Its own notice, never the toast, so a
   *  pending Undo is never replaced by it. Transient, never persisted. */
  tabNotice?: { seq: number } | null;
  /** W-02 · the bloom:v1 stamp this tab last read or wrote. A save that finds a
   *  different stamp on disk merges instead of overwriting. Undefined = never
   *  read (a hand-built state), which saves as before. */
  diskRev?: string;
  storageError: string | null;
  /** First-run onboarding meal (M1). Mirrored from the durable write the
   *  useFirstMeal hook performs; the reducer never persists it inside a
   *  transaction path (see firstMealSync). */
  firstMeal: FirstMealState | null;
  nutrientDetail: NutrientId | null;
  privateNutrientDetail?: boolean;
  /** A Trends page to show pushed when Trends opens (the Today ring's tap,
   *  `/trends/micros`). Cleared by any navigation and when that page closes. */
  trendsPage?: TrendsPage | null;
  /** Where Train opens when a home-screen widget asked for it. Cleared by any navigation. */
  trainPage?: TrainPage | null;
  /** Goes up with each widget tap, so a page that is already open (scrolled, on another week) opens afresh. */
  widgetVisit?: number;
  dailyPlanOrigin: "recommendations" | "rhythm" | "reminders";
  /** The stable occurrence key of the meal idea being opened. */
  mealIdeaKey: string | null;
  /** Initial tab when opening the account Sign-in / Sign-up screen. */
  signinMode: "signup" | "signin";
  /** Full-screen Mike chat overlay open state. */
  mikeChatOpen: boolean;
  /** A question to ask as soon as the chat opens (e.g. the food scale guide). */
  mikeChatPrompt?: string | null;
}

/** The pages of Train a widget can open: this week's stats, the muscle map, or the hub with its Start card in view. */
export type TrainPage = "stats" | "muscles" | "start";

export interface ToastState {
  kind: "success" | "error" | "info";
  message: string;
  /** The recipe log's Undo is available inside the Mike chat overlay. */
  chatOnly?: boolean;
  /** The rows an add created. Undo removes exactly these. */
  undoIds?: string[];
  /** A removed entry snapshot, so Undo can restore it. */
  undoEntry?: DiaryEntry;
  /** Multiple removed entries (e.g. Clear meal), restored together on Undo. */
  undoEntries?: DiaryEntry[];
  /** Days whose completion the removal dropped (their dinner went with it).
   *  Undo puts them back so it restores the exact pre-delete state. */
  undoCompletedDays?: string[];
  /** A removed first-meal batch: its Undo restores the receipt and these
   *  exact current row snapshots in one durable write. */
  restoreRemoved?: { draftId: string; rows: DiaryEntry[] };
  /** Presentation of a recoverable removal. These notices never time out;
   *  they stay until used, explicitly dismissed or superseded. The action
   *  label distinguishes one entry ("Restore entry") from a first-meal
   *  batch ("Restore meal"). */
  removal?: { actionLabel: string; title?: string; detail?: string };
  /** A failed single-row restore keeps the removal recoverable and says so. */
  restoreError?: string;
  /** persists until dismissed (storage failure) */
  sticky?: boolean;
}

export const initialAppState = (): AppState => {
  const loaded = loadStateWithStamp();
  const today = localToday();
  return {
    ...defaultState(),
    ...loaded.state,
    customRecipes: loaded.state.customRecipes ?? [],
    completedDays: loaded.state.completedDays ?? [],
    dayRewardDate: null,
    dayRewardDismissals: 0,
    dayCompletionError: null,
    storageError: loaded.error,
    view: "diary",
    selectedDate: today,
    portion: null,
    search: { open: false, query: "", tab: "all" },
    customOpen: false,
    customDraft: null,
    quickLog: { open: false, tab: "recent", date: today, meal: defaultLogMeal(), mealExplicit: false, selection: NO_SELECTION },
    // Transient: a reward never survives a reload.
    logReward: null,
    pendingLogMotion: null,
    logLanding: null,
    toast: null,
    tabNotice: null,
    diskRev: loaded.stamp,
    firstMeal: loaded.state.firstMeal ?? null,
    nutrientDetail: null,
    dailyPlanOrigin: "recommendations",
    mealIdeaKey: null,
    signinMode: "signup",
    mikeChatOpen: false,
  };
};

function localToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export type Action =
  | { type: "navigate"; view: View; signinMode?: "signup" | "signin"; immediate?: boolean }
  /** Put the reducer on the page a URL names (W-01). Used for the first load
   *  and for Back/Forward; it persists nothing. */
  | { type: "applyWebRoute"; route: WebRoute }
  | { type: "setDate"; date: string }
  | { type: "openPortion"; target: PortionTarget }
  | { type: "closePortion" }
  | { type: "backToSearch" }
  | { type: "openSearch"; meal?: MealId; autoScan?: boolean }
  | { type: "openDockSearch"; autoScan?: boolean }
  | { type: "consumeSearchAutoScan" }
  | { type: "closeSearch" }
  | { type: "setSearchQuery"; query: string }
  | { type: "setSearchTab"; tab: FoodSearchTab }
  | { type: "setSearchMeal"; meal: MealId }
  | { type: "openCustom"; draft?: AppState["customDraft"] }
  | { type: "closeCustom" }
  | { type: "saveEntry"; entry: DiaryEntry }
  /** One tap on a search row: the food is logged and the search stays open. */
  | { type: "logFromSearch"; entry: DiaryEntry }
  | { type: "reorderFood"; entryId: string; date: string; meal: MealId; ids: string[]; slot: number }
  | { type: "moveEntry"; entryId: string; date: string; from: MealId; meal: MealId }
  | {
      type: "saveEntries";
      entries: DiaryEntry[];
      /** Return to Today and land on the new rows. */
      land?: boolean;
      /** Recipe log confirmation and Undo within the Mike chat overlay. */
      chatConfirmation?: string;
    }
  | { type: "removeEntry"; entryId: string }
  | { type: "dayCompletionSync"; date: string; completedDays: string[]; celebrate: boolean }
  | { type: "dayCompletionFailed"; date: string; message: string }
  | { type: "dismissDayReward"; date: string }
  /** Pure mirror of a durable single-row restore the hook already wrote. */
  | { type: "restoredEntry"; entry: DiaryEntry; completedDays?: string[] }
  | { type: "undoToast" }
  /** The log-to-ring motion ended (or a tap finished it). With an `id`, only
   *  that motion is dismissed, so a late dismissal never cancels a newer log. */
  | { type: "dismissLogMotion"; id?: string }
  | { type: "dismissToast" }
  | { type: "saveCustomFood"; food: CustomFood; fromFirstMeal?: boolean }
  | { type: "updateCustomFood"; food: CustomFood; entryId?: string; entryName?: string }
  /** Delete a custom food or custom meal at once (Undo is the caller's toast). A food logged in the diary is archived
   *  instead, so those entries keep their nutrients. */
  | { type: "deleteCustomFood"; id: string }
  /** Undo of deleteCustomFood: put back the exact record that was there. */
  | { type: "restoreCustomFood"; food: CustomFood }
  | { type: "saveQuickMacroEntry"; food: CustomFood; entry: DiaryEntry; land?: boolean }
  | { type: "saveCustomRecipe"; recipe: CustomRecipe }
  | { type: "removeCustomRecipe"; id: string }
  /** keepSupplements: leave Log Supplement rows (stored under Snacks) in place. The phone shows them in their own
   *  group, so clearing Snacks there must not take them. */
  | { type: "clearMealEntries"; date: string; meal: MealId; keepSupplements?: boolean }
  | { type: "restoreBackup"; mode: "merge" | "replace"; backupState: PersistedState }
  | { type: "setCustomDraft"; draft: AppState["customDraft"] }
  | { type: "setPreferences"; preferences: Preferences }
  | { type: "toast"; toast: ToastState | null }
  | { type: "retrySave" }
  | { type: "loadDemo"; entries: DiaryEntry[] }
  | { type: "clearDemo" }
  | { type: "openNutrient"; nutrientId: NutrientId; fromMap?: boolean; privateSource?: boolean }
  /** Trends, with the all-micronutrients page already open. */
  | { type: "openTrendsMicros" }
  | { type: "closeTrendsPage" }
  /** A home-screen widget's page: today's data, with everything that was open closed. Never starts or changes a workout. */
  | { type: "openWidgetPage"; page: TrendsPage | TrainPage }
  | { type: "closeNutrient" }
  | { type: "openMealIdea"; occurrenceKey: string }
  | { type: "closeMealIdea" }
  | { type: "openQuickLog"; meal?: MealId }
  | { type: "openMikeChat"; prompt?: string }
  | { type: "consumeMikeChatPrompt" }
  | { type: "closeMikeChat" }
  | { type: "closeQuickLog" }
  | { type: "setQuickLogTab"; tab: QuickLogTab }
  | { type: "setQuickLogDate"; date: string }
  | { type: "setQuickLogMeal"; meal: MealId }
  | { type: "setQuickLogTime"; time: string }
  | { type: "consumeLogLanding"; id: string }
  | { type: "selectQuickLog"; selection: QuickLogSelection }
  | { type: "toggleQuickLogPick"; pick: QuickLogPick }
  | { type: "reviewQuickLogMeal"; reviewing: boolean }
  | { type: "saveSavedPortion"; portion: SavedPortion }
  | { type: "removeSavedPortion"; id: string }
  /** A pull-to-refresh RE-READ of the diary that is on disk.
   *  PURE: it never writes. The selected day, the tab, the drafts and the
   *  transient state are all left exactly as they were. */
  | {
      type: "reloadDiary";
      diary: DiaryEntry[];
      /** W-02: set when another tab wrote bloom:v1. Carries what is on disk. */
      external?: { state: PersistedState; rev: string };
    }
  | { type: "dismissTabNotice" }
  /** S-02 · pure mirror of a durable write the sync layer ALREADY made: remote rows merged into the
   *  diary and custom foods (bloom:v1 holds exactly this). No notice (it is not another tab), nothing
   *  is written, and the toast, selected day and drafts are left alone. */
  | { type: "syncApplied"; diary: DiaryEntry[]; customFoods: CustomFood[]; completedDays: string[]; diskRev: string }
  /** M2-D1 · account documents (diet preferences, recipes, saved portions) pulled from the account and already
   *  written to bloom:v1. A pure mirror, like `syncApplied`. */
  | { type: "syncAppliedDocs"; preferences: Preferences; customRecipes: CustomRecipe[]; savedPortions: SavedPortion[]; foodOrders?: FoodOrder[]; diskRev: string }
  /** Pure mirror of an explicit restore AFTER its durable write succeeded.
   *  Merging is by exact id, so it is idempotent. */
  | { type: "restoredEntries"; entries: DiaryEntry[]; completedDays?: string[] }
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
      /** A restore is a real write but NOT a new save: no celebration. */
      silent?: boolean;
    };

function persisted(state: AppState): PersistedState {
  const base: PersistedState = {
    version: 1,
    diary: state.diary,
    ...(state.foodOrders?.length ? { foodOrders: state.foodOrders } : {}),
    customFoods: state.customFoods,
    ...(state.customRecipes.length ? { customRecipes: state.customRecipes } : {}),
    preferences: state.preferences,
    demo: state.demo,
    savedPortions: state.savedPortions,
    ...(state.completedDays.length ? { completedDays: state.completedDays } : {}),
    // undefined (not null) when onboarding never started, so an untouched
    // install keeps writing the exact pre-M1 payload shape.
    ...(state.firstMeal ? { firstMeal: state.firstMeal } : {}),
  };
  return base;
}

/** The PersistedState a hook or caller needs to perform its own durable
 *  write. Same shape the reducer itself saves. */
export function toPersisted(state: AppState): PersistedState {
  return persisted(state);
}

function withSave(state: AppState, next: Partial<AppState>, restoreCompletedDays: readonly string[] = []): AppState {
  const merged = { ...state, ...next };
  return settleSave(merged, state, restoreCompletedDays);
}

/** The one reducer-side durable write. It merges with the disk twice: the
 *  first-meal hook's writes (mergeWithDisk) and, when another tab moved the
 *  blob on since this tab last read it, the other tab's changes
 *  (mergeStaleWrite). Whatever the other tab changed is adopted into the
 *  returned state, so a stale tab never overwrites food it had not seen. */
function settleSave(merged: AppState, state: AppState, restoreCompletedDays: readonly string[] = []): AppState {
  let payload = mergeWithDisk(persisted(merged), state);
  // An Undo of a removal carries the completions the removal dropped.
  if (restoreCompletedDays.length > 0) {
    payload.completedDays = [...(payload.completedDays ?? []), ...restoreCompletedDays];
  }
  const stale = mergeStaleWrite(payload, state);
  payload = stale.payload;
  const completedDays = readCompletedDays(payload.completedDays, payload.diary);
  const saved = commitState({ ...payload, rev: revOfStamp(state.diskRev) });
  const dayRewardDate = merged.dayRewardDate && completedDays.includes(merged.dayRewardDate) ? merged.dayRewardDate : null;
  const adopted: Partial<AppState> = stale.changed && !saved.error
    ? {
        diary: payload.diary,
        foodOrders: payload.foodOrders,
        customFoods: payload.customFoods,
        customRecipes: payload.customRecipes ?? [],
        savedPortions: payload.savedPortions,
        preferences: payload.preferences,
        tabNotice: { seq: (state.tabNotice?.seq ?? 0) + 1 },
      }
    : {};
  return {
    ...merged,
    ...adopted,
    completedDays,
    dayRewardDate,
    storageError: saved.error,
    ...(saved.stamp !== null ? { diskRev: saved.stamp } : {}),
  };
}

/** The stale-write guard. When the blob on disk carries a different revision
 *  than this tab last saw, another tab (or a legacy writer) saved in between.
 *  Rows are then merged by id against what this tab last knew, so another
 *  tab's additions, edits and removals survive next to this tab's own. */
function mergeStaleWrite(payload: PersistedState, state: AppState): { payload: PersistedState; changed: boolean } {
  const snapshot = readSnapshot();
  if (!snapshot || state.diskRev === undefined || snapshot.stamp === state.diskRev) return { payload, changed: false };
  const disk = sanitizePersistedState(snapshot.raw);
  if (!disk) return { payload, changed: false };
  const diary = mergeById(state.diary, payload.diary, disk.diary);
  const foodOrders = mergeById(state.foodOrders ?? [], payload.foodOrders ?? [], disk.foodOrders ?? []);
  const customFoods = mergeById(state.customFoods, payload.customFoods, disk.customFoods);
  const customRecipes = mergeById(state.customRecipes, payload.customRecipes ?? [], disk.customRecipes ?? []);
  const savedPortions = mergeById(state.savedPortions, payload.savedPortions, disk.savedPortions);
  // A setting this action did not touch follows the other tab's newer value.
  const preferences = same(payload.preferences, state.preferences) ? disk.preferences : payload.preferences;
  const out: PersistedState = {
    ...payload,
    diary: same(diary, payload.diary) ? payload.diary : sortedDiary(diary),
    customFoods,
    ...(customRecipes.length ? { customRecipes } : {}),
    savedPortions,
    preferences,
  };
  if (foodOrders.length) out.foodOrders = foodOrders;
  else delete out.foodOrders;
  if (!customRecipes.length) delete out.customRecipes;
  const changed = !same(foodOrders, payload.foodOrders ?? []) || !same(out.diary, payload.diary) || !same(customFoods, payload.customFoods) ||
    !same(customRecipes, payload.customRecipes ?? []) || !same(savedPortions, payload.savedPortions);
  return { payload: out, changed };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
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
  if (!disk) return snapshot;
  const out: PersistedState = { ...snapshot, completedDays: disk.completedDays };
  const diskFirstMeal = sanitizeFirstMeal(disk?.firstMeal);
  if (!diskFirstMeal) return out;
  out.firstMeal = diskFirstMeal;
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
/** R6-SYNC: a row made while an account is signed in belongs to that account from the moment it is written. Stamped here,
 *  synchronously and before the write, for rows that are NEW (not an edit of a guest row, not a restore), so a tab that dies
 *  before sync runs leaves a row that already has its owner. Guests and on-device accounts stamp nothing. */
function stampCreated(entryIds: readonly string[], customFoodIds: readonly string[]): void {
  if (entryIds.length === 0 && customFoodIds.length === 0) return;
  try {
    const session = readRefreshableSession();
    const id = session?.user.id;
    if (!session || session.accessToken.startsWith("local-") || !id || !isUuid(id)) return;
    let local: Storage | null = null;
    let tab: Storage | null = null;
    try {
      local = window.localStorage;
    } catch {
      local = null;
    }
    try {
      tab = window.sessionStorage;
    } catch {
      tab = null;
    }
    stampCreatedRows(id, { entryIds, customFoodIds }, [local, tab]);
  } catch {
    // Not stamped: the row stays a guest row (never sent without the person's Add), which is the safe side.
  }
}

function newCustomFoodIds(state: AppState, foods: readonly CustomFood[]): string[] {
  const known = new Set(state.customFoods.map((f) => f.id));
  return foods.filter((f) => !known.has(f.id)).map((f) => f.id);
}

function createdEntryIds(state: AppState, entries: DiaryEntry[]): string[] {
  const known = new Set(state.diary.map((e) => e.id));
  return entries.filter((e) => !known.has(e.id)).map((e) => e.id);
}

/** Only rows on the day the user is looking at can animate in; a row restored
 *  onto another day has nothing to mark until they go there (and the marker
 *  is cleared on a day change anyway). */
function visibleRestoredIds(state: AppState, rows: DiaryEntry[]): readonly string[] | undefined {
  const ids = rows.filter((row) => row.date === state.selectedDate).map((row) => row.id);
  return ids.length > 0 ? ids : undefined;
}

/** Days whose completion a diary change dropped (their dinner is gone). */
function droppedCompletedDays(before: AppState, after: AppState): string[] {
  return before.completedDays.filter((day) => !after.completedDays.includes(day));
}

/** A removal that replaces another still-open removal keeps BOTH: one Undo
 *  restores every row removed since the last save. Anything that is not a
 *  diary removal (a save's Undo, an error) is simply replaced, so a new save
 *  still clears the removal Undo. */
function accumulateRemoval(
  previous: ToastState | null,
  rows: DiaryEntry[],
  completedDays: string[],
  single: ToastState,
): ToastState {
  const earlier = previous?.removal
    ? previous.undoEntries ?? (previous.undoEntry ? [previous.undoEntry] : null)
    : null;
  const days = [...new Set([...(previous?.removal ? previous.undoCompletedDays ?? [] : []), ...completedDays])].sort();
  const withDays = days.length > 0 ? { undoCompletedDays: days } : {};
  if (!earlier || earlier.length === 0) return { ...single, ...withDays };
  const ids = new Set(rows.map((row) => row.id));
  const all = [...earlier.filter((row) => !ids.has(row.id)), ...rows];
  const count = all.length;
  return {
    kind: "info",
    message: t("Entries removed"),
    undoEntries: all,
    ...withDays,
    removal: {
      title: t("{count} entries removed", { count }),
      detail: all.map((row) => row.name).join(" · "),
      actionLabel: t("Undo · {count} items", { count }),
    },
  };
}

/** The state a URL names. It closes every transient overlay the URL cannot
 *  describe (search, portion, custom food, Quick Log, Mike chat), then lands
 *  on the page, exactly as the matching navigation would. Nothing is written
 *  to storage: a URL is a view of the diary, never an edit of it. */
/** While meal ideas are off, no state can sit on the meal-idea view: it lands on Today.
 *  Every route (in-app navigation, web and notification deep links, the reminder "open idea" action)
 *  passes through here, so the meal-idea screen cannot be reached. */
function withoutMealIdeaView(state: AppState): AppState {
  if (state.view !== "mealIdea" || mealIdeasEnabled()) return state;
  return { ...state, view: "diary", mealIdeaKey: null };
}

export function applyWebRoute(state: AppState, route: WebRoute): AppState {
  return withoutMealIdeaView(applyWebRouteCore(state, route));
}

function applyWebRouteCore(state: AppState, route: WebRoute): AppState {
  const closed: AppState = {
    ...state,
    search: { ...state.search, open: false, autoScan: undefined },
    portion: null,
    customOpen: false,
    quickLog: state.quickLog.open ? { ...state.quickLog, open: false } : state.quickLog,
    mikeChatOpen: false,
    nutrientDetail: null,
    privateNutrientDetail: false,
    trendsPage: null,
  };
  const go = (view: View, signinMode?: "signup" | "signin") =>
    reduceCore(closed, { type: "navigate", view, signinMode });
  switch (route.kind) {
    case "add":
      return reduceCore(closed, { type: "openSearch" });
    case "today":
    case "day": {
      const date = route.kind === "day" ? route.date : todayKey();
      const nextDate =
        route.kind === "today" && (state.selectedDate === date || state.selectedDate === localToday()) ? state.selectedDate : date;
      const diary = go("diary");
      if (diary.selectedDate === nextDate) return diary;
      return {
        ...diary,
        selectedDate: nextDate,
        dayRewardDate: null,
        pendingLogMotion: null,
        quickLog: { ...diary.quickLog, reviewingMeal: false },
      };
    }
    case "trends":
      return go("nutrients");
    case "micros":
      return { ...go("nutrients"), trendsPage: "micros" };
    case "nutrient":
      return { ...go("nutrients"), nutrientDetail: route.nutrient };
    case "mike":
      return go("recommendations");
    case "idea":
      return { ...go("mealIdea"), mealIdeaKey: route.key };
    case "you":
      if (route.section === null) return go("preferences");
      if (route.section === "signin" || route.section === "signup") {
        return go("signin", route.section);
      }
      return go(route.section);
  }
}

/** The document's URL is read once, when the page loads. After that the app
 *  owns it, so a later provider mount (a remount, a test) starts from the
 *  default state instead of re-reading a URL it wrote itself. */
let documentRouteConsumed = false;

/** True when this document loaded on an unconsumed web OAuth callback that
 *  the AuthProvider above will consume in its own mount effect: the exact
 *  callback path carrying a code or provider error, in a configured web build
 *  with an auth context present. Read-only — consuming and scrubbing the
 *  callback stays AuthContext's job; routing only stays out of its way and
 *  chooses the screen the flow lands on. First-run onboarding is gated by the
 *  callers, which know the loaded state. */
function detectWebOAuthCallbackBoot(auth: ReturnType<typeof useAuthOptional>): boolean {
  if (!auth || !auth.configured) return false;
  if (typeof window === "undefined" || !window.location) return false;
  if (isNativeShell()) return false;
  return urlCarriesWebOAuthCallback();
}

/** The first state of the provider: the stored diary on the page the URL
 *  names. A phone-width window, the native shell and first-run onboarding all
 *  start from the default page. An OAuth callback boot starts on Sign-in
 *  instead, so a cancel or failure shows retry rather than Today; the
 *  resolution effects move to the normal diary on authenticated success. */
function initialAppStateForUrl(webOAuthCallbackBoot: boolean): AppState {
  const base = initialAppState();
  if (shouldShowFirstRun(base.firstMeal, base.diary)) return base;
  if (webOAuthCallbackBoot) return { ...base, view: "signin", signinMode: "signin" };
  if (documentRouteConsumed || !webRoutingAvailable()) return base;
  const parsed = parseWebPath(window.location.pathname);
  return parsed.route.kind === "today" ? base : applyWebRoute(base, parsed.route);
}

/** Keep restore motion scoped to the diary and view that received the rows. */
/** The rows logged while the search was open raise one save signal, whichever way the person leaves it
 *  (Close, a tab, a widget link). Food details and Custom food opened from the search are still part of it. */
function rewardSearchLogs(state: AppState, next: AppState): AppState {
  const logged = next.search.logged ?? state.search.logged;
  if (!logged?.length || next.search.open || next.portion || next.customOpen) {
    // `openSearch` starts a fresh search object; keep what an unfinished visit already logged.
    return logged?.length && !next.search.logged ? { ...next, search: { ...next.search, logged } } : next;
  }
  const entryIds = logged.filter((id) => next.diary.some((entry) => entry.id === id));
  const search = { ...next.search, logged: undefined };
  // A save from Food details raised its own signal: one is enough.
  if (entryIds.length === 0 || next.logReward !== state.logReward) return { ...next, search };
  return { ...next, search, logReward: { id: logRewardId(entryIds), kind: "regular", entryIds } };
}

export function reducer(state: AppState, action: Action): AppState {
  const next = rewardSearchLogs(state, withoutMealIdeaView(reduceCore(state, action)));
  if (
    next.restoredEntryIds && next.restoredEntryIds === state.restoredEntryIds &&
    (next.diary !== state.diary || next.selectedDate !== state.selectedDate || next.view !== state.view)
  ) {
    return { ...next, restoredEntryIds: undefined };
  }
  return next;
}

/** Freeze the destination when logging opens. A manual meal pick wins while
 * the clock is still in the meal it was made in. */
function logMealAtOpen(quickLog: AppState["quickLog"], requestedMeal?: MealId) {
  const clockSlot = defaultLogMeal();
  const keepPick = quickLog.mealExplicit && quickLog.pickedDuring === clockSlot;
  const meal = resolveLogMeal(getMealConfig(), keepPick ? quickLog.meal : (requestedMeal ?? clockSlot));
  return { meal, keepPick };
}

function reduceCore(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "navigate": {
      const from = state.view;
      const enteringPlan = action.view === "dailyPlan" && (from === "recommendations" || from === "rhythm" || from === "reminders");
      return {
        ...state,
        view: action.view,
        dailyPlanOrigin: enteringPlan ? from : state.dailyPlanOrigin,
        portion: null,
        quickLog: state.quickLog.open ? { ...state.quickLog, open: false } : state.quickLog,
        search: action.view === "diary" || action.view === "nutrients" || action.view === "recommendations" || action.view === "preferences"
          ? { open: false, query: "", tab: "all" }
          : state.search,
        nutrientDetail: null,
        trendsPage: null,
        trainPage: null,
        // The meal idea keeps its occurrence when it is the destination, and
        // while the education screen it opened is on top of it, so the
        // "back" action can return to the same idea.
        mealIdeaKey:
          action.view === "mealIdea" || action.view === "timing" ? state.mealIdeaKey : null,
        signinMode: action.view === "signin" ? (action.signinMode ?? "signup") : state.signinMode,
        mikeChatOpen: false,
      };
    }
    case "applyWebRoute":
      return applyWebRoute(state, action.route);
    case "setDate": {
      return withSave(state, {
        selectedDate: action.date,
        dayRewardDate: null,
        nutrientDetail: null,
        pendingLogMotion: null,
        quickLog: { ...state.quickLog, reviewingMeal: false },
      });
    }
    case "openPortion": {
      const fromSearch = !action.target.entryId && (action.target.fromSearch ?? state.search.open);
      return {
        ...state,
        portion: fromSearch ? { ...action.target, fromSearch: true } : action.target,
        search: { ...state.search, open: false },
        mikeChatOpen: false,
      };
    }
    case "closePortion":
      return { ...state, portion: null };
    case "backToSearch":
      return {
        ...state,
        portion: null,
        customOpen: false,
        customFromSearch: false,
        search: { ...state.search, open: true, autoScan: undefined, returned: true },
      };
    case "openDockSearch": {
      const { meal } = logMealAtOpen(state.quickLog);
      const closed = state.quickLog.open ? reduceCore(state, { type: "closeQuickLog" }) : state;
      return reduceCore({ ...closed, customOpen: false }, { type: "openSearch", meal, autoScan: action.autoScan });
    }
    case "openSearch":
      return {
        ...state,
        search: {
          open: true,
          query: "",
          tab: "all",
          meal: action.meal ?? (state.quickLog.open ? state.quickLog.meal : undefined),
          ...(action.autoScan ? { autoScan: true } : {}),
        },
        portion: null,
        mikeChatOpen: false,
      };
    case "closeSearch":
      return { ...state, search: { ...state.search, open: false, autoScan: undefined } };
    case "consumeSearchAutoScan":
      return state.search.autoScan ? { ...state, search: { ...state.search, autoScan: undefined } } : state;
    case "setSearchQuery":
      return { ...state, search: { ...state.search, query: action.query, returned: undefined } };
    case "setSearchTab":
      return { ...state, search: { ...state.search, tab: action.tab } };
    case "setSearchMeal":
      return { ...state, search: { ...state.search, meal: action.meal } };
    case "openCustom":
      return {
        ...state,
        search: { ...state.search, open: false },
        portion: null,
        customOpen: true,
        customFromSearch: state.search.open,
        mikeChatOpen: false,
        customDraft: action.draft ?? state.customDraft ?? { name: "", servingGrams: "", values: {} },
      };
    case "closeCustom":
      return { ...state, customOpen: false, customFromSearch: false };
    case "saveEntry": {
      const existing = state.diary.filter((e) => e.id !== action.entry.id);
      const diary = sortedDiary([...existing, action.entry]);
      const created = createdEntryIds(state, [action.entry]);
      stampCreated(created, []);
      // A NEW row has no celebration step: the app goes straight back to Today
      // and the log-to-ring motion plays there. An edit of an existing row
      // starts no motion and stays where it is.
      const startsMotion = created.length > 0;
      const next = withSave(state, {
        diary,
        ...(startsMotion
          ? {
              view: "diary" as const,
              nutrientDetail: null,
              mealIdeaKey: null,
              mikeChatOpen: false,
              customOpen: false,
              pendingLogMotion: {
                id: `log-motion-${action.entry.id}`,
                entry: action.entry,
                previousEntries: state.diary.filter((e) => e.date === action.entry.date),
                startedAt: Date.now(),
              },
            }
          : {}),
        selectedDate: startsMotion || state.quickLog.open ? action.entry.date : state.selectedDate,
        logLanding: created.length > 0 ? { id: `landing-${action.entry.id}`, entryIds: created, date: action.entry.date } : state.logLanding,
        portion: null,
        search: { ...state.search, open: false },
        quickLog: { ...state.quickLog, open: false, selection: NO_SELECTION },
        // The save signal is raised by the same write that records the row.
        // A failed write never reaches this point: `withSave` returns the
        // error and `failedWrite` restores the previous state, so a rejected
        // save can never look like a reward.
        logReward: created.length > 0
          ? { id: logRewardId(created), kind: "regular", entryIds: created }
          : state.logReward,
        toast: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "logFromSearch": {
      const created = createdEntryIds(state, [action.entry]);
      if (created.length === 0) return state;
      stampCreated(created, []);
      const next = withSave(state, {
        diary: sortedDiary([...state.diary, action.entry]),
        search: { ...state.search, logged: [...(state.search.logged ?? []), ...created] },
        toast: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "reorderFood": {
      const { date, meal, ids, slot, entryId } = action;
      const moved = moveFood(ids, ids.indexOf(entryId), slot);
      if (moved === ids) return state;
      // A slot is meaningful only for the rows seen at pickup. Reject a
      // changed list, but allow independent quantity edits during the hold.
      const snapshot = readSnapshot();
      const disk = snapshot && state.diskRev !== undefined && snapshot.stamp !== state.diskRev
        ? sanitizePersistedState(snapshot.raw) : null;
      const current = disk ?? state;
      const rows = current.diary.filter((r) => r.date === date && r.meal === meal && !isSupplementEntry(r));
      const latest = orderedFoods(rows, current.foodOrders).map((r) => r.id);
      if (!same(latest, ids)) {
        // A replayed dispatch can already be on disk (React StrictMode).
        return disk && snapshot && same(latest, moved)
          ? reducer(state, { type: "reloadDiary", diary: disk.diary, external: { state: disk, rev: snapshot.stamp } })
          : state;
      }
      const order = makeFoodOrder(date, meal, moved);
      const foodOrders = [...(state.foodOrders ?? []).filter((item) => item.id !== order.id), order];
      const next = withSave(state, { foodOrders });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "moveEntry": {
      if (action.from === action.meal) return state;
      const entry = state.diary.find((row) => row.id === action.entryId);
      if (!entry || entry.date !== action.date || entry.meal !== action.from) return state;

      // A drag can outlive a sync update or an edit in another tab. Rebase
      // the meal-only change onto the latest row, and never revive a deletion.
      const snapshot = readSnapshot();
      const disk = snapshot && state.diskRev !== undefined && snapshot.stamp !== state.diskRev
        ? sanitizePersistedState(snapshot.raw)
        : null;
      const latest = disk ? disk.diary.find((row) => row.id === entry.id) : entry;
      if (!latest || latest.date !== action.date || latest.meal !== action.from) return state;
      const moved = { ...latest, meal: action.meal };
      const next = withSave(state, {
        diary: sortedDiary(state.diary.map((row) => row === entry ? moved : row)),
        restoredEntryIds: undefined,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "saveEntries": {
      if (action.entries.length === 0) return state;
      // A batch never writes two rows with the same id: the last edit of a
      // row wins. Distinct rows that share a food (different ids) are all kept.
      const seen = new Set<string>();
      const entries: DiaryEntry[] = [];
      for (let i = action.entries.length - 1; i >= 0; i--) {
        const e = action.entries[i];
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        entries.unshift(e);
      }
      const ids = entries.map((e) => e.id);
      const diary = sortedDiary([...removeIds(state.diary, ids), ...entries]);
      const created = createdEntryIds(state, entries);
      stampCreated(created, []);
      const next = withSave(state, {
        diary,
        // A saved batch returns to Today, on the day it was logged to, and lands on its first new row.
        ...(action.land && created.length > 0
          ? {
              view: "diary" as const,
              nutrientDetail: null,
              mealIdeaKey: null,
              mikeChatOpen: false,
              logLanding: { id: `landing-${created[0]}`, entryIds: created, date: entries[0].date },
            }
          : {}),
        selectedDate: state.quickLog.open || (action.land && created.length > 0) ? entries[0].date : state.selectedDate,
        portion: null,
        search: { ...state.search, open: false, meal: undefined },
        customOpen: false,
        // A saved batch leaves nothing selected behind.
        quickLog: { ...state.quickLog, open: false, selection: NO_SELECTION },
        // A Quick Log batch is not an ordinary unfinished log: every draft,
        // including earlier deferred ones, is left exactly as it was.
        logReward: created.length > 0
          ? { id: logRewardId(created), kind: "regular", entryIds: created }
          : state.logReward,
        // The chat receipt is a plain success: the recipe card itself carries
        // the in-message "Logged" receipt, so no Undo toast follows a food log.
        toast: action.chatConfirmation && state.mikeChatOpen && !action.land && created.length > 0
          ? { kind: "success", message: action.chatConfirmation, chatOnly: true }
          : null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "dayCompletionSync":
      return {
        ...state,
        completedDays: action.completedDays,
        dayRewardDate: action.celebrate && action.date === state.selectedDate ? action.date : null,
        dayCompletionError: null,
      };
    case "dayCompletionFailed":
      return { ...state, dayCompletionError: { date: action.date, message: action.message } };
    case "dismissDayReward":
      return state.dayRewardDate !== action.date ? state : {
        ...state,
        dayRewardDate: null,
        dayRewardDismissals: state.dayRewardDismissals + 1,
      };
    case "removeEntry": {
      const removed = state.diary.find((e) => e.id === action.entryId);
      if (!removed) return state;
      const written = withSave(state, {
        diary: state.diary.filter((e) => e.id !== action.entryId),
        portion: state.portion?.entryId === action.entryId ? null : state.portion,
        // Editing or removing a logged row is not a celebration: the reward
        // for it, if any, is dropped.
        logReward: withoutReward(state, [action.entryId]),
        pendingLogMotion: null,
      });
      if (written.storageError) return failedWrite(state, written.storageError);
      return {
        ...written,
        toast: accumulateRemoval(state.toast, [removed], droppedCompletedDays(state, written), {
          kind: "info",
          message: t("Entry removed"),
          removal: {
            title: t("Entry removed"),
            detail: isSupplementEntry(removed)
              ? `${removed.name} · ${supplementRowDose(removed)} · ${t("Supplements")}`
              : `${removed.name} · ${formatRowAmount(removed)} · ${labelMeal(removed.meal)}`,
            actionLabel: t("Restore entry"),
          },
          undoEntry: removed,
        }),
      };
    }
    case "restoredEntry":
      return reduceCore(state, { type: "restoredEntries", entries: [action.entry], completedDays: action.completedDays });
    case "restoredEntries": {
      // Pure mirror: the durable write is owned by useDiaryRecovery /
      // useFirstMeal and already succeeded.
      const known = new Set(state.diary.map((entry) => entry.id));
      const fresh = action.entries.filter((entry) => !known.has(entry.id));
      if (fresh.length === 0) return { ...state, toast: null };
      const diary = sortedDiary([...state.diary, ...fresh]);
      return {
        ...state,
        diary,
        completedDays: readCompletedDays([...state.completedDays, ...(action.completedDays ?? [])], diary),
        toast: null,
        restoredEntryIds: visibleRestoredIds(state, fresh),
      };
    }
    case "undoToast": {
      const toast = state.toast;
      if (!toast) return state;
      // The Mike chat receipt supplies the exact rows from its save.
      if (toast.undoIds && toast.undoIds.length > 0) {
        return withSave(state, {
          diary: removeIds(state.diary, toast.undoIds),
          toast: null,
          logReward: withoutReward(state, toast.undoIds),
          pendingLogMotion: null,
        });
      }
      if (toast.undoEntry) {
        const entry = toast.undoEntry;
        if (state.diary.some((e) => e.id === entry.id)) return withSave(state, { toast: null });
        const next = withSave(state, { diary: sortedDiary([...state.diary, entry]), toast: null }, toast.undoCompletedDays);
        // A failed durable restore leaves the diary and its totals untouched
        // and keeps the SAME removal on screen, so Restore stays retryable.
        if (next.storageError) {
          return { ...state, toast: { ...toast, restoreError: next.storageError } };
        }
        return { ...next, restoredEntryIds: visibleRestoredIds(state, [entry]) };
      }
      if (toast.undoEntries && toast.undoEntries.length > 0) {
        const existingIds = new Set(state.diary.map((e) => e.id));
        const toRestore = toast.undoEntries.filter((e) => !existingIds.has(e.id));
        const next = withSave(state, { diary: sortedDiary([...state.diary, ...toRestore]), toast: null }, toast.undoCompletedDays);
        if (next.storageError) {
          return { ...state, toast: { ...toast, restoreError: next.storageError } };
        }
        return toRestore.length > 0 ? { ...next, restoredEntryIds: visibleRestoredIds(state, toRestore) } : next;
      }
      return withSave(state, { toast: null });
    }
    case "dismissLogMotion":
      return state.pendingLogMotion && (action.id === undefined || state.pendingLogMotion.id === action.id)
        ? { ...state, pendingLogMotion: null }
        : state;
    case "consumeLogLanding":
      return state.logLanding && state.logLanding.id === action.id ? { ...state, logLanding: null } : state;
    case "dismissToast":
      return { ...state, toast: null };
    case "saveCustomFood": {
      const customFoods = [...state.customFoods.filter((c) => c.id !== action.food.id), action.food];
      stampCreated([], newCustomFoodIds(state, [action.food]));
      const next = withSave(state, {
        customFoods,
        customDraft: null,
        customOpen: false,
        // Land back in search with My foods selected so the new food is findable.
        search: { open: !action.fromFirstMeal, query: "", tab: "my", meal: state.search.meal },
        toast: { kind: "success", message: t("Custom food saved") },
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "updateCustomFood": {
      const exists = state.customFoods.some((c) => c.id === action.food.id);
      const customFoods = exists
        ? state.customFoods.map((c) => (c.id === action.food.id ? action.food : c))
        : [...state.customFoods, action.food];
      if (!exists) stampCreated([], [action.food.id]);
      const diary = action.entryId && action.entryName
        ? state.diary.map((e) => (e.id === action.entryId ? { ...e, name: action.entryName! } : e))
        : state.diary;
      const next = withSave(state, {
        customFoods,
        diary,
        toast: { kind: "info", message: t("Saved changes") },
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "deleteCustomFood": {
      const target = state.customFoods.find((c) => c.id === action.id);
      if (!target || target.archived) return state;
      const used = state.diary.some((entry) => entry.foodId === action.id);
      const customFoods = used
        ? state.customFoods.map((c) => (c.id === action.id ? { ...c, archived: true } : c))
        : state.customFoods.filter((c) => c.id !== action.id);
      const next = withSave(state, { customFoods });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "restoreCustomFood": {
      const exists = state.customFoods.some((c) => c.id === action.food.id);
      const customFoods = exists
        ? state.customFoods.map((c) => (c.id === action.food.id ? action.food : c))
        : [...state.customFoods, action.food];
      const next = withSave(state, { customFoods });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "saveQuickMacroEntry": {
      // A quick macro entry is one serving of what the person typed; it never reads as 100 g.
      const quickEntry: DiaryEntry = { ...action.entry, amount: action.entry.amount ?? 1, unit: action.entry.unit ?? "serving" };
      const customFoods = [...state.customFoods.filter((c) => c.id !== action.food.id), action.food];
      const diary = sortedDiary([...state.diary.filter((e) => e.id !== quickEntry.id), quickEntry]);
      const created = createdEntryIds(state, [quickEntry]);
      stampCreated(created, newCustomFoodIds(state, [action.food]));
      const next = withSave(state, {
        customFoods,
        diary,
        ...(action.land
          ? {
              view: "diary" as const,
              selectedDate: quickEntry.date,
              logLanding: { id: `landing-${quickEntry.id}`, entryIds: [quickEntry.id], date: quickEntry.date },
            }
          : {}),
        search: { ...state.search, open: false },
        quickLog: { ...state.quickLog, open: false },
        logReward: created.length > 0 ? { id: logRewardId(created), kind: "regular", entryIds: created } : state.logReward,
        toast: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "saveCustomRecipe": {
      const customRecipes = [...state.customRecipes.filter((r) => r.id !== action.recipe.id), action.recipe];
      const next = withSave(state, { customRecipes });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "removeCustomRecipe": {
      const next = withSave(state, {
        customRecipes: state.customRecipes.filter((r) => r.id !== action.id),
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "clearMealEntries": {
      const removed = state.diary.filter(
        (e) => e.date === action.date && e.meal === action.meal && !(action.keepSupplements && isSupplementEntry(e)),
      );
      if (removed.length === 0) return state;
      const removedIds = removed.map((e) => e.id);
      const countLabel = t("{count, plural, one {# item} other {# items}}", { count: removed.length });
      const mealName = labelMeal(action.meal).toLowerCase();
      const written = withSave(state, {
        diary: removeIds(state.diary, removedIds),
        logReward: withoutReward(state, removedIds),
        pendingLogMotion: null,
      });
      if (written.storageError) return failedWrite(state, written.storageError);
      return {
        ...written,
        toast: accumulateRemoval(state.toast, removed, droppedCompletedDays(state, written), {
          kind: "info",
          message: t("Cleared {meal}", { meal: mealName }),
          undoEntries: removed,
          removal: {
            title: t("Cleared {meal}", { meal: mealName }),
            detail: countLabel,
            actionLabel: t("Undo"),
          },
        }),
      };
    }
    case "restoreBackup": {
      const incoming = action.backupState;
      if (action.mode === "replace") {
        const diary = sortedDiary(incoming.diary);
        const next = withSave(state, {
          diary,
          customFoods: incoming.customFoods,
          customRecipes: incoming.customRecipes ?? [],
          preferences: incoming.preferences,
          savedPortions: incoming.savedPortions,
          foodOrders: incoming.foodOrders,
          completedDays: readCompletedDays(incoming.completedDays, diary),
          logReward: null,
          pendingLogMotion: null,
          toast: { kind: "success", message: t("Restored backup") },
        });
        return next.storageError ? failedWrite(state, next.storageError) : next;
      }
      const incomingDiaryIds = new Set(incoming.diary.map((e) => e.id));
      const diary = sortedDiary([...state.diary.filter((e) => !incomingDiaryIds.has(e.id)), ...incoming.diary]);
      const incomingFoodIds = new Set(incoming.customFoods.map((c) => c.id));
      const customFoods = [...state.customFoods.filter((c) => !incomingFoodIds.has(c.id)), ...incoming.customFoods];
      const incomingRecipes = incoming.customRecipes ?? [];
      const incomingRecipeIds = new Set(incomingRecipes.map((r) => r.id));
      const customRecipes = [...state.customRecipes.filter((r) => !incomingRecipeIds.has(r.id)), ...incomingRecipes];
      const incomingPortionIds = new Set(incoming.savedPortions.map((p) => p.id));
      const savedPortions = [...state.savedPortions.filter((p) => !incomingPortionIds.has(p.id)), ...incoming.savedPortions];
      const completedDays = [...new Set([...state.completedDays, ...readCompletedDays(incoming.completedDays, diary)])];
      const next = withSave(state, {
        diary,
        customFoods,
        customRecipes,
        savedPortions,
        foodOrders: mergeById([], incoming.foodOrders ?? [], state.foodOrders ?? []),
        completedDays,
        pendingLogMotion: null,
        toast: { kind: "success", message: t("Merged backup into your diary") },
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
      return withSave(state, { diary: action.entries, demo: true, logReward: null, pendingLogMotion: null });
    case "clearDemo": {
      const diary = state.diary.filter((e) => !e.id.startsWith("demo-"));
      return withSave(state, { diary, demo: false, logReward: null, pendingLogMotion: null, toast: { kind: "info", message: t("Sample diary cleared") } });
    }
    case "openNutrient": {
      const next = action.fromMap ? reduceCore(state, { type: "navigate", view: "nutrients" }) : state;
      return { ...next, nutrientDetail: action.nutrientId, privateNutrientDetail: action.privateSource };
    }
    case "closeNutrient":
      return { ...state, nutrientDetail: null };
    case "openTrendsMicros":
      return { ...reduceCore(state, { type: "navigate", view: "nutrients" }), trendsPage: "micros" };
    case "closeTrendsPage":
      return state.trendsPage ? { ...state, trendsPage: null } : state;
    case "openWidgetPage": {
      const today = applyWebRoute(state, { kind: "day", date: todayKey() });
      const widgetVisit = (state.widgetVisit ?? 0) + 1;
      return action.page === "macros" || action.page === "micros"
        ? { ...reduceCore(today, { type: "navigate", view: "nutrients" }), trendsPage: action.page, widgetVisit }
        : { ...reduceCore(today, { type: "navigate", view: "recommendations" }), trainPage: action.page, widgetVisit };
    }
    case "openMealIdea":
      return { ...state, view: "mealIdea", mealIdeaKey: action.occurrenceKey, portion: null };
    case "closeMealIdea":
      return { ...state, view: "dailyPlan", mealIdeaKey: null };
    case "openQuickLog": {
      const { meal, keepPick } = logMealAtOpen(state.quickLog, action.meal);
      return {
        ...state,
        portion: null,
        search: { ...state.search, open: false, meal: undefined },
        customOpen: false,
        mikeChatOpen: false,
        quickLog: {
          open: true,
          tab: "recent",
          date: state.selectedDate,
          meal,
          mealExplicit: keepPick,
          pickedDuring: keepPick ? state.quickLog.pickedDuring : undefined,
          // Nothing is preselected: the batch starts empty and only holds
          // what the user explicitly added.
          selection: NO_SELECTION,
          // "Now": the time follows the clock until the person sets one.
          time: "",
        },
      };
    }
    case "closeQuickLog":
      return { ...state, quickLog: { ...state.quickLog, open: false, selection: NO_SELECTION } };
    case "openMikeChat":
      return { ...state, mikeChatOpen: true, mikeChatPrompt: action.prompt ?? null, toast: state.toast?.chatOnly ? null : state.toast };
    case "consumeMikeChatPrompt":
      return state.mikeChatPrompt ? { ...state, mikeChatPrompt: null } : state;
    case "closeMikeChat":
      return { ...state, mikeChatOpen: false, toast: state.toast?.chatOnly ? null : state.toast };
    case "setQuickLogDate": {
      if (state.quickLog.date === action.date) return state;
      // The explicit batch survives a date change (it is never replaced with
      // something the user cannot see). A repeated meal that now equals the
      // destination day and meal is dropped: it is not repeated onto itself.
      const selection = dropDestinationMealPicks(state.quickLog.selection, action.date, state.quickLog.meal);
      return { ...state, quickLog: { ...state.quickLog, date: action.date, selection, reviewingMeal: false } };
    }
    case "setQuickLogTab": {
      // Switching lists never changes the batch: a selection made in one tab
      // is still counted and still logged from another.
      if (action.tab === state.quickLog.tab) return state;
      return { ...state, quickLog: { ...state.quickLog, tab: action.tab, reviewingMeal: false } };
    }
    case "setQuickLogMeal": {
      // A hand-picked meal is an explicit choice: it wins over inference
      // until the user picks another one.
      const selection = dropDestinationMealPicks(state.quickLog.selection, state.quickLog.date, action.meal);
      return { ...state, quickLog: { ...state.quickLog, meal: action.meal, selection, mealExplicit: true, pickedDuring: defaultLogMeal(), reviewingMeal: false } };
    }
    case "setQuickLogTime":
      return state.quickLog.time === action.time ? state : { ...state, quickLog: { ...state.quickLog, time: action.time } };
    case "selectQuickLog":
      return { ...state, quickLog: { ...state.quickLog, selection: action.selection, reviewingMeal: false } };
    case "toggleQuickLogPick": {
      if (!state.quickLog.open) return state;
      const { pick } = action;
      // A meal is never repeated onto its own day and meal.
      if (pick.kind === "meal" && pick.date === state.quickLog.date && pick.meal === state.quickLog.meal) return state;
      return {
        ...state,
        quickLog: { ...state.quickLog, selection: togglePick(state.quickLog.selection, pick), reviewingMeal: false },
      };
    }
    case "reviewQuickLogMeal":
      return {
        ...state,
        quickLog: {
          ...state.quickLog,
          reviewingMeal: action.reviewing && state.quickLog.selection.some((pick) => pick.kind === "meal"),
        },
      };
    case "saveSavedPortion": {
      const replacedIds = new Set(
        state.savedPortions
          .filter((p) => p.id === action.portion.id || p.foodId === action.portion.foodId)
          .map((p) => p.id),
      );
      const savedPortions = [
        ...state.savedPortions.filter((p) => !replacedIds.has(p.id)),
        action.portion,
      ];
      // A replaced saved portion keeps its place in the batch, now under its
      // new id, and never appears twice.
      const remapped = state.quickLog.selection.some((pick) => pick.kind === "saved" && replacedIds.has(pick.savedId))
        ? state.quickLog.selection.reduce<QuickLogPick[]>((acc, pick) => {
            const next: QuickLogPick =
              pick.kind === "saved" && replacedIds.has(pick.savedId) ? { kind: "saved", savedId: action.portion.id } : pick;
            if (!acc.some((existing) => existing.kind === "saved" && next.kind === "saved" && existing.savedId === next.savedId)) acc.push(next);
            return acc;
          }, [])
        : null;
      const quickLog = remapped ? { ...state.quickLog, selection: remapped } : state.quickLog;
      const next = withSave(state, {
        savedPortions,
        quickLog,
        toast: { kind: "success", message: t("Saved this portion") },
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "removeSavedPortion":
      return withSave(state, {
        savedPortions: state.savedPortions.filter((p) => p.id !== action.id),
        // A removed saved portion leaves the batch with it.
        quickLog: state.quickLog.selection.some((pick) => pick.kind === "saved" && pick.savedId === action.id)
          ? {
              ...state.quickLog,
              selection: state.quickLog.selection.filter((pick) => !(pick.kind === "saved" && pick.savedId === action.id)),
            }
          : state.quickLog,
        toast: { kind: "info", message: t("Removed from saved portions") },
      });
    case "reloadDiary": {
      // A refresh RE-READS what is on disk, and it never writes: the diary
      // is the only thing that changes. The selected day, the tab, the
      // drafts, the search and the transient signals are all untouched.
      const reloaded = {
        ...state,
        diary: sortedDiary(action.diary),
        completedDays: readCompletedDays(state.completedDays, action.diary),
        pendingLogMotion: null,
      };
      const external = action.external;
      if (!external) return reloaded;
      // Another tab wrote bloom:v1. Adopt what it holds (the diary and the
      // lists that carry food) and say so. The toast, and so any pending
      // Undo, is left exactly as it was. Nothing is written.
      if (external.rev === state.diskRev) return state;
      const disk = external.state;
      const diary = sortedDiary(disk.diary);
      const changed = !same(diary, state.diary) || !same(disk.customFoods, state.customFoods) ||
        !same(disk.customRecipes ?? [], state.customRecipes) || !same(disk.savedPortions, state.savedPortions);
      return {
        ...reloaded,
        diary,
        completedDays: readCompletedDays(disk.completedDays, diary),
        customFoods: disk.customFoods,
        customRecipes: disk.customRecipes ?? [],
        savedPortions: disk.savedPortions,
        foodOrders: disk.foodOrders,
        preferences: disk.preferences,
        diskRev: external.rev,
        ...(changed ? { tabNotice: { seq: (state.tabNotice?.seq ?? 0) + 1 } } : {}),
      };
    }
    case "dismissTabNotice":
      return state.tabNotice ? { ...state, tabNotice: null } : state;
    case "syncApplied": {
      const diary = sortedDiary(action.diary);
      return {
        ...state,
        diary,
        customFoods: action.customFoods,
        completedDays: readCompletedDays(action.completedDays, diary),
        diskRev: action.diskRev,
      };
    }
    case "syncAppliedDocs":
      return {
        ...state,
        preferences: action.preferences,
        customRecipes: action.customRecipes,
        savedPortions: action.savedPortions,
        foodOrders: action.foodOrders,
        diskRev: action.diskRev,
      };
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
      // A restore puts back rows that were genuinely removed; it is not a new
      // save, so it never raises a reward / replays the save celebration.
      const logReward = action.silent
        ? withoutReward(state, action.removeEntryIds ?? [])
        : created.length > 0
          ? { id: logRewardId(created), kind: "first-meal" as const, entryIds: created }
          : action.removeEntryIds
            ? withoutReward(state, action.removeEntryIds)
            : state.logReward;
      return {
        ...state,
        diary,
        completedDays: readCompletedDays(state.completedDays, diary),
        firstMeal: action.firstMeal,
        logReward,
        ...(action.silent && action.addEntries && action.addEntries.length > 0
          ? { restoredEntryIds: visibleRestoredIds(state, action.addEntries) }
          : {}),
      };
    }
    default:
      return state;
  }
}

/** The meal's name as the person sees it: their own name for a renamed or added meal, the default name otherwise. */
export function labelMeal(m: MealId): string {
  return mealName(getMealConfig(), m);
}

/** The Log sheet's state with its meal resolved against the person's visible meals: a meal hidden or removed while the sheet
 *  was open logs to their first visible meal instead of a meal that is no longer a target. */
export function useResolvedQuickLog(): AppState["quickLog"] {
  const { state } = useAppState();
  const config = useSyncExternalStore(subscribeMealConfig, getMealConfig, getMealConfig);
  const { quickLog } = state;
  return useMemo(() => {
    const meal = resolveLogMeal(config, quickLog.meal);
    return meal === quickLog.meal ? quickLog : { ...quickLog, meal };
  }, [config, quickLog]);
}

interface Ctx {
  state: AppState;
  dispatch: React.Dispatch<Action>;
}

const AppStateContext = createContext<Ctx | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const auth = useAuthOptional();
  // Detected once, on the first render, while the URL still holds the
  // callback: the auth layer above consumes it in its own mount effect, which
  // runs after this child's effects, so routing must not canonicalize the
  // path out from under it before then.
  const webOAuthBootRef = useRef<boolean | null>(null);
  if (webOAuthBootRef.current === null) {
    webOAuthBootRef.current = detectWebOAuthCallbackBoot(auth);
  }
  const [state, reduce] = useReducer(reducer, undefined, () => initialAppStateForUrl(webOAuthBootRef.current === true));
  useEffect(() => {
    documentRouteConsumed = true;
  }, []);
  useEffect(() => attachForegroundFlush(), []);
  const prevCustomFoodsRef = useRef<CustomFood[]>(state.customFoods);
  const prevCustomFingerprintsRef = useRef<Map<string, string>>(
    new Map(state.customFoods.map((food) => [food.id, verificationFingerprint(food)])),
  );
  useEffect(() => {
    reconcileVerificationStatuses(state.customFoods);
    purgeLeftoverFoods(state);
  }, []);
  useEffect(() => {
    const prev = prevCustomFoodsRef.current;
    const prevFingerprints = prevCustomFingerprintsRef.current;
    prevCustomFoodsRef.current = state.customFoods;
    if (prev === state.customFoods) return;
    const nextFingerprints = new Map<string, string>();
    const nextIds = new Set<string>();
    for (const food of state.customFoods) {
      const fp = verificationFingerprint(food);
      nextFingerprints.set(food.id, fp);
      nextIds.add(food.id);
      if (prevFingerprints.get(food.id) !== fp) {
        enqueueCustomFoodVerification(food);
      }
    }
    prevCustomFingerprintsRef.current = nextFingerprints;
    for (const food of prev) {
      if (!nextIds.has(food.id)) {
        dropDeletedCustomFood(food.id);
      }
    }
    syncDeletedFoods(prev, state);
    reconcileVerificationStatuses(state.customFoods);
  }, [state.customFoods]);
  const firstRun = shouldShowFirstRun(state.firstMeal, state.diary);
  // While the auth layer owns an OAuth callback the URL stays untouched and
  // the screen stays on Sign-in; the resolution effects below release both
  // once the outcome is final.
  const [webOAuthPending, setWebOAuthPending] = useState(
    () => webOAuthBootRef.current === true && !shouldShowFirstRun(state.firstMeal, state.diary),
  );
  // Fresh reads for the resolution check below: a layout effect runs at every
  // commit, before any microtask that check schedules.
  const authRef = useRef(auth);
  const webOAuthPendingRef = useRef(webOAuthPending);
  useLayoutEffect(() => {
    authRef.current = auth;
    webOAuthPendingRef.current = webOAuthPending;
  });
  useWebRouteSync({
    slice: {
      view: state.view,
      selectedDate: state.selectedDate,
      searchOpen: state.search.open,
      customOpen: state.customOpen,
      quickLogOpen: state.quickLog.open,
      portion: state.portion ? { editing: Boolean(state.portion.entryId) } : null,
      nutrientDetail: state.privateNutrientDetail ? null : state.nutrientDetail,
      trendsPage: state.trendsPage ?? null,
      mealIdeaKey: state.mealIdeaKey,
      signinMode: state.signinMode,
    },
    // First-run onboarding owns the screen; the URL stays as it was until it ends.
    // An OAuth callback in flight owns it too: the auth layer scrubs the URL
    // before routing canonicalizes it.
    paused: firstRun || webOAuthPending,
    apply: (route) => reduce({ type: "applyWebRoute", route }),
  });
  // W-02 · another tab wrote bloom:v1: re-read it and adopt what it holds.
  // The `storage` event never fires in the tab that wrote, so this is only
  // ever another tab (or a legacy writer). Reading the disk, not the event's
  // newValue, keeps one source of truth and survives a cleared/blocked key.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      const snapshot = readSnapshot();
      const clean = snapshot ? sanitizePersistedState(snapshot.raw) : null;
      if (!snapshot || !clean) return;
      reduce({ type: "reloadDiary", diary: clean.diary, external: { state: clean, rev: snapshot.stamp } });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const noticeSeq = state.tabNotice?.seq;
  useEffect(() => {
    if (noticeSeq === undefined) return;
    const timer = window.setTimeout(() => reduce({ type: "dismissTabNotice" }), 6000);
    return () => window.clearTimeout(timer);
  }, [noticeSeq]);
  const prevHealthSyncRef = useRef<{ diary: DiaryEntry[]; demo: boolean } | null>(null);

  useEffect(() => {
    const prev = prevHealthSyncRef.current;
    prevHealthSyncRef.current = { diary: state.diary, demo: state.demo };
    if (!prev) return;
    if (state.demo || prev.demo) return;
    if (state.diary === prev.diary) return;
    if (!isAppleHealthMealWriteEnabled()) return;

    const diff = diffDiaryForAppleHealth(prev.diary, state.diary);
    if (diff.added.length === 0 && diff.updated.length === 0 && diff.removedIds.length === 0) return;

    const getFood = getFoodResolver(state.customFoods);
    void syncDiaryDiffToAppleHealth(diff, getFood);
  }, [state.diary, state.demo, state.customFoods]);

  const dispatch = useCallback((action: Action) => {
    if ((action.type === "navigate" && !action.immediate) || action.type === "openQuickLog" ||
        action.type === "openCustom" || action.type === "openMealIdea") {
      // Keep the previous screen and its controls visible while a route loads.
      startTransition(() => reduce(action));
      return;
    }
    reduce(action);
  }, []);

  // Resolve a web OAuth callback the auth layer consumed on boot, on positive
  // evidence only: an auth error (failure) or an authenticated session
  // (success). Success goes to the normal diary; a failure stays on Sign-in,
  // where the error renders next to the retry buttons. The URL is released
  // only once the outcome is final, so the single canonicalizing rewrite
  // happens from the callback path and keeps the params the auth layer left
  // behind. A silent cancel sets no auth state at all — the microtask below
  // resolves it once the mount commit has fully settled.
  useEffect(() => {
    if (!webOAuthPending) return;
    if (urlCarriesWebOAuthCallback()) return; // not consumed yet
    if (auth?.busy) return; // the code exchange is still in flight
    if (auth?.error) {
      setWebOAuthPending(false);
      return;
    }
    if (auth?.status === "authenticated") {
      setWebOAuthPending(false);
      dispatch({ type: "navigate", view: "diary", immediate: true });
    }
  }, [auth, webOAuthPending, dispatch]);

  // A silent cancel sets no auth state, so no re-render runs the effect
  // above. Check once the mount commit has fully settled: the auth layer's
  // own mount effect runs in the same commit after this child's, and any
  // state it set has rendered by the time this microtask runs — so an
  // in-flight code exchange reads as busy here, never as a cancel.
  useEffect(() => {
    if (!webOAuthPending) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || !webOAuthPendingRef.current) return;
      const current = authRef.current;
      if (!current || current.busy) return;
      if (urlCarriesWebOAuthCallback()) return;
      setWebOAuthPending(false);
      if (!current.error && current.status === "authenticated") {
        dispatch({ type: "navigate", view: "diary", immediate: true });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [webOAuthPending, dispatch]);

  const ctx = useMemo(() => ({ state, dispatch }), [state, dispatch]);
  return (
    <AppStateContext.Provider value={ctx}>
      {children}
      <TabChangeNotice visible={Boolean(state.tabNotice)} />
    </AppStateContext.Provider>
  );
}

/** W-02 · the "Changed in another tab" notice. A polite status line, not a
 *  toast: it never takes the toast slot, so a pending Undo stays where it is,
 *  and it cannot take a tap or focus. No motion, so reduced-motion needs no
 *  special case. Existing Stone & Tide tokens in both themes; 13px / 500 is
 *  the DESIGN Metadata/Labels size. The live region is always mounted so the
 *  text is announced when it appears. */
function TabChangeNotice({ visible }: { visible: boolean }) {
  const t = useT();
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="tab-change-notice"
      style={
        visible
          ? {
              position: "fixed",
              top: "calc(12px + env(safe-area-inset-top, 0px))",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 60,
              padding: "8px 14px",
              borderRadius: "var(--mike-radius-pill, 999px)",
              background: "var(--mike-surface, #FFFFFF)",
              color: "var(--mike-ink, #111417)",
              boxShadow: "0 4px 16px rgba(17, 20, 23, 0.16)",
              fontSize: 13,
              fontWeight: 500,
              lineHeight: "18px",
              pointerEvents: "none",
              whiteSpace: "nowrap",
            }
          : { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }
      }
    >
      {visible ? t("Changed in another tab") : ""}
    </div>
  );
}

/** Like useAppState, but null outside a provider (for display-only lookups in components that also render in isolation). */
export function useOptionalAppState(): Ctx | null {
  return useContext(AppStateContext);
}

export function useAppState(): Ctx {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error("useAppState outside provider");
  return ctx;
}

export interface FoodLogWriteOutcome {
  ok: boolean;
  error: string | null;
}

/** Durable recovery for removed Diary rows (one exact row, or a batch).
 *
 *  The write happens HERE, in an event handler, not inside the reducer:
 *  reducers may be double-invoked in development, and a retryable action must
 *  have a single synchronous outcome so a failed write can report the truth
 *  and leave the SAME removal on screen. The reducer only mirrors a write
 *  that already succeeded (durable before publish: there is never a visible
 *  row that disk lacks, so no other writer can resurrect or drop one).
 *
 *  Rows already on disk are kept exactly as stored (they may carry newer
 *  fields than the removal snapshot) and that stored version is what is
 *  mirrored. Only genuinely missing rows are added, in one write. */
export function useDiaryRecovery() {
  const { dispatch } = useAppState();

  const restoreEntries = useCallback((entries: DiaryEntry[], completedDays: readonly string[] = []): FoodLogWriteOutcome => {
    if (entries.length === 0) return { ok: true, error: null };
    const disk = readRawState();
    if (!disk) return { ok: false, error: t("That entry couldn't be restored. Try again.") };
    const entryIds = new Set(entries.map((entry) => entry.id));
    const stored = new Map(
      disk.diary.filter((entry) => entryIds.has(entry.id)).map((entry) => [entry.id, entry]),
    );
    const missing = entries.filter((entry) => !stored.has(entry.id));
    // The removal dropped the completion of any day whose dinner went with
    // it; the same write puts those days back so Undo is exact.
    let restoredDays: string[] = [];
    if (missing.length > 0) {
      const diary = sortedDiary([...disk.diary, ...missing]);
      restoredDays = readCompletedDays([...(disk.completedDays ?? []), ...completedDays], diary);
      const error = saveState({ ...disk, diary, completedDays: restoredDays });
      if (error) return { ok: false, error };
    }
    dispatch({
      type: "restoredEntries",
      entries: entries.map((entry) => stored.get(entry.id) ?? entry),
      completedDays: restoredDays,
    });
    return { ok: true, error: null };
  }, [dispatch]);

  const restoreEntry = useCallback(
    (entry: DiaryEntry, completedDays: readonly string[] = []): FoodLogWriteOutcome => restoreEntries([entry], completedDays),
    [restoreEntries],
  );

  return { restoreEntry, restoreEntries };
}

/** Day completion is written once in the event handler. The reducer only
 *  mirrors confirmed data so StrictMode or a double tap cannot replay it. */
export function useDayCompletion() {
  const { state, dispatch } = useAppState();
  return (date: string, complete: boolean) => {
    if (date !== state.selectedDate || !isValidKey(date)) return;
    const disk = readRawState() ?? persisted(state);
    const current = readCompletedDays(disk.completedDays, disk.diary);
    if (!hasDinnerLog(disk.diary, date) || current.includes(date) === complete) return;
    const completedDays = complete ? [...current, date].sort() : current.filter((day) => day !== date);
    if (saveState({ ...disk, completedDays })) {
      const message = complete ? t("Couldn’t mark this day complete. Try again.") : t("Couldn’t reopen this day. Try again.");
      dispatch({ type: "dayCompletionFailed", date, message });
      return;
    }
    dispatch({ type: "dayCompletionSync", date, completedDays, celebrate: complete });
  };
}

export { STORAGE_KEY };
