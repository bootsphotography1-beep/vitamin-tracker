import type { Exercise, TypedLoad, WeightUnit } from "../types";
import { convert } from "../units";

/* Fallback for the plate, machine and equipment engines. See ./index.ts. */

export type EquipmentClass = "barbell" | "plate-loaded-machine" | "selectorized-machine" | "dumbbell"
  | "cable" | "bodyweight" | "smith" | "kettlebell" | "band";

const PLATE_LOADED = new Set(["leg-press", "hack-squat", "t-bar-row", "machine-hip-thrust", "leg-press-calf-raise",
  "machine-chest-press", "machine-shoulder-press", "chest-supported-machine-row", "seated-calf-raise"]);

export function equipmentClass(exercise: Exercise): EquipmentClass {
  if (exercise.loadKind === "bodyweight" || exercise.loadKind === "bodyweight-plus") return "bodyweight";
  if (exercise.equipment.includes("smith-machine")) return "smith";
  if (exercise.loadKind === "barbell") return "barbell";
  if (exercise.equipment.includes("cable")) return "cable";
  if (exercise.loadKind === "machine-stack") return PLATE_LOADED.has(exercise.id) ? "plate-loaded-machine" : "selectorized-machine";
  return exercise.equipment.includes("kettlebell") ? "kettlebell" : "dumbbell";
}

export type BarbellPresetId = "olympic-45lb" | "olympic-20kg" | "olympic-35lb" | "olympic-15kg" | "ez-curl" | "trap-bar" | "custom";
export interface BarbellPreset { id: Exclude<BarbellPresetId, "custom">; label: string; bar: TypedLoad; estimated: boolean }

export const BARBELL_PRESETS: readonly BarbellPreset[] = [
  { id: "olympic-45lb", label: "Olympic bar", bar: { amount: 45, unit: "lb" }, estimated: false },
  { id: "olympic-20kg", label: "Olympic bar", bar: { amount: 20, unit: "kg" }, estimated: false },
  { id: "olympic-35lb", label: "Olympic bar", bar: { amount: 35, unit: "lb" }, estimated: false },
  { id: "olympic-15kg", label: "Olympic bar", bar: { amount: 15, unit: "kg" }, estimated: false },
  { id: "ez-curl", label: "EZ curl bar", bar: { amount: 25, unit: "lb" }, estimated: true },
  { id: "trap-bar", label: "Trap bar", bar: { amount: 45, unit: "lb" }, estimated: true },
];
export const STANDARD_PLATES: Record<WeightUnit, readonly number[]> = {
  lb: [45, 35, 25, 10, 5, 2.5], kg: [25, 20, 15, 10, 5, 2.5, 1.25],
};

export type MachineBrandId = "hammer-strength" | "cybex" | "life-fitness" | "nautilus" | "panatta" | "prime"
  | "technogym" | "arsenal" | "rogers" | "custom";
export type MachineAction = "unilateral" | "bilateral";
export type MachineLoading = "plate-loaded" | "selectorized";
export interface MachinePreset {
  id: string; brand: MachineBrandId; brandLabel: string; model: string; loading: MachineLoading; action: MachineAction;
  /** Resistance with no plates on. Per side when unilateral. */
  startingResistance: TypedLoad; stackIncrement?: TypedLoad; estimated: boolean;
}
export const MACHINE_BRANDS: readonly { id: MachineBrandId; label: string }[] = [
  { id: "hammer-strength", label: "Hammer Strength" }, { id: "cybex", label: "Cybex" }, { id: "life-fitness", label: "Life Fitness" },
  { id: "nautilus", label: "Nautilus" }, { id: "panatta", label: "Panatta" }, { id: "prime", label: "Prime Fitness" },
  { id: "technogym", label: "Technogym" }, { id: "arsenal", label: "Arsenal Strength" }, { id: "rogers", label: "Rogers Athletic" },
  { id: "custom", label: "Custom" },
];
const plateLoaded = (id: string, brand: MachineBrandId, model: string, amount: number, action: MachineAction = "bilateral"): MachinePreset => ({
  id, brand, brandLabel: MACHINE_BRANDS.find(b => b.id === brand)!.label, model, loading: "plate-loaded", action,
  startingResistance: { amount, unit: "lb" }, estimated: true,
});
/** Every starting weight is an estimate. The person can type the real one. */
export const MACHINE_PRESETS: readonly MachinePreset[] = [
  plateLoaded("hs-iso-chest-press", "hammer-strength", "ISO-Lateral Chest Press", 25, "unilateral"),
  plateLoaded("hs-iso-row", "hammer-strength", "ISO-Lateral Row", 30, "unilateral"),
  plateLoaded("hs-iso-leg-press", "hammer-strength", "ISO-Lateral Leg Press", 40, "unilateral"),
  ...(["cybex", "life-fitness", "nautilus", "panatta", "prime", "technogym", "arsenal", "rogers"] as const)
    .map(brand => plateLoaded(brand + "-plate-loaded", brand, "Plate-loaded (generic)", 45)),
];

