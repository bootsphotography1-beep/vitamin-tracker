import type { Exercise } from "../types";
import { allExercises, type Training } from "../workout";
import type { LoadingPreferences } from "./loading";

/* Fallback for the train preferences engine. See ./index.ts. */

/** Custom plan and built-in program slots both have stable ids. Never a draft lift id. */
export interface QuickSwapSlot { routineId: string; slotId: string; exerciseId: string }
const slotKey = ({ routineId, slotId }: QuickSwapSlot) => JSON.stringify([routineId, slotId]);

export function loadingForExercise(data: Training, exerciseId: string): LoadingPreferences | undefined {
  const values = data.loadingByExercise;
  return values && Object.hasOwn(values, exerciseId) ? values[exerciseId] : undefined;
}
export function setExerciseLoading(data: Training, exerciseId: string, value: LoadingPreferences | null): Training {
  const loadingByExercise = { ...data.loadingByExercise };
  if (value === null) delete loadingByExercise[exerciseId];
  else loadingByExercise[exerciseId] = value;
  return { ...data, loadingByExercise };
}
export function setQuickSwap(data: Training, slot: QuickSwapSlot, backupId: string | null): Training {
  const quickSwapBySlot = { ...data.quickSwapBySlot };
  if (backupId === null) delete quickSwapBySlot[slotKey(slot)];
  else if (backupId === slot.exerciseId || !allExercises(data).some(e => e.id === backupId)) return data;
  else quickSwapBySlot[slotKey(slot)] = backupId;
  return { ...data, quickSwapBySlot };
}
export function quickSwapPreset(data: Training, slot: QuickSwapSlot): Exercise | undefined {
  const id = data.quickSwapBySlot?.[slotKey(slot)];
  return id && id !== slot.exerciseId ? allExercises(data).find(e => e.id === id) : undefined;
}
