/* Open and close the phone's Log Supplement sheet from anywhere (the + menu, Today's Supplements group, Quick
 * Log). One sheet is mounted by the phone shell (LogSupplementHost); callers only describe what it should show. */

import { useSyncExternalStore } from "react";
import type { DiaryEntry } from "../storage";

export type SupplementSheetSource = "menu" | "today" | "quick-log";

export interface SupplementSheetRequest {
  source: SupplementSheetSource;
  /** Edit this logged row instead of logging a new one. */
  entryId?: string;
  /** Start the search with this text ("vitamin d3 5000 iu" typed in Quick Log). */
  query?: string;
  /** Open straight on this search result's dose (a SupplementResult key for `query`), as if it had been tapped. */
  pickKey?: string;
  /** Called once with the new row after a log (not after an edit or a delete). */
  onLogged?: (entry: DiaryEntry) => void;
}

export interface SupplementSheetState {
  open: boolean;
  /** Bumped on every open, so the sheet starts fresh for each request. */
  seq: number;
  /** The last request. Kept while the sheet slides away, so its content does not blank out mid-close. */
  request: SupplementSheetRequest | null;
}

let state: SupplementSheetState = { open: false, seq: 0, request: null };
const listeners = new Set<() => void>();

function emit(next: SupplementSheetState) {
  state = next;
  for (const listener of listeners) listener();
}

export function openSupplementSheet(request: SupplementSheetRequest): void {
  emit({ open: true, seq: state.seq + 1, request });
}

export function closeSupplementSheet(): void {
  if (!state.open) return;
  emit({ ...state, open: false });
}

export function getSupplementSheetState(): SupplementSheetState {
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSupplementSheet(): SupplementSheetState {
  return useSyncExternalStore(subscribe, getSupplementSheetState, getSupplementSheetState);
}

/** Tests: forget any open sheet. */
export function resetSupplementSheet(): void {
  emit({ open: false, seq: 0, request: null });
}
