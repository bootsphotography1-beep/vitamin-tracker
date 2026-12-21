import type { NutrientId, Unit } from "../data/nutrients";
import { NUTRIENTS } from "../data/nutrients";
import type { NutrientRecord } from "../data/foodTypes";
import { hashString } from "./hash";
import { isValidKey } from "./dates";
import { round, type MealSlot } from "./nutrition";
import type { DiaryEntry, PersistedState } from "./storage";
import { GRAMS_UNIT, loggedAmountOf, type LoggedAmount } from "./loggedAmount";
import { findUniversalUnit } from "./portionUnits";
import { t } from "../i18n";

/* First-run onboarding · "log a meal you ate today" (Mike M1).
 *
 * HEADLESS ENGINE. Everything here is a pure function over plain state:
 * no React, no storage writes, no clock. The caller (the `useFirstMeal`
 * hook) computes the next state here, performs ONE durable `saveState`
 * write, and only then mirrors the result into the app reducer. Keeping
 * the transactions out of the reducer's `withSave` is deliberate:
 *   - a commit must write diary entries, the completed-save marker and
 *     onboarding progress in the SAME storage write (single setItem),
 *   - a failed write must leave the draft untouched, and
 *   - reducers must stay pure (React StrictMode replays them).
 *
 * Idempotency model: the receipt (save marker) is keyed by draftId. A
 * re-attempt after a successful write replays the same result instead of
 * creating entries, and entry ids are deterministic per (draftId, rowId),
 * so even a rebuild from stale in-memory state produces identical ids and
 * the diary merge dedupes them. */

/* ------------------------------------------------------------------ */
/* types                                                               */
/* ------------------------------------------------------------------ */

export type OnboardStep = "welcome" | "choose-meal" | "add-food" | "review" | "result";

const STEPS: OnboardStep[] = ["welcome", "choose-meal", "add-food", "review", "result"];
const MEAL_IDS: MealSlot[] = ["breakfast", "lunch", "dinner", "snacks"];

export function isOnboardStep(v: unknown): v is OnboardStep {
  return typeof v === "string" && (STEPS as string[]).includes(v);
}

export function isMealSlot(v: unknown): v is MealSlot {
  return typeof v === "string" && (MEAL_IDS as string[]).includes(v);
}

/** How the amount is expressed. `grams`: amount IS the gram weight.
 *  `serving`: amount is a serving COUNT and basis.grams is the declared
 *  gram weight of one serving (label value). */
export type ServingBasis =
  | { kind: "grams" }
  | { kind: "serving"; label: string; grams: number };

export function isServingBasis(v: unknown): v is ServingBasis {
  if (!v || typeof v !== "object") return false;
  const b = v as { kind?: unknown; label?: unknown; grams?: unknown };
  if (b.kind === "grams") return true;
  return b.kind === "serving" && typeof b.label === "string" && typeof b.grams === "number" && Number.isFinite(b.grams) && b.grams > 0;
}

/** Gram weight of a row, whatever basis the user chose. */
export function rowGrams(amount: number, basis: ServingBasis): number {
  return basis.kind === "grams" ? amount : amount * basis.grams;
}

/** The amount and unit a draft row is logged in: grams stay "g"; a serving keeps the food's own label, or the
 *  short label of a universal unit ("oz", "cup") when the serving IS one. Never converted to grams for display. */
export function loggedAmountForRow(amount: number, basis: ServingBasis): LoggedAmount {
  if (basis.kind === "grams") return { amount, unit: GRAMS_UNIT };
  const label = basis.label.trim();
  const universal = findUniversalUnit(label);
  return { amount, unit: universal ? universal.shortLabel : label };
}

/** The draft basis that reads back as a stored amount and unit (for a row whose entry carries its own unit). */
export function basisForLogged(logged: LoggedAmount, grams: number): ServingBasis {
  if (logged.unit === GRAMS_UNIT || !(logged.amount > 0) || !(grams > 0)) return { kind: "grams" };
  return { kind: "serving", label: logged.unit, grams: grams / logged.amount };
}

/** Display + nutrient snapshot captured when the row is added, so the row
 *  renders after relaunch and after a catalog refresh even if the food
 *  disappears from the catalog. */
export interface DraftRowSnapshot {
  foodId: string;
  name: string;
  qualifier?: string;
  /** Nutrients per 100 g at add time. Missing = unknown, never 0. */
  per100g: NutrientRecord;
}

export interface DraftRow {
  /** Stable client id, unique per row. The same food twice is DELIBERATE:
   *  two rows, two ids, two diary entries. */
  rowId: string;
  /** Explicit positive finite amount, on the row's basis. */
  amount: number;
  basis: ServingBasis;
  food: DraftRowSnapshot;
  addedAt: number;
}

export interface FirstMealDraft {
  /** Stable draft id: survives relaunch, never reused by a later draft. */
  draftId: string;
  /** The local date (YYYY-MM-DD) FROZEN when the draft began. Never
   *  silently shifted to a new day; a stale date needs an explicit
   *  "keep original" / "move to today" choice before saving. */
  date: string;
  /** The explicitly chosen meal slot; changing it in review re-destines
   *  the whole batch. */
  meal: MealSlot;
  rows: DraftRow[];
  /** The today-key the user explicitly acknowledged when KEEPING a stale
   *  original date. A new day after that re-asks. */
  staleKeptFor: string | null;
  updatedAt: number;
}

