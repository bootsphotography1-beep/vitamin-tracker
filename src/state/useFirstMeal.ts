import { useCallback, useMemo } from "react";
import { useAppState, toPersisted, type ToastState } from "./AppStateContext";
import { flushDurableWrites, readRawState, saveState, scheduleDurableWrite, type DiaryEntry, type PersistedState } from "../lib/storage";
import { todayKey } from "../lib/dates";
import {
  addDraftRow,
  beginWalkthrough,
  buildFirstMealCommit,
  buildFirstMealRestore,
  buildFirstMealUndo,
  computeFirstMealResult,
  deferOnboarding,
  discardDraft,
  findDuplicateRows,
  isStaleDraft,
  markSkippedAccount,
  removeDraftRow,
  replayOnboarding,
  resolveStaleDate,
  resumeOnboarding,
  resumeView,
  sanitizeFirstMeal,
  setDraftMeal,
  setDraftStep,
  shouldShowFirstRun,
  startDraft,
  startMealChoice,
  updateDraftRow,
  type DraftRowSnapshot,
  type DuplicateWarning,
  type FirstMealResult,
  type FirstMealState,
  type OnboardStep,
  type ResumeView,
  type ServingBasis,
  type StaleChoice,
} from "../lib/firstMeal";
import type { MealSlot } from "../lib/nutrition";

/* Headless React surface for the first-run meal (Mike M1). No UI lives
 * here; the onboarding screens the primary designs will call this hook.
 *
 * Writer discipline: every action performs ONE durable `saveState` write
 * (the engine is pure and computes the complete next payload), and only
 * after the write succeeds does it dispatch the pure `firstMealSync`
 * mirror so the reducer's in-memory copy matches the disk. A failed write
 * changes nothing, so the draft — the user's confirmed input — survives
 * and "Try again" re-runs the same action.
 *
 * StrictMode safety: commit and undo are idempotent by construction (the
 * receipt gate blocks a second write; entry ids are deterministic and the
 * mirror merges by exact id), so a double-invoked effect cannot duplicate
 * entries. */

export interface CommitOutcome {
  ok: boolean;
  /** The commit was already recorded, so this call wrote nothing. */
  replayed: boolean;
  error: string | null;
}

export interface UndoOutcome {
  ok: boolean;
  error: string | null;
}

export interface WriteOutcome {
  ok: boolean;
  error: string | null;
}

export interface FirstMealApi {
  firstMeal: FirstMealState | null;
  /** Whether the first-run walkthrough should appear at all. */
  shouldShow: boolean;
  /** True when the draft's frozen date is a previous local day: ask
   *  "Keep original date" or "Move to today" — never shift silently. */
  stale: boolean;
  draft: FirstMealState["draft"];
  step: OnboardStep | null;
  /** The screen to restore from disk on a fresh launch. */
  view: ResumeView;
  /** Exact repeats in the draft — against saved diary rows and against
   *  exact twins inside the draft. Advisory: Review shows them before save
   *  but they never block a legitimate repeat. */
  duplicates: DuplicateWarning[];

  /* walkthrough lifecycle */
  begin(): WriteOutcome;
  chooseMealScreen(): WriteOutcome;
  /** Selecting a meal slot starts the draft (date frozen to today). */
  chooseMeal(meal: MealSlot): WriteOutcome;
  setStep(step: "add-food" | "review"): WriteOutcome;
  /** "Do this later" — diary; a remaining draft stays resumable. */
  defer(): WriteOutcome;
  /** Mark optional onboarding sign-up as skipped. */
  skipAccount(): WriteOutcome;
  /** The dismissible "Finish logging your meal" re-entry. */
  resumeDraft(): WriteOutcome;
  /** EXPLICIT draft discard. */
  discard(): WriteOutcome;
  /** Settings → reopen the walkthrough (non-destructive: the draft and a
   *  previous batch's save marker are kept). */
  replay(): WriteOutcome;
  resolveStale(choice: StaleChoice): WriteOutcome;

