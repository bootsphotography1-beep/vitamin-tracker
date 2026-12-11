import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import type { CustomFood, CustomRecipe, DiaryEntry, PersistedState, Preferences, SavedPortion } from "../lib/storage";
import { STORAGE_KEY, commitState, defaultState, hasDinnerLog, loadStateWithStamp, mergeById, readCompletedDays, readFoodLogDrafts, readRawState, readSnapshot, revOfStamp, sanitizePersistedState, saveState, withFoodLogDrafts } from "../lib/storage";
import { isValidKey, todayKey } from "../lib/dates";
import { mealMoment, mikeNow } from "../lib/mikeMealMoment";
import type { MealSlot } from "../lib/nutrition";
import type { NutrientId } from "../data/nutrients";
import { sanitizeFirstMeal, shouldShowFirstRun, type FirstMealState } from "../lib/firstMeal";
import { parseWebPath, useWebRouteSync, webRoutingAvailable, type WebRoute } from "../lib/webRoutes";
import {
  removeFoodLogDraft,
  upsertFoodLogDraft,
  type FoodLogDraft,
  type RestoredPortion,
} from "../lib/foodLogDraft";
import {
  NO_SELECTION,
  dropDestinationMealPicks,
  togglePick,
  type QuickLogPick,
  type QuickLogSelection,
  type QuickLogTab,
} from "../lib/quickLog";
import { getFoodResolver } from "../lib/foods";
import { isAppleHealthMealWriteEnabled } from "../lib/appleHealth";
import { diffDiaryForAppleHealth, syncDiaryDiffToAppleHealth } from "../lib/appleHealthSync";
import { readRefreshableSession } from "../lib/supabaseAuth";
import { stampCreatedRows } from "../lib/sync/adapter";
import { isUuid } from "../lib/sync/types";
import { mealIdeasEnabled } from "../lib/mikeFeatures";

export type View =
  | "diary"
  | "nutrients"
  | "recommendations"
  | "preferences"
  | "mascotItems"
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
  meal: MealSlot;
  /** Existing entry id when editing. */
  entryId?: string;
  presetGrams?: number;
  /** Cold-resume: restore the exact editor state of an unfinished log. */
  restored?: RestoredPortion;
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
  meal: MealSlot;
  /** True once the user has chosen the meal by hand. An explicit choice
   *  wins over the clock while the clock still points at the same meal. */
  mealExplicit: boolean;
  /** The clock's meal when the hand pick was made. Once the clock moves on
   *  (lunch to dinner), the pick expires and + follows the clock again. */
  pickedDuring?: MealSlot;
  /** The explicit batch: empty on open, grown one + tap at a time, in any tab.
   *  Stored by reference so a removed food can never be resurrected. */
  selection: QuickLogSelection;
  reviewingMeal?: boolean;
  /** The time of day the batch is logged at, "HH:mm". Empty or missing means "now" (the time Log Foods is tapped). */
  time?: string;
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
  search: { open: boolean; query: string; tab: "all" | "my"; meal?: MealSlot; autoScan?: boolean };
  /** Custom food form draft (kept across navigation so blanks stay blank) */
  customOpen: boolean;
  customDraft: {
    name: string;
    brand?: string;
    gtinUpc?: string;
    ocrWarnings?: string[];
    sourceLabelPhotoScanned?: boolean;
    submitToDb?: boolean;
    servingGrams: string;
    servingUnitId?: string;
    values: Record<string, string>;
  } | null;
  quickLog: QuickLogState;
  lastLog: LastLog | null;
  /** The transient save signal. Null until a confirmed new save, and cleared
   *  by Undo or by an action that invalidates the saved rows. */
  logReward: LogReward | null;
  /** The log-to-ring animation to play on Today. Transient, never persisted;
   *  cleared when it ends, on a tap, or when the rows it describes change. */
  pendingLogMotion: PendingLogMotion | null;
  /** Where the diary lands after a log: the new rows to scroll to and highlight. Consumed by Today. */
  logLanding: LogLanding | null;
  dismissedConfirmationId: string | null;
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
  /** Round 7 · every unfinished ORDINARY food log (separate from firstMeal).
   *  Each has its own stable id, so a deferred draft survives a later save or
   *  discard. */
  foodLogDrafts: FoodLogDraft[];
  /** The log currently being edited. Null at a fresh entry point; set by a
   *  checkpoint and by resume, so a save/discard can clear exactly one draft. */
  activeFoodLogDraftId: string | null;
  /** A failed checkpoint keeps the input and surfaces the truth here. */
  foodLogDraftError: string | null;
  nutrientDetail: NutrientId | null;
  privateNutrientDetail?: boolean;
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