export interface FirstMealOnboarding {
  /** Durable onboard step: Back, backgrounding, camera handoff and
   *  close/relaunch return to the same place. */
  step: OnboardStep;
  /** "Do this later" — opens the diary; a remaining draft stays resumable. */
  deferred: boolean;
  /** True once the first meal was saved (activation). */
  finished: boolean;
  startedAt: number;
  /** User explicitly skipped optional sign-up during onboarding. */
  skippedAccount?: boolean;
  /** Walkthrough opened from the app, including from the diary's resume card. */
  fromApp?: true;
}

export interface FirstMealReceiptRow {
  rowId: string;
  /** The exact diary entry this row became. Undo removes by this id. */
  entryId: string;
  foodId: string;
  name: string;
  qualifier?: string;
  amount: number;
  basis: ServingBasis;
  grams: number;
  /** Per-100 g nutrients captured at commit: the result survives catalog
   *  changes and relaunch without re-resolving the food. */
  per100g: NutrientRecord;
}

/** The completed-save marker. Its presence makes a re-attempt or a
 *  relaunch replay the same result instead of logging duplicates, and it
 *  records the reversal so resuming can never restore an undone meal. */
export interface FirstMealReceipt {
  draftId: string;
  date: string;
  meal: MealSlot;
  /** Exact entry ids created by this batch. Undo removes exactly these. */
  entryIds: string[];
  rows: FirstMealReceiptRow[];
  savedAt: number;
  /** The explicit choice recorded when the draft date was stale. */
  staleChoice: "keep-original" | null;
  undone: boolean;
  undoneAt: number | null;
}

/** True when a receipt can still be undone: it was never undone, it belongs
 *  to the selected day, and at least one of its rows is still in the diary. */
export function canUndoReceipt(
  receipt: FirstMealReceipt | null,
  selectedDate: string,
  diaryIds: string[],
): boolean {
  if (!receipt || receipt.undone) return false;
  if (receipt.date !== selectedDate) return false;
  if (receipt.entryIds.length === 0) return false;
  return receipt.entryIds.some((id) => diaryIds.includes(id));
}

export interface FirstMealState {
  onboarding: FirstMealOnboarding;
  draft: FirstMealDraft | null;
  receipt: FirstMealReceipt | null;
}

/* ------------------------------------------------------------------ */
/* construction                                                        */
/* ------------------------------------------------------------------ */

export function freshOnboarding(startedAt: number, step: OnboardStep = "welcome"): FirstMealOnboarding {
  return { step, deferred: false, finished: false, startedAt };
}

/** The walkthrough begins (welcome screen). A replay from Settings uses
 *  the same transition. It is NON-destructive by contract: an in-progress
 *  draft is kept (discarding a draft is always explicit) and a previous
 *  batch's save marker is kept (a later intentional save supersedes it
 *  only by completing a NEW draft). The onboarding flags reset, so the
 *  tour itself starts clean. */
export function beginWalkthrough(current: FirstMealState | null, now: number): FirstMealState {
  return {
    onboarding: freshOnboarding(now),
    draft: current?.draft ?? null,
    receipt: current?.receipt ?? null,
  };
}

/** "Log a meal" on the welcome screen: move to meal choice. */
export function startMealChoice(fm: FirstMealState): FirstMealState {
  return { ...fm, onboarding: { ...fm.onboarding, step: "choose-meal", deferred: false } };
}

/** Selecting a meal slot starts the draft with today's local date frozen
 *  in. "I haven't eaten yet" is a deferral, not a draft. */
export function startDraft(
  fm: FirstMealState,
  opts: { meal: MealSlot; today: string; draftId: string; now: number },
): FirstMealState {
  return {
    ...fm,
    onboarding: { ...fm.onboarding, step: "add-food", deferred: false },
    draft: {
      draftId: opts.draftId,
      date: opts.today,
      meal: opts.meal,
      rows: [],
      staleKeptFor: null,
      updatedAt: opts.now,
    },
  };
}

/* ------------------------------------------------------------------ */
/* draft editing (pure)                                                */
/* ------------------------------------------------------------------ */

function withDraft(fm: FirstMealState, draft: FirstMealDraft, now: number): FirstMealState {
  return { ...fm, draft: { ...draft, updatedAt: now } };
}

/** Add a confirmed portion to the draft. No dedupe: the same food added
 *  twice is two rows with two ids. */
export function addDraftRow(
  fm: FirstMealState,
  row: { rowId: string; amount: number; basis: ServingBasis; food: DraftRowSnapshot; now: number },
): FirstMealState {
  if (!fm.draft) return fm;
  const draft = fm.draft;
  return withDraft(
    { ...fm, onboarding: { ...fm.onboarding, step: "add-food" } },
    {
      ...draft,
      rows: [...draft.rows, { rowId: row.rowId, amount: row.amount, basis: row.basis, food: row.food, addedAt: row.now }],
    },
    row.now,
  );
}