export interface CustomMachinePreset {
  brandLabel: string; model: string; loading: MachineLoading; action: MachineAction;
  startingResistance: TypedLoad; stackIncrement?: TypedLoad | null;
}
/** Stored per exercise. Null and undefined both mean "use the default". */
export interface LoadingPreferences {
  unit: WeightUnit;
  barbellPresetId?: BarbellPresetId | null;
  customBar?: TypedLoad | null;
  plates?: number[] | null;
  machinePresetId?: string | null;
  customMachine?: CustomMachinePreset | null;
  machineStartingResistance?: TypedLoad | null;
  machineAction?: MachineAction | null;
}

const clean = (n: number) => Math.round(n * 1000) / 1000;
/** The nearest stack that does not go over, heaviest plate first. */
function solveSide(target: number, plates: readonly number[]) {
  let left = target;
  const out: number[] = [];
  for (const plate of [...plates].sort((a, b) => b - a)) while (left >= plate - 1e-6) { out.push(plate); left -= plate; }
  return { plates: out, sum: clean(out.reduce((a, b) => a + b, 0)) };
}

export interface ResolvedBar { presetId: BarbellPresetId; bar: TypedLoad; estimated: boolean }
export function resolveBarbell(prefs: LoadingPreferences, opts?: { smith?: boolean }): ResolvedBar {
  if (prefs.barbellPresetId === "custom" && prefs.customBar) return { presetId: "custom", bar: prefs.customBar, estimated: false };
  const id = prefs.barbellPresetId ?? (prefs.unit === "kg" ? "olympic-20kg" : "olympic-45lb");
  const preset = BARBELL_PRESETS.find(p => p.id === id) ?? BARBELL_PRESETS[1];
  return { presetId: preset.id, bar: preset.bar, estimated: preset.estimated || (!!opts?.smith && prefs.barbellPresetId == null) };
}

export interface PlateBreakdown {
  unit: WeightUnit; bar: number; barEstimated: boolean; target: number; perSide: number[]; perSideTotal: number;
  achievedTotal: number; exact: boolean; delta: number; feasible: boolean;
}
export function barbellBreakdown(target: TypedLoad, bar: TypedLoad, plates: readonly number[] = STANDARD_PLATES[target.unit],
  opts?: { barEstimated?: boolean }): PlateBreakdown {
  const unit = target.unit;
  const empty = clean(convert(bar.amount, bar.unit, unit));
  const feasible = target.amount >= empty - 1e-6;
  const side = solveSide(feasible ? (target.amount - empty) / 2 : 0, plates);
  const achievedTotal = clean(empty + 2 * side.sum);
  return { unit, bar: empty, barEstimated: !!opts?.barEstimated, target: target.amount, perSide: side.plates, perSideTotal: side.sum,
    achievedTotal, exact: feasible && Math.abs(achievedTotal - target.amount) < 1e-3, delta: clean(achievedTotal - target.amount), feasible };
}

/** No machine picked yet: plates only, nothing assumed about the sled. */
const ANY_MACHINE: MachinePreset = { id: "any", brand: "custom", brandLabel: "", model: "", loading: "plate-loaded", action: "bilateral",
  startingResistance: { amount: 0, unit: "kg" }, estimated: false };
export function machinePresetFor(prefs: LoadingPreferences): MachinePreset {
  if (prefs.machinePresetId === "custom" && prefs.customMachine) {
    return { ...prefs.customMachine, id: "custom", brand: "custom", stackIncrement: prefs.customMachine.stackIncrement ?? undefined, estimated: false };
  }
  return MACHINE_PRESETS.find(p => p.id === prefs.machinePresetId) ?? ANY_MACHINE;
}

export interface MachineLoadBreakdown {
  presetId: string; brand: MachineBrandId; brandLabel: string; model: string; unit: WeightUnit; action: MachineAction;
  basis: "per-side" | "total"; startingResistance: number; startingResistanceEstimated: boolean; startTotal: number; target: number;
  addedPerSleeve: number[]; addedPerSleeveTotal: number; achievedTotal: number; exact: boolean; delta: number; feasible: boolean;
}
export function machineBreakdown(target: TypedLoad, preset: MachinePreset,
  overrides: { startingResistance?: TypedLoad | null; action?: MachineAction | null; plates?: readonly number[] | null } = {}): MachineLoadBreakdown {
  const unit = target.unit, action = overrides.action ?? preset.action;
  const start = overrides.startingResistance ?? preset.startingResistance;
  const startingResistance = clean(convert(start.amount, start.unit, unit));
  const startTotal = clean(action === "unilateral" ? startingResistance * 2 : startingResistance);
  const feasible = target.amount >= startTotal - 1e-6;
  const side = solveSide(feasible ? (target.amount - startTotal) / 2 : 0, overrides.plates ?? STANDARD_PLATES[unit]);
  const achievedTotal = clean(startTotal + 2 * side.sum);
  return { presetId: preset.id, brand: preset.brand, brandLabel: preset.brandLabel, model: preset.model, unit, action,
    basis: action === "unilateral" ? "per-side" : "total", startingResistance,
    startingResistanceEstimated: overrides.startingResistance ? false : preset.estimated, startTotal, target: target.amount,
    addedPerSleeve: side.plates, addedPerSleeveTotal: side.sum, achievedTotal,
    exact: feasible && Math.abs(achievedTotal - target.amount) < 1e-3, delta: clean(achievedTotal - target.amount), feasible };
}