export interface ToastState {
  kind: "success" | "error" | "info";
  message: string;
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
    quickLog: { open: false, tab: "recent", date: today, meal: mealMoment(mikeNow()).slot, mealExplicit: false, selection: NO_SELECTION },
    lastLog: null,
    // Transient: a reward never survives a reload.
    logReward: null,
    pendingLogMotion: null,
    logLanding: null,
    dismissedConfirmationId: null,
    toast: null,
    tabNotice: null,
    diskRev: loaded.stamp,
    firstMeal: loaded.state.firstMeal ?? null,
    foodLogDrafts: readFoodLogDrafts(loaded.state),
    activeFoodLogDraftId: null,
    foodLogDraftError: null,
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
  | { type: "navigate"; view: View; signinMode?: "signup" | "signin" }
  /** Put the reducer on the page a URL names (W-01). Used for the first load
   *  and for Back/Forward; it persists nothing. */
  | { type: "applyWebRoute"; route: WebRoute }
  | { type: "setDate"; date: string }
  | { type: "openPortion"; target: PortionTarget; /** SearchScreen continuing the same checkpointed session. */ continueDraft?: boolean }
  | { type: "closePortion" }
  | { type: "openSearch"; meal?: MealSlot; autoScan?: boolean }
  | { type: "consumeSearchAutoScan" }
  | { type: "closeSearch" }
  | { type: "setSearchQuery"; query: string }
  | { type: "setSearchTab"; tab: "all" | "my" }
  | { type: "openCustom"; draft?: AppState["customDraft"] }
  | { type: "closeCustom" }
  | { type: "saveEntry"; entry: DiaryEntry; /** The unfinished log this add completes (only the ordinary new-portion path passes it). */ draftId?: string }
  | { type: "moveEntry"; entryId: string; date: string; from: MealSlot; meal: MealSlot }
  | { type: "saveEntries"; entries: DiaryEntry[]; successMessage?: string; /** The person logged this from a log screen: return to Today and land on the new rows. */ land?: boolean }
  | { type: "removeEntry"; entryId: string }
  | { type: "dayCompletionSync"; date: string; completedDays: string[]; celebrate: boolean }
  | { type: "dayCompletionFailed"; date: string; message: string }
  | { type: "dismissDayReward"; date: string }
  /** Pure mirror of a durable single-row restore the hook already wrote. */
  | { type: "restoredEntry"; entry: DiaryEntry; completedDays?: string[] }
  | { type: "undoToast" }
  | { type: "undoLastLog"; eventId?: string }
  | { type: "dismissSaveConfirmation"; id: string }
  /** The log-to-ring motion ended (or a tap finished it). With an `id`, only
   *  that motion is dismissed, so a late dismissal never cancels a newer log. */
  | { type: "dismissLogMotion"; id?: string }
  | { type: "dismissToast" }
  | { type: "saveCustomFood"; food: CustomFood; fromFirstMeal?: boolean }
  | { type: "updateCustomFood"; food: CustomFood; entryId?: string; entryName?: string }
  | { type: "saveQuickMacroEntry"; food: CustomFood; entry: DiaryEntry; land?: boolean }
  | { type: "saveCustomRecipe"; recipe: CustomRecipe }
  | { type: "removeCustomRecipe"; id: string }
  | { type: "clearMealEntries"; date: string; meal: MealSlot }
  | { type: "restoreBackup"; mode: "merge" | "replace"; backupState: PersistedState }
  | { type: "setCustomDraft"; draft: AppState["customDraft"] }
  | { type: "setPreferences"; preferences: Preferences }
  | { type: "toast"; toast: ToastState | null }
  | { type: "retrySave" }
  | { type: "loadDemo"; entries: DiaryEntry[] }
  | { type: "clearDemo" }
  | { type: "openNutrient"; nutrientId: NutrientId; fromMap?: boolean; privateSource?: boolean }
  | { type: "closeNutrient" }
  | { type: "openMealIdea"; occurrenceKey: string }
  | { type: "closeMealIdea" }
  | { type: "openQuickLog"; meal?: MealSlot }
  | { type: "openMikeChat"; prompt?: string }
  | { type: "consumeMikeChatPrompt" }
  | { type: "closeMikeChat" }
  | { type: "closeQuickLog" }
  | { type: "setQuickLogTab"; tab: QuickLogTab }
  /** Round 7 · unfinished ordinary food-log checkpoint. */
  | { type: "checkpointFoodLogDraft"; draft: FoodLogDraft }
  | { type: "clearFoodLogDraft"; id?: string; step?: FoodLogDraft["step"] }
  | { type: "resumeFoodLog"; draft: FoodLogDraft }
  /** Pure mirror of a durable draft write the caller already performed (the
   *  useFoodLogRecovery hook writes storage itself, once, then dispatches
   *  this). A failed write dispatches it with only `error` so the input and
   *  the on-disk draft stay exactly as they were. */
  | {
      type: "foodLogDraftsSync";
      drafts?: FoodLogDraft[];
      activeId?: string | null;
      error: string | null;
    }
  | { type: "setQuickLogDate"; date: string }
  | { type: "setQuickLogMeal"; meal: MealSlot }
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
  | { type: "syncAppliedDocs"; preferences: Preferences; customRecipes: CustomRecipe[]; savedPortions: SavedPortion[]; diskRev: string }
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
  return withFoodLogDrafts(base, state.foodLogDrafts);
}