/** Edit a row's quantity/basis, keeping its identity. Confirmed input is
 *  retained on validation failure because validation is a read-only check
 *  that happens before commit. */
export function updateDraftRow(
  fm: FirstMealState,
  rowId: string,
  patch: { amount?: number; basis?: ServingBasis; food?: DraftRowSnapshot },
  now: number,
): FirstMealState {
  if (!fm.draft) return fm;
  const draft = fm.draft;
  const rows = draft.rows.map((r) =>
    r.rowId === rowId ? { ...r, ...(patch.amount !== undefined ? { amount: patch.amount } : {}), ...(patch.basis !== undefined ? { basis: patch.basis } : {}), ...(patch.food !== undefined ? { food: patch.food } : {}) } : r,
  );
  return withDraft(fm, { ...draft, rows }, now);
}

export function removeDraftRow(fm: FirstMealState, rowId: string, now: number): FirstMealState {
  if (!fm.draft) return fm;
  return withDraft(fm, { ...fm.draft, rows: fm.draft.rows.filter((r) => r.rowId !== rowId) }, now);
}

/** Change the destination meal for the ENTIRE batch (review allows it). */
export function setDraftMeal(fm: FirstMealState, meal: MealSlot, now: number): FirstMealState {
  if (!fm.draft) return fm;
  return withDraft(fm, { ...fm.draft, meal }, now);
}

/** Move between add-food and review. */
export function setDraftStep(fm: FirstMealState, step: "add-food" | "review"): FirstMealState {
  return { ...fm, onboarding: { ...fm.onboarding, step } };
}

/* ------------------------------------------------------------------ */
/* deferral / discard / resume / replay                                */
/* ------------------------------------------------------------------ */

/** "Do this later" / "I haven't eaten yet": open the diary without asking
 *  for anything. An existing draft is KEPT so the diary can offer a
 *  dismissible "Finish logging your meal" re-entry. */
export function deferOnboarding(fm: FirstMealState, now: number): FirstMealState {
  return { ...fm, onboarding: { ...fm.onboarding, deferred: true }, draft: fm.draft ? { ...fm.draft, updatedAt: now } : null };
}

/** Remember that the user skipped optional sign-up during onboarding. */
export function markSkippedAccount(fm: FirstMealState): FirstMealState {
  return { ...fm, onboarding: { ...fm.onboarding, skippedAccount: true } };
}

/** Resume a deferred walkthrough (the dismissible entry point). Returns
 *  to the draft's natural step when a draft exists. */
export function resumeOnboarding(fm: FirstMealState): FirstMealState {
  if (!fm.onboarding.deferred) return fm;
  const step: OnboardStep = fm.draft ? (fm.draft.rows.length > 0 ? "review" : "add-food") : fm.onboarding.step === "result" ? "result" : "welcome";
  return { ...fm, onboarding: { ...fm.onboarding, deferred: false, step, fromApp: true } };
}

/** Discard only the draft and return to the app. Any previous receipt and
 *  completed onboarding flag stay intact. */
export function discardDraft(fm: FirstMealState): FirstMealState {
  if (!fm.draft) return fm;
  return {
    ...fm,
    draft: null,
    onboarding: { ...fm.onboarding, deferred: true },
  };
}

/** Reopening the walkthrough from You (Settings). This is the durable
 *  counterpart of the resume card: when an ACTIVE draft exists it reopens
 *  that draft directly at its natural step — it never resets a live draft
 *  to the welcome screen. Only a walkthrough with no draft starts clean.
 *
 *  Setting `deferred: false` is what makes the launch decision change from
 *  "diary" back to the walkthrough (and makes a repeated/same-screen replay
 *  reopen the same draft instead of leaving the flow dismissed). The draft,
 *  its date, rows and any previous save marker are all preserved. */
export function replayOnboarding(fm: FirstMealState | null, now: number): FirstMealState {
  const next = fm?.draft ? fm : beginWalkthrough(fm, now);
  const step = next.draft ? (next.draft.rows.length > 0 ? "review" : "add-food") : "welcome";
  return { ...next, onboarding: { ...next.onboarding, deferred: false, step, fromApp: true } };
}

/* ------------------------------------------------------------------ */
/* stale date                                                          */
/* ------------------------------------------------------------------ */

/** True when midnight or a time-zone change left the draft on a previous
 *  local day. A stale draft NEVER silently shifts; saving requires an
 *  explicit choice. */
export function isStaleDraft(draft: FirstMealDraft | null, today: string): boolean {
  if (!draft) return false;
  return draft.date < today && draft.staleKeptFor !== today;
}

export type StaleChoice = "keep-original" | "move-to-today";

/** Record the user's explicit stale-date choice. "move-to-today" re-freezes
 *  the draft on today; "keep-original" keeps the original day (re-asked if
 *  another day passes before saving). */
