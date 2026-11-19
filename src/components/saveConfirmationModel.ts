import { labelMeal, type LastLog, type LogReward } from "../state/AppStateContext";
import type { FirstMealReceipt } from "../lib/firstMeal";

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
  /** "Undo" or "Undo meal" */
  undoLabel: string;
  kind: "regular" | "first-meal";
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
      undoLabel: "Undo meal",
      kind: "first-meal",
    };
  }

  if (!lastLog) return null;
  if (lastLog.ids.length !== reward.entryIds.length) return null;
  if (!lastLog.ids.every((id) => reward.entryIds.includes(id))) return null;
  return {
    id: reward.id,
    ids: reward.entryIds,
    label: lastLog.label,
    undoLabel: "Undo",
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