/** Drafts for a save transaction, taken from DISK first so a checkpoint that
 *  was written after this component's render snapshot is never dropped by a
 *  stale reducer write. Unreadable disk falls back to the in-memory list. */
function draftsForSave(state: AppState, draftId?: string): FoodLogDraft[] {
  const disk = readRawState();
  const current = disk ? readFoodLogDrafts(disk) : state.foodLogDrafts;
  return draftId ? removeFoodLogDraft(current, draftId) : current;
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
        customFoods: payload.customFoods,
        customRecipes: payload.customRecipes ?? [],
        savedPortions: payload.savedPortions,
        preferences: payload.preferences,
        foodLogDrafts: readFoodLogDrafts(payload),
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

/** A draft write is the same guarded save, but it keeps its own error channel
 *  (`foodLogDraftError`): the unreadable-data banner and the completed days
 *  are not its business. */
function draftSave(next: AppState, state: AppState): AppState {
  const saved = settleSave(next, state);
  return {
    ...saved,
    completedDays: next.completedDays,
    dayRewardDate: next.dayRewardDate,
    storageError: state.storageError,
    foodLogDraftError: saved.storageError,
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
  const drafts = readFoodLogDrafts(payload);
  const diary = mergeById(state.diary, payload.diary, disk.diary);
  const customFoods = mergeById(state.customFoods, payload.customFoods, disk.customFoods);
  const customRecipes = mergeById(state.customRecipes, payload.customRecipes ?? [], disk.customRecipes ?? []);
  const savedPortions = mergeById(state.savedPortions, payload.savedPortions, disk.savedPortions);
  // An unfinished log being typed in this tab is never taken away from it.
  const foodLogDrafts = mergeById(state.foodLogDrafts, drafts, readFoodLogDrafts(disk), (id) => id === state.activeFoodLogDraftId);
  // A setting this action did not touch follows the other tab's newer value.
  const preferences = same(payload.preferences, state.preferences) ? disk.preferences : payload.preferences;
  const out: PersistedState = withFoodLogDrafts(
    {
      ...payload,
      diary: same(diary, payload.diary) ? payload.diary : sortedDiary(diary),
      customFoods,
      ...(customRecipes.length ? { customRecipes } : {}),
      savedPortions,
      preferences,
    },
    foodLogDrafts,
  );
  if (!customRecipes.length) delete out.customRecipes;
  const changed = !same(out.diary, payload.diary) || !same(customFoods, payload.customFoods) ||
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
    message: "Entries removed",
    undoEntries: all,
    ...withDays,
    removal: {
      title: `${count} entries removed`,
      detail: all.map((row) => row.name).join(" · "),
      actionLabel: `Undo · ${count} items`,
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

/** The first state of the provider: the stored diary on the page the URL
 *  names. A phone-width window, the native shell and first-run onboarding all
 *  start from the default page. */
function initialAppStateForUrl(): AppState {
  const base = initialAppState();
  if (documentRouteConsumed || !webRoutingAvailable() || shouldShowFirstRun(base.firstMeal, base.diary)) return base;
  const parsed = parseWebPath(window.location.pathname);
  return parsed.route.kind === "today" ? base : applyWebRoute(base, parsed.route);
}

/** Keep restore motion scoped to the diary and view that received the rows. */
export function reducer(state: AppState, action: Action): AppState {
  const next = withoutMealIdeaView(reduceCore(state, action));
  if (
    next.restoredEntryIds && next.restoredEntryIds === state.restoredEntryIds &&
    (next.diary !== state.diary || next.selectedDate !== state.selectedDate || next.view !== state.view)
  ) {
    return { ...next, restoredEntryIds: undefined };
  }
  return next;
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
      return {
        ...state,
        portion: action.target,
        search: { ...state.search, open: false },
        mikeChatOpen: false,
        // A fresh entry point starts its OWN unfinished log. Only the search
        // screen handing its checkpoint on to the portion editor keeps the id.
        activeFoodLogDraftId: action.continueDraft ? state.activeFoodLogDraftId : null,
      };
    }
    case "closePortion":
      return { ...state, portion: null };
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
        // A new Add-food flow is an independent log; an earlier deferred
        // draft stays in foodLogDrafts, discoverable from the Diary.
        activeFoodLogDraftId: null,
        foodLogDraftError: null,
      };
    case "closeSearch":
      return { ...state, search: { ...state.search, open: false, autoScan: undefined } };
    case "consumeSearchAutoScan":
      return state.search.autoScan ? { ...state, search: { ...state.search, autoScan: undefined } } : state;
    case "setSearchQuery":
      return { ...state, search: { ...state.search, query: action.query } };
    case "setSearchTab":
      return { ...state, search: { ...state.search, tab: action.tab } };
    case "checkpointFoodLogDraft": {
      // Upsert by stable id: continuing a session (search → portion, or an
      // edit after resume) updates that one draft instead of replacing the
      // list. A failed write keeps the input and says so.
      const drafts = upsertFoodLogDraft(state.foodLogDrafts, action.draft);
      const next = { ...state, foodLogDrafts: drafts, activeFoodLogDraftId: action.draft.id, foodLogDraftError: null };
      return draftSave(next, state);
    }
    case "clearFoodLogDraft": {
      // Clear exactly one log. An id identifies a session; `step` is kept for
      // the legacy single-slot callers. Either way an unrelated draft survives.
      const target = action.id
        ? state.foodLogDrafts.find((d) => d.id === action.id) ?? null
        : action.step
          ? state.foodLogDrafts.find((d) => d.step === action.step) ?? null
          : null;
      if (!target) return state;
      const drafts = removeFoodLogDraft(state.foodLogDrafts, target.id);
      const next = {
        ...state,
        foodLogDrafts: drafts,
        activeFoodLogDraftId: state.activeFoodLogDraftId === target.id ? null : state.activeFoodLogDraftId,
        foodLogDraftError: null,
      };
      return draftSave(next, state);
    }
    case "foodLogDraftsSync":
      // The durable write already happened in useFoodLogRecovery. Only the
      // fields supplied are mirrored, so a pure end-of-session update cannot
      // roll back drafts written in an earlier dispatch of the same batch.
      return {
        ...state,
        ...(action.drafts ? { foodLogDrafts: action.drafts } : {}),
        ...(action.activeId !== undefined ? { activeFoodLogDraftId: action.activeId } : {}),
        foodLogDraftError: action.error,
      };
    case "resumeFoodLog": {
      const d = action.draft;
      // Restore the ORIGINAL destination, not today's clock: a past day and a
      // Quick Log source both survive the relaunch and are used for the save.
      const quickLog = d.quickLog
        ? { ...state.quickLog, open: true, date: d.date, meal: d.meal, selection: NO_SELECTION, reviewingMeal: false }
        : state.quickLog;
      if (d.step === "portion" && d.food) {
        return {
          ...state,
          selectedDate: d.date,
          quickLog,
          portion: {
            foodId: d.food.foodId,
            meal: d.meal,
            restored: {
              amount: d.amount,
              mode: d.mode,
              servingLabel: d.servingLabel,
              servingGrams: d.servingGrams,
            },
          },
          search: { ...state.search, open: false },
          // Edits after resume keep updating THIS session's draft.
          activeFoodLogDraftId: d.id,
          foodLogDraftError: null,
        };
      }
      return {
        ...state,
        selectedDate: d.date,
        quickLog,
        search: { open: true, query: d.query, tab: d.tab, meal: d.meal },
        portion: null,
        activeFoodLogDraftId: d.id,
        foodLogDraftError: null,
      };
    }
    case "openCustom":
      return {
        ...state,
        search: { ...state.search, open: false },
        portion: null,
        customOpen: true,
        mikeChatOpen: false,
        customDraft: action.draft ?? state.customDraft ?? { name: "", servingGrams: "", values: {} },
      };
    case "closeCustom":
      return { ...state, customOpen: false };
    case "saveEntry": {
      const existing = state.diary.filter((e) => e.id !== action.entry.id);
      const diary = sortedDiary([...existing, action.entry]);
      // An edit of a row that is already logged is not a new save. The
      // confirmation still belongs to the save that CREATED the row; its copy
      // reads the live row, so an edited weight is never stale copy.
      const created = createdEntryIds(state, [action.entry]);
      stampCreated(created, []);
      // Clear ONLY the draft this add completes, in the SAME durable write
      // that records the row. Drafts are read fresh from disk so an unrelated
      // deferred log (or a checkpoint written after this render) survives.
      const drafts = draftsForSave(state, action.draftId);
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
        foodLogDrafts: drafts,
        activeFoodLogDraftId:
          action.draftId && state.activeFoodLogDraftId === action.draftId ? null : state.activeFoodLogDraftId,
        foodLogDraftError: null,
        lastLog: created.length > 0
          ? { ids: created, label: `Added to ${labelMeal(action.entry.meal)}` }
          : state.lastLog,
        // The save signal is raised by the same write that records the row.
        // A failed write never reaches this point: `withSave` returns the
        // error and `failedWrite` restores the previous state, so a rejected
        // save can never look like a reward.
        logReward: created.length > 0
          ? { id: logRewardId(created), kind: "regular", entryIds: created }
          : state.logReward,
        // A new save is a new event: the brief notice may play again even if
        // the previous one was dismissed or timed out.
        dismissedConfirmationId: created.length > 0 ? null : state.dismissedConfirmationId,
        // The persistent Undo row above the thumb button is the success
        // feedback. An edit of a logged row shows no toast either: the row and
        // the totals changing are the confirmation ("Changes saved." is gone).
        toast: null,
      });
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
      const ids = action.entries.map((e) => e.id);
      const diary = sortedDiary([...removeIds(state.diary, ids), ...action.entries]);
      const meal = action.entries[0].meal;
      const created = createdEntryIds(state, action.entries);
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
              logLanding: { id: `landing-${created[0]}`, entryIds: created, date: action.entries[0].date },
            }
          : {}),
        selectedDate: state.quickLog.open || (action.land && created.length > 0) ? action.entries[0].date : state.selectedDate,
        portion: null,
        search: { ...state.search, open: false, meal: undefined },
        customOpen: false,
        // A saved batch leaves nothing selected behind.
        quickLog: { ...state.quickLog, open: false, selection: NO_SELECTION },
        // A Quick Log batch is not an ordinary unfinished log: every draft,
        // including earlier deferred ones, is left exactly as it was.
        lastLog: created.length > 0
          ? { ids: created, label: `Added to ${labelMeal(meal)}` }
          : state.lastLog,
        logReward: created.length > 0
          ? { id: logRewardId(created), kind: "regular", entryIds: created }
          : state.logReward,
        dismissedConfirmationId: created.length > 0 ? null : state.dismissedConfirmationId,
        toast: action.successMessage ? {
          kind: "success",
          message: action.successMessage,
          undoIds: created,
        } : null,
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
          message: "Entry removed",
          removal: {
            title: "Entry removed",
            detail: `${removed.name} · ${Math.round(removed.grams * 10) / 10} g · ${labelMeal(removed.meal)}`,
            actionLabel: "Restore entry",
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
      // Undo of an ADD removes exactly the rows that add created. The old
      // implementation only cleared the toast when the entry already existed,
      // which made Undo a no-op for every freshly logged food.
      if (toast.undoIds && toast.undoIds.length > 0) {
        return withSave(state, {
          diary: removeIds(state.diary, toast.undoIds),
          toast: null,
          // The Today card names the row(s) of ONE save: only taking back one
          // of those clears it (removing some other row leaves it alone).
          lastLog: state.lastLog?.ids.some((id) => toast.undoIds!.includes(id)) ? null : state.lastLog,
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
    case "undoLastLog": {
      if (!state.lastLog) return state;
      if (action.eventId !== undefined) {
        const ids = state.lastLog.ids;
        if (state.logReward?.id !== action.eventId ||
            !state.diary.some((entry) => entry.date === state.selectedDate && ids.includes(entry.id))) return state;
      }
      const next = withSave(state, {
        diary: removeIds(state.diary, state.lastLog.ids),
        lastLog: null,
        toast: null,
        // The used event must not leave a stale inline card behind.
        dismissedConfirmationId: null,
        // Undo takes the rows back, so the reward for them is withdrawn.
        logReward: withoutReward(state, state.lastLog.ids),
        pendingLogMotion: null,
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "dismissSaveConfirmation":
      return state.logReward?.id === action.id && state.dismissedConfirmationId !== action.id
        ? { ...state, dismissedConfirmationId: action.id }
        : state;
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
        toast: { kind: "success", message: "Saved to My foods" },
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
        toast: { kind: "info", message: "Saved changes" },
      });
      return next.storageError ? failedWrite(state, next.storageError) : next;
    }
    case "saveQuickMacroEntry": {
      const customFoods = [...state.customFoods.filter((c) => c.id !== action.food.id), action.food];
      const diary = sortedDiary([...state.diary.filter((e) => e.id !== action.entry.id), action.entry]);
      const created = createdEntryIds(state, [action.entry]);
      stampCreated(created, newCustomFoodIds(state, [action.food]));
      const next = withSave(state, {
        customFoods,
        diary,
        ...(action.land
          ? {
              view: "diary" as const,
              selectedDate: action.entry.date,
              logLanding: { id: `landing-${action.entry.id}`, entryIds: [action.entry.id], date: action.entry.date },
            }
          : {}),
        search: { ...state.search, open: false },
        quickLog: { ...state.quickLog, open: false },
        lastLog: { ids: [action.entry.id], label: `Added to ${labelMeal(action.entry.meal)}` },
        logReward: created.length > 0 ? { id: logRewardId(created), kind: "regular", entryIds: created } : state.logReward,
        dismissedConfirmationId: created.length > 0 ? null : state.dismissedConfirmationId,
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
      const removed = state.diary.filter((e) => e.date === action.date && e.meal === action.meal);
      if (removed.length === 0) return state;
      const removedIds = removed.map((e) => e.id);
      const countLabel = `${removed.length} item${removed.length === 1 ? "" : "s"}`;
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
          message: `Cleared ${mealName}`,
          undoEntries: removed,
          removal: {
            title: `Cleared ${mealName}`,
            detail: countLabel,
            actionLabel: "Undo",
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
          completedDays: readCompletedDays(incoming.completedDays, diary),
          lastLog: null,
          logReward: null,
          pendingLogMotion: null,
          toast: { kind: "success", message: "Restored backup" },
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
        completedDays,
        pendingLogMotion: null,
        toast: { kind: "success", message: "Merged backup into your diary" },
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
      return withSave(state, { diary, demo: false, logReward: null, pendingLogMotion: null, toast: { kind: "info", message: "Sample diary cleared" } });
    }
    case "openNutrient": {
      const next = action.fromMap ? reduceCore(state, { type: "navigate", view: "nutrients" }) : state;
      return { ...next, nutrientDetail: action.nutrientId, privateNutrientDetail: action.privateSource };
    }
    case "closeNutrient":
      return { ...state, nutrientDetail: null };
    case "openMealIdea":
      return { ...state, view: "mealIdea", mealIdeaKey: action.occurrenceKey, portion: null };
    case "closeMealIdea":
      return { ...state, view: "dailyPlan", mealIdeaKey: null };
    case "openQuickLog": {
      // The destination is FROZEN at open time. It follows Mike (owner,
      // 2026-12-09: "the plus should follow Mike"): the clock picks the meal by
      // the same rule Mike logs by, so + at 9:37 pm opens Snacks, not
      // Breakfast. A hand pick wins while the clock still points at the meal
      // it was made in. A minute tick, a foreground refresh or a schedule
      // change never moves it while the sheet is open.
      const clockSlot = mealMoment(mikeNow()).slot;
      const keepPick = state.quickLog.mealExplicit && state.quickLog.pickedDuring === clockSlot;
      const meal = keepPick ? state.quickLog.meal : (action.meal ?? clockSlot);
      // The sheet opens OVER the current tab (no view change), so + from Trends
      // keeps Trends behind it. A saved log still returns to Today on commit.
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
      return { ...state, mikeChatOpen: true, mikeChatPrompt: action.prompt ?? null };
    case "consumeMikeChatPrompt":
      return state.mikeChatPrompt ? { ...state, mikeChatPrompt: null } : state;
    case "closeMikeChat":
      return { ...state, mikeChatOpen: false };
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
      return { ...state, quickLog: { ...state.quickLog, meal: action.meal, selection, mealExplicit: true, pickedDuring: mealMoment(mikeNow()).slot, reviewingMeal: false } };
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
        toast: { kind: "success", message: "Saved this portion" },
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
        toast: { kind: "info", message: "Removed from saved portions" },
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
      // Drafts only ever grow here: the other tab's unfinished logs appear and
      // an unfinished log being typed in this tab is never replaced.
      const drafts = mergeById(state.foodLogDrafts, state.foodLogDrafts, readFoodLogDrafts(disk), () => true)
        .map((d) => state.foodLogDrafts.find((own) => own.id === d.id && own.id === state.activeFoodLogDraftId) ?? d);
      const changed = !same(diary, state.diary) || !same(disk.customFoods, state.customFoods) ||
        !same(disk.customRecipes ?? [], state.customRecipes) || !same(disk.savedPortions, state.savedPortions);
      return {
        ...reloaded,
        diary,
        completedDays: readCompletedDays(disk.completedDays, diary),
        customFoods: disk.customFoods,
        customRecipes: disk.customRecipes ?? [],
        savedPortions: disk.savedPortions,
        preferences: disk.preferences,
        foodLogDrafts: drafts,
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

export function labelMeal(m: MealSlot): string {
  return { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" }[m];
}

interface Ctx {
  state: AppState;
  dispatch: React.Dispatch<Action>;
}

const AppStateContext = createContext<Ctx | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, reduce] = useReducer(reducer, undefined, initialAppStateForUrl);
  useEffect(() => {
    documentRouteConsumed = true;
  }, []);
  useWebRouteSync({
    slice: {
      view: state.view,
      selectedDate: state.selectedDate,
      searchOpen: state.search.open,
      customOpen: state.customOpen,
      quickLogOpen: state.quickLog.open,
      portion: state.portion ? { editing: Boolean(state.portion.entryId) } : null,
      nutrientDetail: state.privateNutrientDetail ? null : state.nutrientDetail,
      mealIdeaKey: state.mealIdeaKey,
      signinMode: state.signinMode,
    },
    // First-run onboarding owns the screen; the URL stays as it was until it ends.
    paused: shouldShowFirstRun(state.firstMeal, state.diary),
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
    if (action.type === "navigate" || action.type === "openQuickLog" ||
        action.type === "openCustom" || action.type === "openMealIdea") {
      // Keep the previous screen and its controls visible while a route loads.
      startTransition(() => reduce(action));
      return;
    }
    reduce(action);
  }, []);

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
      {visible ? "Changed in another tab" : ""}
    </div>
  );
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

/** Durable operations for ordinary unfinished logs.
 *
 *  Each call performs ONE `saveState` from a fresh disk read and only then
 *  mirrors the result in memory. That gives the exit dialogs a synchronous
 *  outcome — close on success, keep the input on failure — instead of
 *  checking last render's `foodLogDraftError` straight after a dispatch.
 *  A failed write changes neither disk nor the in-memory draft list. */
export function useFoodLogRecovery() {
  const { state, dispatch } = useAppState();

  const diskPayload = useCallback((): PersistedState => {
    const disk = readRawState();
    if (!disk) return toPersisted(state);
    // Onboarding is hook-owned: keep the disk value so a reducer-side draft
    // write cannot erase a first-meal save marker. Undefined (not null) keeps
    // the pre-onboarding payload shape.
    const firstMeal = sanitizeFirstMeal(disk.firstMeal);
    return firstMeal ? { ...disk, firstMeal } : { ...disk, firstMeal: undefined };
  }, [state]);

  const persist = useCallback((drafts: FoodLogDraft[], activeId: string | null): FoodLogWriteOutcome => {
    const error = saveState(withFoodLogDrafts(diskPayload(), drafts));
    if (error) {
      dispatch({ type: "foodLogDraftsSync", error });
      return { ok: false, error };
    }
    dispatch({ type: "foodLogDraftsSync", drafts, activeId, error: null });
    return { ok: true, error: null };
  }, [diskPayload, dispatch]);

  const checkpoint = useCallback((draft: FoodLogDraft): FoodLogWriteOutcome => {
    const current = readFoodLogDrafts(readRawState());
    return persist(upsertFoodLogDraft(current, draft), draft.id);
  }, [persist]);

  const discard = useCallback((id: string | null): FoodLogWriteOutcome => {
    const current = readFoodLogDrafts(readRawState());
    const drafts = removeFoodLogDraft(current, id);
    if (drafts.length === current.length) {
      // Nothing durable to remove; clear a dangling active pointer in memory
      // without a redundant write.
      if (id && state.activeFoodLogDraftId === id) {
        dispatch({ type: "foodLogDraftsSync", activeId: null, error: null });
      }
      return { ok: true, error: null };
    }
    return persist(drafts, state.activeFoodLogDraftId === id ? null : state.activeFoodLogDraftId);
  }, [persist, state.activeFoodLogDraftId, dispatch]);

  /** Finish editing without discarding: the draft stays resumable, but the
   *  next Add-food entry point starts an independent session. */
  const endSession = useCallback(() => {
    dispatch({ type: "foodLogDraftsSync", activeId: null, error: null });
  }, [dispatch]);

  return { checkpoint, discard, endSession };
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
    if (!disk) return { ok: false, error: "That entry couldn't be restored. Try again." };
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
      const message = complete ? "Couldn’t mark this day complete. Try again." : "Couldn’t reopen this day. Try again.";
      dispatch({ type: "dayCompletionFailed", date, message });
      return;
    }
    dispatch({ type: "dayCompletionSync", date, completedDays, celebrate: complete });
  };
}

export { STORAGE_KEY };