export function resolveStaleDate(fm: FirstMealState, choice: StaleChoice, today: string, now: number): FirstMealState {
  if (!fm.draft) return fm;
  const draft = fm.draft;
  if (choice === "move-to-today") {
    return withDraft(fm, { ...draft, date: today, staleKeptFor: null }, now);
  }
  return withDraft(fm, { ...draft, staleKeptFor: today }, now);
}

/* ------------------------------------------------------------------ */
/* returning guest bypass                                              */
/* ------------------------------------------------------------------ */

/** Should the first-run walkthrough appear at all? A returning guest with
 *  an existing diary goes directly to their data, as does anyone who
 *  finished, deferred, or already saved the first meal. */
export function shouldShowFirstRun(fm: FirstMealState | null, diary: DiaryEntry[]): boolean {
  if (diary.length > 0) return false;
  if (!fm) return true;
  if (fm.receipt) return false;
  if (fm.onboarding.finished) return false;
  if (fm.onboarding.deferred) return false;
  return true;
}

export type ResumeView =
  | { kind: "first-run" }
  | { kind: "walkthrough"; step: OnboardStep }
  | { kind: "draft-resume"; step: "add-food" | "review"; stale: boolean }
  | { kind: "diary" };

/** Restore unfinished steps or open Diary. The save receipt keeps the
 * committed batch available for Undo without reopening its confirmation. */
export function resumeView(fm: FirstMealState | null, today: string): ResumeView {
  if (!fm) return { kind: "first-run" };
  const { onboarding, draft } = fm;
  if (onboarding.deferred || onboarding.step === "result") return { kind: "diary" };
  if (draft) {
    return { kind: "draft-resume", step: onboarding.step === "review" ? "review" : "add-food", stale: isStaleDraft(draft, today) };
  }
  return { kind: "walkthrough", step: onboarding.step };
}

/* ------------------------------------------------------------------ */
/* validation                                                          */
/* ------------------------------------------------------------------ */

export interface RowIssue {
  rowId: string;
  message: string;
}

/** Read-only check used before commit (and by the UI for live feedback).
 *  Validating never mutates: confirmed input is retained on failure. */
export function validateDraftRows(draft: FirstMealDraft | null): RowIssue[] {
  if (!draft) return [];
  const issues: RowIssue[] = [];
  for (const row of draft.rows) {
    if (!Number.isFinite(row.amount) || row.amount <= 0) {
      issues.push({ rowId: row.rowId, message: t("Enter an amount greater than 0.") });
      continue;
    }
    if (row.basis.kind === "serving" && (!Number.isFinite(row.basis.grams) || row.basis.grams <= 0)) {
      issues.push({ rowId: row.rowId, message: t("This serving doesn't have a usable weight. Enter grams instead.") });
    }
    if (!row.food.foodId || typeof row.food.name !== "string") {
      issues.push({ rowId: row.rowId, message: t("This food is missing details. Remove it and add it again.") });
    }
  }
  return issues;
}

/* ------------------------------------------------------------------ */
/* duplicate detection (read-only, precise)                            */
/* ------------------------------------------------------------------ */

/** An exact repeat: the SAME food at the SAME gram weight, in the SAME meal
 *  on the SAME date. Portion size is part of the identity, so two deliberate
 *  portions of one food (100 g and 150 g) are never mistaken for a repeat. */
export interface DuplicateWarning {
  /** The draft row that looks like a repeat. */
  rowId: string;
  name: string;
  grams: number;
  /** `diary`: already logged. `draft`: an exact twin elsewhere in this meal. */
  source: "diary" | "draft";
  /** The saved entry this row matches, when `source === "diary"`. */
  entryId?: string;
  /** The other draft row this row matches, when `source === "draft"`. */
  otherRowId?: string;
}

/** Normalise a gram weight for exact comparison. Nutrient scaling rounds to
 *  2dp; matching at the same precision keeps a float artefact (0.1 + 0.2)
 *  from hiding — or inventing — an exact repeat. */
function gramKey(grams: number): string {
  return String(Math.round(grams * 100) / 100);
}

function duplicateKey(foodId: string, grams: number, meal: string, date: string): string {
  return `${foodId}|${gramKey(grams)}|${meal}|${date}`;
}

/** Find exact repeats of the draft's rows — against what is ALREADY in the
 *  diary, and against exact twins inside the draft itself.
 *
 *  This is advisory only: it never blocks a save and never mutates state.
 *  A repeated food is often intentional (a second helping, a ingredient in
 *  two portions), so the caller offers an explicit "Save anyway" alongside
 *  "Add another and save". Deliberate duplicates keep their own row ids and
 *  produce their own diary entries — idempotency and undo are untouched. */
