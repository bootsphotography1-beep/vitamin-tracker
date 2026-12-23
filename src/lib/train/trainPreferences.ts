import { equipmentClass } from "./equipment";
import { convertAmount, nearestIncrementLoad, planLoad, type LoadPlan, type LoadingPreferences } from "./plateCalculator";
import type { Exercise, TypedLoad } from "./types";
import { allExercises, type Training } from "./workout";

/** Both custom plan and built-in program slots have stable IDs. Never use a draft lift ID. */
export interface QuickSwapSlot {
  routineId: string;
  slotId: string;
  exerciseId: string;
}

const slotKey = ({ routineId, slotId }: QuickSwapSlot) => JSON.stringify([routineId, slotId]);

export function loadingForExercise(data: Training, exerciseId: string): LoadingPreferences | undefined {
  const values = data.loadingByExercise;
  return values && Object.hasOwn(values, exerciseId) ? values[exerciseId] : undefined;
}

/** Preferred logger entry point. Respect the chosen rack unit when the typed load differs. */
export function exerciseLoadPlan(data: Training, exercise: Exercise, target: TypedLoad): LoadPlan {
  return planExerciseLoading(exercise, target, loadingForExercise(data, exercise.id) ?? { unit: target.unit });
}

/** Also used for the inline calculator's unsaved rack defaults. */
export function planExerciseLoading(exercise: Exercise, target: TypedLoad, prefs: LoadingPreferences): LoadPlan {
  const family = equipmentClass(exercise);
  if (family === "dumbbell" && exercise.loadKind === "dumbbell-single") {
    const { unit } = prefs;
    const increment = prefs.dumbbellIncrement ?? { amount: unit === "lb" ? 5 : 2, unit };
    const load = { amount: convertAmount(target.amount, target.unit, unit), unit };
    return { kind: "dumbbell-single", breakdown: nearestIncrementLoad(load, increment) };
  }
  if (exercise.id === "landmine-press") {
    // Only the free sleeve is loaded. Log added plates, since leverage varies with the bar angle.
    return planLoad("plate-loaded-machine", target, { ...prefs, machineSleeves: 1,
      machineStartingResistance: prefs.machineStartingResistance ?? { amount: 0, unit: prefs.unit } });
  }
  if (exercise.id === "t-bar-row") return planLoad(family, target, { machineSleeves: 1, ...prefs });
  if (exercise.equipment.includes("machine") && prefs.machinePresetId && family === "selectorized-machine") {
    return planLoad("plate-loaded-machine", target, prefs);
  }
  const defaultBar = exercise.equipment.includes("ez-bar") ? "ez-curl"
    : exercise.equipment.includes("trap-bar") ? "trap-bar" : undefined;
  return planLoad(family, target, { ...prefs, barbellPresetId: prefs.barbellPresetId ?? defaultBar });
}

/** Pass null to return to the equipment default. Apply through TrainingProvider.setData. */
export function setExerciseLoading(data: Training, exerciseId: string, value: LoadingPreferences | null): Training {
  const loadingByExercise = { ...data.loadingByExercise };
  if (value === null) delete loadingByExercise[exerciseId];
  else return { ...data, loadingByExercise: { ...loadingByExercise, [exerciseId]: value } };
  return { ...data, loadingByExercise };
}

/** A user-selected backup can be a different movement. Never save a self-swap or an unknown ID. */
export function setQuickSwap(data: Training, slot: QuickSwapSlot, backupId: string | null): Training {
  const quickSwapBySlot = { ...data.quickSwapBySlot };
  if (backupId === null) delete quickSwapBySlot[slotKey(slot)];
  else {
    if (backupId === slot.exerciseId || !allExercises(data).some(e => e.id === backupId)) return data;
    quickSwapBySlot[slotKey(slot)] = backupId;
  }
  return { ...data, quickSwapBySlot };
}

export function quickSwapPreset(data: Training, slot: QuickSwapSlot): Exercise | undefined {
  const id = data.quickSwapBySlot?.[slotKey(slot)];
  if (!id || id === slot.exerciseId) return;
  return allExercises(data).find(e => e.id === id);
}

/** A usable explicit choice comes first. The remaining options must share a primary muscle.
 * Prefer the lead muscle and movement, then the same equipment class, then catalog order. */
export function quickSwapCandidates(data: Training, slot: QuickSwapSlot): Exercise[] {
  const catalog = allExercises(data);
  const original = catalog.find(e => e.id === slot.exerciseId);
  if (!original) return [];
  const preset = quickSwapPreset(data, slot);
  const available = new Set(data.settings.equipment);
  const excluded = new Set(data.settings.excludedExercises);
  const loading = equipmentClass(original);
  const ranked: { exercise: Exercise; score: number }[] = [];
  for (const exercise of catalog) {
    if (exercise.id === original.id || excluded.has(exercise.id) ||
        !exercise.equipment.every(e => e === "bodyweight" || available.has(e))) continue;
    if (exercise === preset) {
      ranked.push({ exercise, score: 100 });
      continue;
    }
    if (!exercise.primary.some(m => original.primary.includes(m))) continue;
    const score = (exercise.primary[0] === original.primary[0] ? 4 : 0)
      + (exercise.pattern === original.pattern ? 2 : 0) + Number(equipmentClass(exercise) === loading);
    ranked.push({ exercise, score });
  }
  return ranked.sort((a, b) => b.score - a.score).map(r => r.exercise);
}