  /* draft editing */
  addRow(row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }): WriteOutcome;
  updateRow(rowId: string, patch: { amount?: number; basis?: ServingBasis; food?: DraftRowSnapshot }): WriteOutcome;
  removeRow(rowId: string): WriteOutcome;
  /** Change the destination meal for the whole batch. */
  setMeal(meal: MealSlot): WriteOutcome;

  /* transactions (one durable write each; idempotent) */
  commit(): CommitOutcome;
  /** Same action as commit — a failed write kept the input, so retrying
   *  re-runs it without losing anything. */
  retry(): CommitOutcome;
  undo(): UndoOutcome;
  /** Restore a scoped removal: put back the receipt and the exact rows that
   *  deletion removed, in one durable write. Not a new save — no celebration.
   *  With `recoverToast` the rows reappear at once and the durable write
   *  follows the next paint; a failure rolls them back and re-shows that
   *  toast with the error, so Restore stays retryable. */
  restore(rows: DiaryEntry[], draftId?: string, recoverToast?: ToastState): UndoOutcome;

  /* derived, read-only */
  /** The result for THIS batch only (its committed entry ids), with
   *  partial/unknown nutrient coverage from the values captured at
   *  commit. Null when nothing was saved yet. */
  result(): FirstMealResult | null;
}