export function findDuplicateRows(draft: FirstMealDraft | null, diary: DiaryEntry[]): DuplicateWarning[] {
  if (!draft) return [];
  const warnings: DuplicateWarning[] = [];

  const byKey = new Map<string, DiaryEntry>();
  for (const entry of diary) {
    byKey.set(duplicateKey(entry.foodId, entry.grams, entry.meal, entry.date), entry);
  }

  const seenInDraft = new Map<string, DraftRow>();
  for (const row of draft.rows) {
    const grams = rowGrams(row.amount, row.basis);
    const key = duplicateKey(row.food.foodId, grams, draft.meal, draft.date);
    const saved = byKey.get(key);
    if (saved) {
      warnings.push({ rowId: row.rowId, name: row.food.name, grams, source: "diary", entryId: saved.id });
      continue;
    }
    const twin = seenInDraft.get(key);
    if (twin) {
      warnings.push({ rowId: row.rowId, name: row.food.name, grams, source: "draft", otherRowId: twin.rowId });
    } else {
      seenInDraft.set(key, row);
    }
  }
  return warnings;
}

/* ------------------------------------------------------------------ */
/* commit (one durable write, idempotent)                              */
/* ------------------------------------------------------------------ */

/** Deterministic entry id per (draft, row): a re-attempt from stale
 *  in-memory state rebuilds the SAME ids, and the diary merge (by id)
 *  dedupes instead of duplicating. */
export function firstMealEntryId(draftId: string, rowId: string): string {
  return `fm-${hashString(`${draftId}|${rowId}`)}`;
}

export interface CommitOptions {
  today: string;
  now: number;
  fromApp?: boolean;
}

export type CommitPlan =
  | { kind: "replay"; receipt: FirstMealReceipt }
  | { kind: "write"; next: PersistedState; entries: DiaryEntry[]; receipt: FirstMealReceipt };

export type CommitResult =
  | { ok: true; plan: CommitPlan }
  | { ok: false; error: string };

/** Validate the draft and build the single durable write that commits the
 *  whole batch: diary entries + completed-save marker + onboarding
 *  progress, all inside one `PersistedState`. PURE — the caller performs
 *  the actual `saveState`.
 *
 * Idempotency: when a completed marker for this draft already exists (a
 *  repeated tap, a crash after the write, a StrictMode replay, a
 *  relaunch), the plan is a REPLAY of the same result — no entries are
 *  created and nothing is written. */
export function buildFirstMealCommit(current: PersistedState, opts: CommitOptions): CommitResult {
  const fm = current.firstMeal ?? null;
  const draft = fm?.draft ?? null;

  // Idempotency gate FIRST: a completed marker for this draft (a repeated
  // tap, a crash after the write, a StrictMode replay, a relaunch) replays
  // the same result — no entries are created and nothing is written. The
  // gate also covers the post-commit state where the draft is already
  // cleared: committing again reopens the same result.
  const existing = fm?.receipt ?? null;
  if (existing && !existing.undone && (!draft || existing.draftId === draft.draftId)) {
    return { ok: true, plan: { kind: "replay", receipt: existing } };
  }

  if (!draft) {
    return { ok: false, error: t("Choose a meal and add a food first.") };
  }

  if (draft.rows.length === 0) {
    return { ok: false, error: t("Add at least one food to this meal.") };
  }

  const issues = validateDraftRows(draft);
  if (issues.length > 0) {
    return { ok: false, error: issues[0].message };
  }

  if (!isValidKey(draft.date)) {
    return { ok: false, error: t("This meal's date is invalid. Start a new meal.") };
  }

  // A stale draft never silently shifts: the user must choose.
  if (isStaleDraft(draft, opts.today)) {
    return {
      ok: false,
      error: t("This meal was started on a previous day. Keep that date or move it to today."),
    };
  }

  const staleChoice: "keep-original" | null =
    draft.date < opts.today && draft.staleKeptFor === opts.today ? "keep-original" : null;

  const rows: FirstMealReceiptRow[] = draft.rows.map((row) => ({
    rowId: row.rowId,
    entryId: firstMealEntryId(draft.draftId, row.rowId),
    foodId: row.food.foodId,
    name: row.food.name,
    qualifier: row.food.qualifier,
    amount: row.amount,
    basis: row.basis,
    grams: rowGrams(row.amount, row.basis),
    per100g: row.food.per100g,
  }));

  const entries: DiaryEntry[] = rows.map((row, i) => ({
    id: row.entryId,
    date: draft.date,
    foodId: row.foodId,
    grams: row.grams,
    // What was typed, in the unit it was typed: oz stays oz, a serving keeps its own label.
    ...loggedAmountForRow(row.amount, row.basis),
    name: row.name,
    qualifier: row.qualifier,
    meal: draft.meal,
    addedAt: opts.now + i,
  }));

  const receipt: FirstMealReceipt = {
    draftId: draft.draftId,
    date: draft.date,
    meal: draft.meal,
    entryIds: entries.map((e) => e.id),
    rows,
    savedAt: opts.now,
    staleChoice,
    undone: false,
    undoneAt: null,
  };

  const nextFirstMeal: FirstMealState = {
    onboarding: {
      ...fm!.onboarding,
      step: "result",
      finished: true,
      deferred: Boolean(fm!.onboarding.fromApp || opts.fromApp),
    },
    draft: null,
    receipt,
  };

  // ONE receipt slot, by contract: the marker belongs to the latest
  // intentional save. "A later intentional save is a new action" — the new
  // batch's Undo window supersedes the previous one; the older batch's
  // entries stay in the diary as ordinary, individually editable rows.
  // (A replay of the walkthrough never erases the marker on its own — only
  // completing a new draft replaces it.)

  // The diary merge is by exact id, so a re-attempt that somehow rebuilt
  // identical entries can never duplicate them.
  const merged = [...current.diary.filter((e) => !receipt.entryIds.includes(e.id)), ...entries]
    .sort((a, b) => a.addedAt - b.addedAt);

  return {
    ok: true,
    plan: {
      kind: "write",
      next: { ...current, diary: merged, firstMeal: nextFirstMeal },
      entries,
      receipt,
    },
  };
}

