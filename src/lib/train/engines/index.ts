/**
 * The one door between the Train/Trends UI and the training engines.
 *
 * Screens import from here only. Everything below is a small local fallback
 * whose names, signatures and stored shapes match the engine modules on
 * feat/mike-train-engines-2026-12-22, so consolidating means pointing these
 * exports at `../equipment`, `../machinePresets`, `../plateCalculator`,
 * `../routineDiff`, `../trainPreferences`, `../trends` and `../workoutImport`,
 * plus the `WorkoutSource` type from `../exportGuides`, then deleting the
 * other files in this folder. No screen has to change.
 */
export * from "./loading";
export * from "./preferences";
export * from "./routineDiff";
export * from "./trends";
export * from "./workoutImport";