function newDraftId(): string {
  return `fmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function newRowId(): string {
  return `fmr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function useFirstMeal(): FirstMealApi {
  const { state, dispatch } = useAppState();

  /** The payload to build a write from: a FRESH disk read, so this hook's
   *  write can never drop a change another writer put on disk after this
   *  component's render snapshot was taken (a reducer save dispatched in
   *  the same React batch, but not yet processed, is exactly that case).
   *  Unreadable disk falls back to the in-memory snapshot — the same
   *  behavior a plain reducer save has today. */
  const diskPayload = useCallback((): PersistedState => {
    // A deferred restore the user already sees must be on disk before this
    // writer builds its payload from disk.
    flushDurableWrites();
    const disk = readRawState();
    return disk ? { ...disk, firstMeal: sanitizeFirstMeal(disk.firstMeal) } : toPersisted(state);
  }, [state]);

  /** One durable write + pure mirror. The engine computed `next` in full;
   *  a failure leaves both disk and memory untouched. */
  const write = useCallback(
    (next: Parameters<typeof saveState>[0], mirror: { firstMeal: FirstMealState | null; addEntries?: DiaryEntry[]; removeEntryIds?: string[]; silent?: boolean }): WriteOutcome => {
      const error = saveState(next);
      if (error) return { ok: false, error };
      dispatch({ type: "firstMealSync", ...mirror });
      return { ok: true, error: null };
    },
    [dispatch],
  );

  /** Apply a pure firstMeal transition and persist it (draft updates ride
   *  the same single bloom:v1 write as everything else). */
  const apply = useCallback(
    (fn: (fm: FirstMealState | null) => FirstMealState | null): WriteOutcome => {
      const current = diskPayload();
      const firstMeal = current.firstMeal ?? null;
      const nextFirstMeal = fn(firstMeal);
      if (nextFirstMeal === firstMeal) return { ok: true, error: null };
      return write({ ...current, firstMeal: nextFirstMeal }, { firstMeal: nextFirstMeal });
    },
    [diskPayload, write],
  );

  const commit = useCallback((): CommitOutcome => {
    const plan = buildFirstMealCommit(diskPayload(), { today: todayKey(), now: Date.now() });
    if (!plan.ok) return { ok: false, replayed: false, error: plan.error };
    if (plan.plan.kind === "replay") return { ok: true, replayed: true, error: null };
    const out = write(plan.plan.next, { firstMeal: plan.plan.next.firstMeal ?? null, addEntries: plan.plan.entries });
    return out.ok ? { ok: true, replayed: false, error: null } : { ok: false, replayed: false, error: out.error };
  }, [write, diskPayload]);

  const undo = useCallback((): UndoOutcome => {
    const plan = buildFirstMealUndo(diskPayload(), Date.now());
    if (!plan.ok) return { ok: false, error: plan.error };
    if (plan.plan.kind === "noop") return { ok: true, error: null };
    const out = write(plan.plan.next, { firstMeal: plan.plan.next.firstMeal ?? null, removeEntryIds: plan.plan.removedEntryIds });
    return out.ok ? { ok: true, error: null } : { ok: false, error: out.error };
  }, [write, diskPayload]);

  const restore = useCallback((rows: DiaryEntry[], draftId?: string, recoverToast?: ToastState): UndoOutcome => {
    const run = (): UndoOutcome => {
      const plan = buildFirstMealRestore(diskPayload(), rows, draftId);
      if (!plan.ok) return { ok: false, error: plan.error };
      if (plan.plan.kind === "noop") return { ok: true, error: null };
      const restorePlan = plan.plan;
      const restoredIds = new Set(restorePlan.restoredEntryIds);
      const restored = restorePlan.next.diary.filter((entry) => restoredIds.has(entry.id));
      return write(
        restorePlan.next,
        { firstMeal: restorePlan.next.firstMeal ?? null, addEntries: restored, silent: true },
      );
    };
    if (!recoverToast) return run();
    // Optimistic: show the exact removed rows now (no new-log event, marked in
    // restoredEntryIds), then do the full read-plan-write after the paint.
    // The plan is a pure function of disk + these same rows, so it either
    // restores exactly them or reports why it cannot — and then we roll back.
    const known = new Set(state.diary.map((entry) => entry.id));
    const optimistic = rows.filter((row) => !known.has(row.id)).map((row) => ({ ...row }));
    if (optimistic.length === 0) return run();
    dispatch({ type: "restoredEntries", entries: optimistic });
    scheduleDurableWrite(() => {
      const outcome = run();
      if (outcome.ok) return;
      dispatch({
        type: "restoreRollback",
        entryIds: optimistic.map((row) => row.id),
        toast: { ...recoverToast, restoreError: outcome.error ?? "That meal couldn't be restored." },
      });
    });
    return { ok: true, error: null };
  }, [write, diskPayload, dispatch, state.diary]);

  const api = useMemo<FirstMealApi>(() => ({
    firstMeal: state.firstMeal,
    shouldShow: shouldShowFirstRun(state.firstMeal, state.diary),
    stale: isStaleDraft(state.firstMeal?.draft ?? null, todayKey()),
    draft: state.firstMeal?.draft ?? null,
    step: state.firstMeal?.onboarding.step ?? null,
    view: resumeView(state.firstMeal, todayKey()),
    duplicates: findDuplicateRows(state.firstMeal?.draft ?? null, state.diary),

    begin: () => apply((fm) => beginWalkthrough(fm, Date.now())),
    chooseMealScreen: () => apply((fm) => startMealChoice(fm ?? beginWalkthrough(null, Date.now()))),
    chooseMeal: (meal) =>
      apply((fm) => {
        if (!fm) return null;
        // Choosing another slot preserves the draft’s date and any rows.
        if (fm.draft) {
          return setDraftMeal({ ...fm, onboarding: { ...fm.onboarding, step: "add-food", deferred: false } }, meal, Date.now());
        }
        return startDraft(fm, { meal, today: todayKey(), draftId: newDraftId(), now: Date.now() });
      }),
    setStep: (step) => apply((fm) => (fm ? setDraftStep(fm, step) : null)),
    defer: () => apply((fm) => {
      const now = Date.now();
      return deferOnboarding(fm ?? beginWalkthrough(null, now), now);
    }),
    skipAccount: () => apply((fm) => markSkippedAccount(fm ?? beginWalkthrough(null, Date.now()))),
    resumeDraft: () => apply((fm) => (fm ? resumeOnboarding(fm) : null)),
    discard: () => apply((fm) => (fm ? discardDraft(fm) : null)),
    // Reopen an ACTIVE draft directly; only a draftless tour starts fresh.
    replay: () => apply((fm) => replayOnboarding(fm, Date.now())),
    resolveStale: (choice) => apply((fm) => (fm ? resolveStaleDate(fm, choice, todayKey(), Date.now()) : null)),

    addRow: (row) =>
      apply((fm) =>
        fm
          ? addDraftRow(fm, { rowId: newRowId(), amount: row.amount, basis: row.basis, food: row.food, now: Date.now() })
          : null,
      ),
    updateRow: (rowId, patch) =>
      apply((fm) => (fm ? updateDraftRow(fm, rowId, patch, Date.now()) : null)),
    removeRow: (rowId) => apply((fm) => (fm ? removeDraftRow(fm, rowId, Date.now()) : null)),
    setMeal: (meal) => apply((fm) => (fm ? setDraftMeal(fm, meal, Date.now()) : null)),

    commit,
    retry: commit,
    undo,
    restore,

    result: () => {
      const receipt = state.firstMeal?.receipt ?? null;
      if (!receipt) return null;
      return computeFirstMealResult(state.diary, receipt);
    },
  }), [state, apply, commit, undo, restore]);

  return api;
}