/* ------------------------------------------------------------------ */
/* undo (exact ids, durable reversal)                                  */
/* ------------------------------------------------------------------ */

export type UndoPlan =
  | { kind: "noop" }
  | { kind: "write"; next: PersistedState; removedEntryIds: string[] };

export type UndoResult =
  | { ok: true; plan: UndoPlan }
  | { ok: false; error: string };

/** Undo removes EXACTLY the entry ids from this batch — unrelated entries
 *  survive — and records the reversal in the save marker, so a resume can
 *  never restore an undone meal. A later intentional save is a new draft
 *  and a new action. PURE; the caller performs one `saveState`. */
export function buildFirstMealUndo(current: PersistedState, now: number): UndoResult {
  const fm = current.firstMeal ?? null;
  const receipt = fm?.receipt ?? null;
  if (!receipt) {
    return { ok: false, error: t("There is no saved meal from onboarding to remove.") };
  }
  if (receipt.undone) {
    return { ok: true, plan: { kind: "noop" } };
  }
  const removing = new Set(receipt.entryIds);
  const next: PersistedState = {
    ...current,
    diary: current.diary.filter((e) => !removing.has(e.id)),
    firstMeal: {
      ...fm!,
      receipt: { ...receipt, undone: true, undoneAt: now },
    },
  };
  return { ok: true, plan: { kind: "write", next, removedEntryIds: receipt.entryIds } };
}

/* ------------------------------------------------------------------ */
/* restore an undone walkthrough meal (explicit, exact, durable)        */
/* ------------------------------------------------------------------ */

/** The removal toast's Undo is a SEPARATE, explicit action — not a replay of
 *  the original save. It puts back the receipt AND exactly the rows that the
 *  scoped deletion removed (their real, current snapshots: ids, dates, meals
 *  and amounts), in ONE durable write, so a later write or relaunch retains
 *  them. Guards make a stale or repeated activation harmless, and the caller
 *  keeps the toast so a failed write can be retried. PURE. */
export type RestorePlan =
  | { kind: "noop" }
  | { kind: "write"; next: PersistedState; restoredEntryIds: string[] };

export type RestoreResult =
  | { ok: true; plan: RestorePlan }
  | { ok: false; error: string };

export function buildFirstMealRestore(
  current: PersistedState,
  rows: DiaryEntry[],
  expectedDraftId?: string,
): RestoreResult {
  const fm = current.firstMeal ?? null;
  const receipt = fm?.receipt ?? null;
  if (!receipt) return { ok: false, error: t("There is no removed meal to restore.") };
  // An intact (never removed or already restored) receipt has nothing to do.
  if (!receipt.undone) return { ok: true, plan: { kind: "noop" } };
  // Stale payload from a different batch cannot restore this one.
  if (expectedDraftId && receipt.draftId !== expectedDraftId) {
    return { ok: false, error: t("That removal belongs to an earlier meal.") };
  }
  if (rows.length === 0 || rows.length !== receipt.entryIds.length) {
    return { ok: false, error: t("That removal no longer matches the saved meal.") };
  }
  // Restore ONLY the exact ids this deletion removed — unrelated entries and
  // later drafts survive untouched.
  const removed = new Set(receipt.entryIds);
  if (rows.some((row) => !removed.has(row.id)) || removed.size !== new Set(rows.map((row) => row.id)).size) {
    return { ok: false, error: t("That removal no longer matches the saved meal.") };
  }
  // Idempotency: if the rows are already back (a repeated activation after a
  // successful write), do nothing — no second write and no second celebration.
  const present = new Set(current.diary.map((entry) => entry.id));
  if (rows.every((row) => present.has(row.id))) return { ok: true, plan: { kind: "noop" } };

  const restored = rows
    .filter((row) => !present.has(row.id))
    .map((row) => ({ ...row }));
  const next: PersistedState = {
    ...current,
    diary: [...current.diary, ...restored].sort((a, b) => a.addedAt - b.addedAt),
    firstMeal: {
      ...fm!,
      receipt: { ...receipt, undone: false, undoneAt: null },
    },
  };
  return { ok: true, plan: { kind: "write", next, restoredEntryIds: restored.map((row) => row.id) } };
}

/* ------------------------------------------------------------------ */
/* result (this batch only, partial/unknown coverage)                  */
/* ------------------------------------------------------------------ */

export interface FirstMealResultRow {
  entryId: string;
  rowId: string;
  name: string;
  qualifier?: string;
  grams: number;
  amount: number;
  basis: ServingBasis;
}

