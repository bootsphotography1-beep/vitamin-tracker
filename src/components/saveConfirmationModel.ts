import { labelMeal, type LastLog, type LogReward } from "../state/AppStateContext";
import type { FirstMealReceipt } from "../lib/firstMeal";
import type { DiaryEntry } from "../lib/storage";
import type { Food } from "../data/foodTypes";
import { scaleFood } from "../lib/nutrition";

/** The save confirmation's model (docs/design/mike-daily-flow/README.md ·
 *  "A durable save briefly shows Added to Breakfast (use the actual meal),
 *  Undo, and a separate accessible Dismiss confirmation button").
 *
 *  The confirmation belongs to ONE save event, and that event is the
 *  TRANSIENT save signal: it is raised by the durable write that recorded
 *  the rows, it names exactly those rows, and it never survives a
 *  relaunch. A confirmation can therefore never describe a save that
 *  happened before the app was opened. */
export interface SaveEvent {
  /** The event identity: the same save always produces the same id, so a
   *  repeated id is the same event and never a second one. */
  id: string;
  /** The exact rows the save created. Undo removes only these. */
  ids: string[];
  /** "Added to Breakfast" */
  label: string;
  /** "Banana · 60 g" for one row, "3 foods" for a batch. Read from the
   *  durable event's exact row ids, never invented. */
  detail?: string;
  /** The inline card's heading after the brief notice clears:
   *  "Last addition · Lunch". */
  inlineLabel?: string;
  /** The selected day the rows belong to (the date guard for the inline
   *  recovery card). */
  date?: string;
  /** The action scoped to this exact save. */
  undoLabel: string;
  kind: "regular" | "first-meal";
}

/** Whole kilocalories for the rows, or null when none of them has a known energy value. */
export function savedRowsKcal(
  rows: readonly DiaryEntry[],
  getFood?: (id: string) => Food | undefined,
): number | null {
  if (!getFood) return null;
  let total = 0;
  let known = false;
  for (const row of rows) {
    const food = getFood(row.foodId);
    const energy = food ? scaleFood(food, row.grams).energy : null;
    if (typeof energy === "number") {
      total += energy;
      known = true;
    }
  }
  return known ? Math.round(total) : null;
}

/** The exact scope of a save: one row reads with its food, the grams entered and the calories for them
 *  ("Banana · 118 g · 105 kcal"); a batch reads with an honest count and its calories ("3 foods · 540 kcal").
 *  Calories are left out only when no row has a known energy value. */
export function savedRowsDetail(
  rows: readonly DiaryEntry[],
  getFood?: (id: string) => Food | undefined,
): string {
  const kcal = savedRowsKcal(rows, getFood);
  const tail = kcal == null ? "" : ` · ${kcal} kcal`;
  if (rows.length === 1) {
    const grams = Math.round(rows[0].grams * 10) / 10;
    return `${rows[0].name} · ${grams} g${tail}`;
  }
  if (rows.length > 1) return `${rows.length} foods${tail}`;
  return "";
}

/** The event the confirmation is currently about, or null when there is
 *  none.
 *
 *  A regular save may only offer Undo for the rows that very save
 *  created, so the save signal and the log have to agree on the ids; a
 *  mismatch (an edit of an existing row, which is not a new save) shows
 *  nothing rather than offering the wrong Undo. */
export function resolveSaveEvent(
  reward: LogReward | null,
  lastLog: LastLog | null,
  receipt: FirstMealReceipt | null,
  diary: readonly DiaryEntry[] = [],
  getFood?: (id: string) => Food | undefined,
): SaveEvent | null {
  if (!reward || reward.entryIds.length === 0) return null;

  if (reward.kind === "first-meal") {
    if (!receipt || receipt.undone) return null;
    if (reward.entryIds.length !== receipt.entryIds.length) return null;
    if (!reward.entryIds.every((id) => receipt.entryIds.includes(id))) return null;
    return {
      id: reward.id,
      ids: reward.entryIds,
      label: `Added to ${labelMeal(receipt.meal)}`,
      undoLabel: `Undo meal · ${labelMeal(receipt.meal)}`,
      kind: "first-meal",
    };
  }

  if (!lastLog) return null;
  if (lastLog.ids.length !== reward.entryIds.length) return null;
  if (!lastLog.ids.every((id) => reward.entryIds.includes(id))) return null;
  // The exact rows come from the durable event's ids. Reading the LIVE diary
  // keeps the copy exact and never describes a row that was edited away.
  const rows = diary.filter((entry) => reward.entryIds.includes(entry.id));
  const meal = rows[0]?.meal;
  return {
    id: reward.id,
    ids: reward.entryIds,
    label: lastLog.label,
    detail: savedRowsDetail(rows, getFood),
    inlineLabel: meal ? `Last addition · ${labelMeal(meal)}` : "Last addition",
    date: rows[0]?.date,
    undoLabel: "Undo last add",
    kind: "regular",
  };
}

/** True when a receipt can still be undone: it was never undone, it belongs
 *  to the selected day, and its rows are still in the diary. */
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
