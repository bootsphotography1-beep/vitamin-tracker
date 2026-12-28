import { convertAmount, machinePresetFor, planLoad, type LoadingPreferences, type MachineCalibration } from "./plateCalculator";
import type { TypedLoad } from "./types";

const key = (id: string, gym: string) => JSON.stringify([id, gym.trim().toLowerCase()]);

export function savedCalibration(prefs: LoadingPreferences, id: string, gym: string) {
  return prefs.machineProfiles?.[key(id, gym)];
}

export function calibrationFor(prefs: LoadingPreferences, id: string, gym = prefs.machineGyms?.[id] ?? ""): MachineCalibration {
  const saved = savedCalibration(prefs, id, gym);
  if (saved) return saved;
  // Migrate single-machine overrides the first time a lifter switches away.
  if (id === prefs.machinePresetId && !prefs.machineGyms?.[id] && !gym.trim()) return {
    percent: 0, start: prefs.machineStartingResistance, action: prefs.machineAction,
    increment: prefs.stackIncrement, min: prefs.stackMin, max: prefs.stackMax,
  };
  return { percent: 0 };
}

export function selectMachine(prefs: LoadingPreferences, id: string, gym: string, tuning: MachineCalibration): LoadingPreferences {
  const profiles = { ...prefs.machineProfiles };
  const old = prefs.machinePresetId;
  if (old) profiles[key(old, prefs.machineGyms?.[old] ?? "")] = calibrationFor(prefs, old);
  profiles[key(id, gym)] = tuning;
  return {
    ...prefs, machinePresetId: id, machineProfiles: profiles, machineGyms: { ...prefs.machineGyms, [id]: gym.trim() },
    machineStartingResistance: tuning.start, machineAction: tuning.action,
    stackIncrement: tuning.increment, stackMin: tuning.min, stackMax: tuning.max,
  };
}

export function machineBasis(prefs: LoadingPreferences) {
  const preset = machinePresetFor(prefs);
  const stack = preset.loading === "selectorized";
  const action = prefs.machineAction ?? preset.action;
  const sides = action === "unilateral" ? prefs.machineSleeves ?? 2 : 1;
  const start = (stack ? prefs.stackMin : prefs.machineStartingResistance) ?? preset.startingResistance;
  const minimum = convertAmount(start.amount, start.unit, prefs.unit) * (stack ? 1 : sides);
  const percent = calibrationFor(prefs, preset.id).percent;
  return { preset, stack, action, minimum, rest: stack ? 0 : minimum, factor: preset.factor, scale: 1 + percent / 100 };
}

/**
 * Logged plates include the empty resistance, already measured at the handles.
 * Apply leverage only to the added plates. A stack's first pin is a lower
 * bound, never an extra load. Solve the same equation backwards on the target.
 */
export function convertMachineWeight(weight: TypedLoad, source: LoadingPreferences, target: LoadingPreferences) {
  const from = machineBasis(source);
  const to = machineBasis(target);
  const amount = convertAmount(weight.amount, weight.unit, source.unit);
  if (!source.machinePresetId || !target.machinePresetId || !Number.isFinite(amount) || amount <= 0 ||
      !(from.scale > 0 && to.scale > 0) || amount < from.minimum - .005) return null;
  const effort = (from.rest + Math.max(0, amount - from.rest) * from.factor) * from.scale;
  const desired = convertAmount(effort, source.unit, target.unit) / to.scale;
  const raw = to.rest + (desired - to.rest) / to.factor;
  if (!Number.isFinite(raw) || raw >= 10000) return null;
  // Reuse the logger's balanced sleeve solver and pin grid, including ties down.
  if (target.stackMax && to.stack && convertAmount(target.stackMax.amount, target.stackMax.unit, target.unit) < to.minimum) return null;
  const result = planLoad("plate-loaded-machine", { amount: Math.max(0, raw), unit: target.unit }, target);
  if (result.kind !== "plate-loaded-machine" && result.kind !== "selectorized-machine") return null;
  const plan = result.breakdown;
  const load = { amount: Math.round(plan.achievedTotal * 100) / 100, unit: target.unit };
  const limited = load.amount <= 0 || load.amount >= 10000 || raw < to.minimum - .005 || ("max" in plan && plan.max != null && raw > plan.max + .005);
  return { load, limited, perSleeve: "addedPerSleeveTotal" in plan ? plan.addedPerSleeveTotal : null };
}