export interface FirstMealNutrientTotal {
  id: NutrientId;
  label: string;
  unit: Unit;
  /** Sum of known contributions, or null when nothing is known. */
  sum: number | null;
  /** complete: every row reported it · partial: only some did ·
   *  unknown: no row reported it. */
  coverage: "complete" | "partial" | "unknown";
}

export interface FirstMealResult {
  date: string;
  meal: MealSlot;
  /** Rows of THIS batch that are still in the diary. */
  rows: FirstMealResultRow[];
  savedCount: number;
  kcal: number | null;
  totals: Record<NutrientId, FirstMealNutrientTotal>;
  /** False when no row reports any nutrient amount: the meal was still
   *  logged; details are simply unavailable for these foods. */
  anyNutrientKnown: boolean;
  undone: boolean;
  savedAt: number;
}

/** Use the current portions of the committed entries and the nutrient
 *  values captured at commit. The receipt scopes the result to this batch. */
export function computeFirstMealResult(diary: DiaryEntry[], receipt: FirstMealReceipt): FirstMealResult {
  if (receipt.undone) {
    return {
      date: receipt.date,
      meal: receipt.meal,
      rows: [],
      savedCount: 0,
      kcal: null,
      totals: emptyTotals(),
      anyNutrientKnown: false,
      undone: true,
      savedAt: receipt.savedAt,
    };
  }
  const entryById = new Map(diary.map((entry) => [entry.id, entry]));
  const committedRows = receipt.rows.flatMap((row) => {
    const entry = entryById.get(row.entryId);
    if (!entry) return [];
    if (entry.grams === row.grams) return [row];
    // The portion was edited since the meal was saved: keep the unit it is now logged in (oz stays oz).
    const logged = loggedAmountOf(entry);
    return [{ ...row, grams: entry.grams, amount: logged.amount, basis: basisForLogged(logged, entry.grams) }];
  });
  const rows: FirstMealResultRow[] = committedRows.map((r) => ({
    entryId: r.entryId,
    rowId: r.rowId,
    name: r.name,
    qualifier: r.qualifier,
    grams: r.grams,
    amount: r.amount,
    basis: r.basis,
  }));

  const { totals, anyNutrientKnown } = aggregateNutrientTotals(committedRows);

  return {
    date: receipt.date,
    meal: receipt.meal,
    rows,
    savedCount: rows.length,
    kcal: totals.energy.sum,
    totals,
    anyNutrientKnown,
    undone: false,
    savedAt: receipt.savedAt,
  };
}

/** A row's nutrient contribution source: its per-100g snapshot and the gram
 *  weight actually logged. Both committed receipt rows and in-progress draft
 *  rows satisfy this, so review and result share ONE aggregation and one
 *  coverage model — they can never report different totals for the same food. */
type NutrientSource = { per100g: NutrientRecord; grams: number };

function aggregateNutrientTotals(sources: NutrientSource[]): {
  totals: Record<NutrientId, FirstMealNutrientTotal>;
  anyNutrientKnown: boolean;
} {
  const totals = {} as Record<NutrientId, FirstMealNutrientTotal>;
  let anyKnown = false;
  for (const n of NUTRIENTS) {
    // Each contribution is rounded to 2dp exactly like the diary's nutrient
    // scaling (nutrition.scaleFood), so the views can't diverge; a non-finite
    // contribution (corrupt data) reads as unknown, never NaN.
    const contributions = sources.map((r) => {
      const v = r.per100g[n.id];
      if (typeof v !== "number" || !Number.isFinite(v) || !Number.isFinite(r.grams)) return null;
      return round((v * r.grams) / 100, 2);
    });
    const knownContribs = contributions.filter((v): v is number => v !== null);
    const complete = contributions.length > 0 && knownContribs.length === contributions.length;
    const sum = knownContribs.length > 0 ? round(knownContribs.reduce((a, b) => a + b, 0), 2) : null;
    if (sum !== null) anyKnown = true;
    totals[n.id] = {
      id: n.id,
      label: n.label,
      unit: n.unit,
      sum,
      coverage: sum === null ? "unknown" : complete ? "complete" : "partial",
    };
  }
  return { totals, anyNutrientKnown: anyKnown };
}

/** Live totals for the draft currently being reviewed. Same aggregation,
 *  same partial/unknown coverage, same captured snapshots as the saved
 *  result — but computed before the write, from the confirmed rows only. */
export function computeDraftNutrientTotals(draft: FirstMealDraft | null): {
  totals: Record<NutrientId, FirstMealNutrientTotal>;
  anyNutrientKnown: boolean;
} {
  if (!draft) return { totals: emptyTotals(), anyNutrientKnown: false };
  return aggregateNutrientTotals(
    draft.rows.map((r) => ({ per100g: r.food.per100g, grams: rowGrams(r.amount, r.basis) })),
  );
}

function emptyTotals(): Record<NutrientId, FirstMealNutrientTotal> {
  const totals = {} as Record<NutrientId, FirstMealNutrientTotal>;
  for (const n of NUTRIENTS) {
    totals[n.id] = { id: n.id, label: n.label, unit: n.unit, sum: null, coverage: "unknown" };
  }
  return totals;
}

/* ------------------------------------------------------------------ */
/* persistence (validation only — writes stay in storage.ts)           */
/* ------------------------------------------------------------------ */

/** Structural validation of a stored `firstMeal` payload. Invalid parts
 *  degrade (a broken row is dropped like a broken saved portion); a wholly
 *  unusable value is treated as "never started" so the diary is never put
 *  at risk. A payload from before onboarding simply has no field. */
export function sanitizeFirstMeal(raw: unknown): FirstMealState | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== "object") return undefined;
  const s = raw as Partial<FirstMealState> & Record<string, unknown>;
  const onboarding = sanitizeOnboarding(s.onboarding);
  if (!onboarding) return undefined;
  const draft = s.draft ? sanitizeDraft(s.draft) : null;
  const receipt = s.receipt ? sanitizeReceipt(s.receipt) : null;
  // A finished walkthrough without its marker (a broken receipt was
  // dropped) must not fall back into the first-run tour: the user already
  // logged their meal.
  const step = onboarding.finished && !receipt ? "result" : onboarding.step;
  return { onboarding: { ...onboarding, step }, draft, receipt };
}

function sanitizeOnboarding(raw: unknown): FirstMealOnboarding | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<FirstMealOnboarding>;
  if (!isOnboardStep(o.step)) return null;
  return {
    step: o.step,
    deferred: Boolean(o.deferred),
    finished: Boolean(o.finished),
    startedAt: typeof o.startedAt === "number" && Number.isFinite(o.startedAt) ? o.startedAt : 0,
    ...(o.skippedAccount === true ? { skippedAccount: true } : {}),
    ...(o.fromApp === true ? { fromApp: true } : {}),
  };
}

function sanitizeDraft(raw: unknown): FirstMealDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Partial<FirstMealDraft>;
  if (typeof d.draftId !== "string" || !d.draftId) return null;
  if (typeof d.date !== "string" || !isValidKey(d.date)) return null;
  if (!isMealSlot(d.meal)) return null;
  if (!Array.isArray(d.rows)) return null;
  const rows = d.rows.filter(isStructuralRow);
  return {
    draftId: d.draftId,
    date: d.date,
    meal: d.meal,
    rows,
    staleKeptFor: typeof d.staleKeptFor === "string" && isValidKey(d.staleKeptFor) ? d.staleKeptFor : null,
    updatedAt: typeof d.updatedAt === "number" && Number.isFinite(d.updatedAt) ? d.updatedAt : 0,
  };
}

/** A row is structurally sound when its identity and snapshot are present;
 *  an out-of-range amount is kept (mid-edit input is never dropped —
 *  validation happens at commit, not on load). */
function isStructuralRow(r: unknown): boolean {
  if (!r || typeof r !== "object") return false;
  const row = r as Partial<DraftRow>;
  return (
    typeof row.rowId === "string" && row.rowId.length > 0 &&
    typeof row.amount === "number" && Number.isFinite(row.amount) &&
    isServingBasis(row.basis) &&
    !!row.food && typeof row.food === "object" &&
    typeof (row.food as DraftRowSnapshot).foodId === "string" && (row.food as DraftRowSnapshot).foodId.length > 0 &&
    typeof (row.food as DraftRowSnapshot).name === "string"
  );
}

function sanitizeReceipt(raw: unknown): FirstMealReceipt | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<FirstMealReceipt>;
  if (typeof r.draftId !== "string" || !r.draftId) return null;
  if (typeof r.date !== "string" || !isValidKey(r.date)) return null;
  if (!isMealSlot(r.meal)) return null;
  if (!Array.isArray(r.entryIds) || !r.entryIds.every((id) => typeof id === "string")) return null;
  if (!Array.isArray(r.rows)) return null;
  // Receipt rows were validated at commit, so they must stay structurally
  // sound here: a corrupted row (bad identity, non-finite grams) is
  // dropped from the RESULT, while entryIds stay whole so Undo still
  // removes exactly the entries the batch created.
  const rows = r.rows.filter(
    (row): row is FirstMealReceiptRow =>
      !!row &&
      typeof row === "object" &&
      typeof (row as FirstMealReceiptRow).rowId === "string" &&
      typeof (row as FirstMealReceiptRow).entryId === "string" &&
      typeof (row as FirstMealReceiptRow).name === "string" &&
      Number.isFinite((row as FirstMealReceiptRow).grams) &&
      (row as FirstMealReceiptRow).grams > 0 &&
      isServingBasis((row as FirstMealReceiptRow).basis),
  );
  return {
    draftId: r.draftId,
    date: r.date,
    meal: r.meal,
    entryIds: r.entryIds,
    rows,
    savedAt: typeof r.savedAt === "number" && Number.isFinite(r.savedAt) ? r.savedAt : 0,
    staleChoice: r.staleChoice === "keep-original" ? "keep-original" : null,
    undone: Boolean(r.undone),
    undoneAt: typeof r.undoneAt === "number" && Number.isFinite(r.undoneAt) ? r.undoneAt : null,
  };
}
