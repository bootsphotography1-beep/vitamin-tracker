import { convert as convertAmount } from "./units";
export { convertAmount };
import type { EquipmentClass } from "./equipment";
import type { TypedLoad, WeightUnit } from "./types";
import {
  findMachinePreset,
  type MachineAction,
  type MachineBrandId,
  type MachineLoading,
  type MachinePreset,
} from "./machinePresets";

export type {
  MachineAction,
  MachineBrandId,
  MachineLoading,
  MachinePreset,
} from "./machinePresets";

/**
 * Equipment-aware loading math for Train. Pure functions, no I/O, clean-room.
 *
 * Rules:
 * - Barbell and smith loads are bar + plates per side. The per-side plate
 *   list is solved with a reachability DP over the available denominations,
 *   so the result is the NEAREST achievable load (above or below target),
 *   ties broken toward the lower load. `exact` reports a perfect match.
 * - Plate-loaded machines add plates per sleeve on top of an explicitly
 *   estimated starting resistance (see machinePresets.ts). Unilateral
 *   machines carry that start per side; bilateral machines as a total.
 * - Selectorized stacks, cables, dumbbells and kettlebells use increment
 *   helpers only. They never see bar math.
 * - All inputs/outputs are plain serializable data (TypedLoad, arrays,
 *   strings, booleans) so LoadingPreferences can be persisted as JSON.
 *
 * Assumptions:
 * - Unlimited supply of each denomination unless a barbell inventory is given.
 * - `plates` denominations are always expressed in the target's unit.
 * - A machine target is the combined load across both arms or the sled.
 *   for dumbbells the target is per hand and `pairTotal` is reported.
 */

const EPS = 1e-9;

/** Float-noise removal: round to a 1e-6 grid. */
function clean(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/* ── Barbell presets ──────────────────────────────────────────────────── */

export type BarbellPresetId =
  | "olympic-45lb"
  | "olympic-20kg"
  | "olympic-35lb"
  | "olympic-15kg"
  | "ez-curl"
  | "trap-bar"
  | "custom";

export interface BarbellPreset {
  id: Exclude<BarbellPresetId, "custom">;
  label: string;
  /** Empty-bar weight as manufactured. */
  bar: TypedLoad;
  /** True when the weight is an estimate, not a spec (EZ, trap bars). */
  estimated: boolean;
}

export const BARBELL_PRESETS: readonly BarbellPreset[] = [
  { id: "olympic-45lb", label: "Olympic bar · 45 lb", bar: { amount: 45, unit: "lb" }, estimated: false },
  { id: "olympic-20kg", label: "Olympic bar · 20 kg", bar: { amount: 20, unit: "kg" }, estimated: false },
  { id: "olympic-35lb", label: "Olympic bar · 35 lb", bar: { amount: 35, unit: "lb" }, estimated: false },
  { id: "olympic-15kg", label: "Olympic bar · 15 kg", bar: { amount: 15, unit: "kg" }, estimated: false },
  { id: "ez-curl", label: "EZ curl bar · est. 25 lb", bar: { amount: 25, unit: "lb" }, estimated: true },
  { id: "trap-bar", label: "Trap (hex) bar · est. 45 lb", bar: { amount: 45, unit: "lb" }, estimated: true },
];

export function defaultBarbellPresetId(unit: WeightUnit): BarbellPresetId {
  return unit === "kg" ? "olympic-20kg" : "olympic-45lb";
}

/** Standard per-side plate denominations by unit, descending. */
export const STANDARD_PLATES: Record<WeightUnit, readonly number[]> = {
  lb: [45, 35, 25, 10, 5, 2.5],
  kg: [25, 20, 15, 10, 5, 2.5, 1.25],
};

/* ── Per-side plate solving ───────────────────────────────────────────── */

interface SideSolution {
  /** Plates on one side, descending. */
  plates: number[];
  sum: number;
}

/** A finite rack lists each owned pair once. Work light to heavy so a new
 * combination for the same sum always favors the heaviest available plate. */
function solveInventory(target: number, inventory: readonly number[]): SideSolution {
  const wanted = target * 1000;
  const pairs = inventory.filter(p => Number.isFinite(p) && p >= 0.001 && p <= 1000)
    .map(p => Math.round(p * 1000)).sort((a, b) => a - b);
  const reachable = new Map<number, number[]>([[0, []]]);
  let best = 0;
  for (const plate of pairs) {
    // Snapshot before adding this pair so it cannot be used twice.
    for (const [sum, taken] of [...reachable]) {
      if (sum >= wanted) continue;
      const next = sum + plate;
      reachable.set(next, [plate / 1000, ...taken]);
      const diff = Math.abs(next - wanted) - Math.abs(best - wanted);
      if (diff < -EPS || (Math.abs(diff) <= EPS && next < best)) best = next;
    }
  }
  return { plates: reachable.get(best)!, sum: best / 1000 };
}

/** Minimize distance first (lighter on ties), then apply the rack preference. Integer
 * thousandths support fractional plates. Reduce by their common divisor
 * so ordinary racks only need a few hundred entries. */
function solveSide(target: number, plates: readonly number[], prefer: "heaviest" | "fewest" = "fewest"): SideSolution {
  const denoms = [...new Set(plates.filter(p => Number.isFinite(p) && p >= 0.001 && p <= 1000)
    .map(p => Math.round(p * 1000)))].sort((a, b) => b - a);
  if (target <= EPS || !denoms.length) return { plates: [], sum: 0 };
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
  const step = denoms.reduce(gcd);
  const scaled = denoms.map(d => d / step);
  const wanted = target * 1000 / step;
  const limit = Math.ceil(wanted) + scaled[scaled.length - 1];
  if (!Number.isFinite(limit) || limit > 2_000_000) throw new RangeError("Load exceeds plate calculator range");
  const count = new Int32Array(limit + 1).fill(limit + 1);
  const last = new Int32Array(limit + 1);
  count[0] = 0;
  let best = 0;
  for (let sum = 1; sum <= limit; sum++) {
    for (const plate of scaled) {
      if (sum >= plate && count[sum - plate] + 1 < count[sum]) {
        count[sum] = count[sum - plate] + 1;
        last[sum] = plate;
        // Descending order makes the first reachable remainder the greedy choice.
        if (prefer === "heaviest") break;
      }
    }
    if (last[sum] && Math.abs(sum - wanted) + EPS < Math.abs(best - wanted)) best = sum;
    if (best >= wanted) break;
  }
  const taken: number[] = [];
  for (let sum = best; sum > 0; sum -= last[sum]) taken.push(last[sum] * step / 1000);
  return { plates: taken, sum: best * step / 1000 };
}

export interface PlateBreakdown {
  unit: WeightUnit;
  /** Empty-bar weight in `unit`. */
  bar: number;
  barEstimated: boolean;
  /** Requested total in `unit`. */
  target: number;
  /** Plates on each side, descending. */
  perSide: number[];
  perSideTotal: number;
  /** bar + 2 × perSideTotal. */
  achievedTotal: number;
  exact: boolean;
  /** achievedTotal − target (0 when exact). */
  delta: number;
  /** False when the target is under the empty bar. */
  feasible: boolean;
}

/**
 * Bar + per-side plates for a target total. `plates` are per-side
 * denominations in the target's unit; defaults to STANDARD_PLATES.
 */
export function barbellBreakdown(
  target: TypedLoad,
  bar: TypedLoad,
  plates?: readonly number[],
  opts?: { barEstimated?: boolean; plateInventory?: readonly number[] | null },
): PlateBreakdown {
  const unit = target.unit;
  const barAmount = convertAmount(bar.amount, bar.unit, unit);
  // undefined → standard rack; an explicit list (even empty) is honored.
  const denoms = plates === undefined ? STANDARD_PLATES[unit] : plates;
  const t = clean(target.amount);
  const barClean = clean(barAmount);

  if (target.amount < barAmount - EPS) {
    return {
      unit,
      bar: barClean,
      barEstimated: opts?.barEstimated ?? false,
      target: t,
      perSide: [],
      perSideTotal: 0,
      achievedTotal: barClean,
      exact: false,
      delta: clean(barClean - t),
      feasible: false,
    };
  }

  const perSide = (target.amount - barAmount) / 2;
  const side = opts?.plateInventory != null
    ? solveInventory(perSide, opts.plateInventory)
    : solveSide(perSide, denoms, plates === undefined ? "heaviest" : "fewest");
  const achieved = clean(barAmount + 2 * side.sum);
  return {
    unit,
    bar: barClean,
    barEstimated: opts?.barEstimated ?? false,
    target: t,
    perSide: side.plates,
    perSideTotal: side.sum,
    achievedTotal: achieved,
    exact: achieved === t,
    delta: clean(achieved - t),
    feasible: true,
  };
}

/* ── Plate-loaded machine breakdown ───────────────────────────────────── */

export interface MachineLoadBreakdown {
  presetId: string;
  brand: MachineBrandId;
  brandLabel: string;
  model: string;
  unit: WeightUnit;
  action: MachineAction;
  /** What startingResistance refers to: per side (unilateral) or total. */
  basis: "per-side" | "total";
  /** Rest resistance in `unit`, in `basis` terms. */
  startingResistance: number;
  startingResistanceEstimated: boolean;
  /** Total rest resistance in `unit` (2 × start when per-side). */
  startTotal: number;
  target: number;
  /** Plates added per sleeve, descending. */
  addedPerSleeve: number[];
  sleeves: 1 | 2;
  addedPerSleeveTotal: number;
  achievedTotal: number;
  exact: boolean;
  delta: number;
  /** False when the target is under the machine's rest resistance. */
  feasible: boolean;
}

export interface MachineOverrides {
  startingResistance?: TypedLoad | null;
  action?: MachineAction | null;
  /** One for a single loading horn or one independent arm. Default is a symmetric pair. */
  sleeves?: 1 | 2;
  plates?: readonly number[] | null;
}

/**
 * Plates per sleeve for a plate-loaded machine. The target is the total
 * logged load. Overriding `action` reinterprets the starting resistance
 * under the new basis (per-side ↔ total); pair it with
 * `startingResistance` when the true empty weight is known.
 */
export function machineBreakdown(
  target: TypedLoad,
  preset: MachinePreset,
  overrides: MachineOverrides = {},
): MachineLoadBreakdown {
  const unit = target.unit;
  const action = overrides.action ?? preset.action;
  const basis: "per-side" | "total" = action === "unilateral" ? "per-side" : "total";
  const startRaw = overrides.startingResistance ?? preset.startingResistance;
  const startEstimated = overrides.startingResistance ? false : preset.estimated;
  const start = convertAmount(startRaw.amount, startRaw.unit, unit);
  const sleeves = overrides.sleeves ?? 2;
  const startTotal = basis === "per-side" ? sleeves * start : start;
  const denoms =
    overrides.plates === undefined || overrides.plates === null
      ? STANDARD_PLATES[unit]
      : overrides.plates;
  const t = clean(target.amount);

  const base = {
    presetId: preset.id,
    sleeves,
    brand: preset.brand,
    brandLabel: preset.brandLabel,
    model: preset.model,
    unit,
    action,
    basis,
    startingResistance: clean(start),
    startingResistanceEstimated: startEstimated,
    startTotal: clean(startTotal),
    target: t,
  };

  if (target.amount < startTotal - EPS) {
    const achieved = clean(startTotal);
    return {
      ...base,
      addedPerSleeve: [],
      addedPerSleeveTotal: 0,
      achievedTotal: achieved,
      exact: false,
      delta: clean(achieved - t),
      feasible: false,
    };
  }

  const side = solveSide((target.amount - startTotal) / sleeves, denoms);
  const achieved = clean(startTotal + sleeves * side.sum);
  return {
    ...base,
    addedPerSleeve: side.plates,
    addedPerSleeveTotal: side.sum,
    achievedTotal: achieved,
    exact: achieved === t,
    delta: clean(achieved - t),
    feasible: true,
  };
}

/* ── Selectorized / cable stack increments (never bar math) ───────────── */

export interface StackSpec {
  /** Resistance added per pin. */
  increment: TypedLoad;
  /** Lightest selectable load; default 0. */
  min?: TypedLoad | null;
  /** Heaviest selectable load; default unbounded. */
  max?: TypedLoad | null;
}

export interface StackBreakdown {
  unit: WeightUnit;
  target: number;
  increment: number;
  min: number;
  max: number | null;
  /** Increments above `min`. */
  steps: number;
  achievedTotal: number;
  exact: boolean;
  delta: number;
  /** True when the target fell outside [min, max] and was clamped. */
  clamped: boolean;
}

/** Nearest pin setting on a selectorized stack or cable. Ties break low. */
export function stackBreakdown(target: TypedLoad, spec: StackSpec): StackBreakdown {
  const unit = target.unit;
  const inc = convertAmount(spec.increment.amount, spec.increment.unit, unit);
  const min = spec.min ? convertAmount(spec.min.amount, spec.min.unit, unit) : 0;
  const max = spec.max ? convertAmount(spec.max.amount, spec.max.unit, unit) : null;
  const t = target.amount;

  if (!Number.isFinite(inc) || inc <= 0 || (max !== null && max < min)) throw new RangeError("Invalid stack settings");
  const requestedSteps = Math.max(0, Math.ceil((t - min) / inc - 0.5 - EPS));
  const maxSteps = max === null ? Infinity : Math.floor((max - min) / inc + EPS);
  const steps = Math.min(requestedSteps, maxSteps);
  const achieved = min + steps * inc;
  const clamped = t < min - EPS || (max !== null && t > max + EPS) || requestedSteps > maxSteps;

  const a = clean(achieved);
  const tc = clean(t);
  return {
    unit,
    target: tc,
    increment: clean(inc),
    min: clean(min),
    max: max === null ? null : clean(max),
    steps,
    achievedTotal: a,
    exact: a === tc,
    delta: clean(a - tc),
    clamped,
  };
}

/* ── Dumbbell pair and single-bell increments (never bar math) ────────── */

export interface DumbbellBreakdown {
  unit: WeightUnit;
  /** Requested load per hand in `unit`. */
  targetPerHand: number;
  increment: number;
  /** Nearest achievable per-hand load. */
  perHand: number;
  /** 2 × perHand. */
  pairTotal: number;
  exact: boolean;
  deltaPerHand: number;
}

/** Nearest dumbbell per hand from a fixed increment; ties break low. */
export function dumbbellPairBreakdown(targetPerHand: TypedLoad, increment: TypedLoad): DumbbellBreakdown {
  const { unit, target, increment: step, achieved, exact, delta } = nearestIncrementLoad(targetPerHand, increment);
  return { unit, targetPerHand: target, increment: step, perHand: achieved, pairTotal: clean(2 * achieved), exact, deltaPerHand: delta };
}

export interface IncrementBreakdown {
  unit: WeightUnit;
  target: number;
  increment: number;
  achieved: number;
  exact: boolean;
  delta: number;
}

/** Nearest single-bell load (kettlebell) from a fixed increment. */
export function nearestIncrementLoad(target: TypedLoad, increment: TypedLoad): IncrementBreakdown {
  const pin = stackBreakdown(target, { increment });
  return { unit: pin.unit, target: pin.target, increment: pin.increment, achieved: pin.achievedTotal, exact: pin.exact, delta: pin.delta };
}

export interface CustomMachinePreset {
  brandLabel: string;
  model: string;
  loading: MachineLoading;
  action: MachineAction;
  startingResistance: TypedLoad;
  stackIncrement?: TypedLoad | null;
}

export interface MachineCalibration {
  /** Positive means the same setting feels heavier at this gym. */
  percent: number;
  start?: TypedLoad | null;
  action?: MachineAction | null;
  increment?: TypedLoad | null;
  min?: TypedLoad | null;
  max?: TypedLoad | null;
}

/**
 * Per-exercise loading settings. Plain JSON-serializable data; the caller
 * owns persistence. Every field is optional except `unit`; null and
 * undefined both mean "inherit the default/preset".
 */
export interface LoadingPreferences {
  /** Saved independently for each [preset, gym] in this exercise. */
  machineProfiles?: Record<string, MachineCalibration>;
  machineGyms?: Record<string, string>;
  /** Unit all loading math is done in. */
  unit: WeightUnit;
  /** Barbell/smith bar choice; defaults to 20 kg / 45 lb by unit. */
  barbellPresetId?: BarbellPresetId | null;
  /** Empty-bar weight when barbellPresetId is "custom" (also smith bars). */
  customBar?: TypedLoad | null;
  /** Per-side plate denominations in `unit`; defaults to STANDARD_PLATES. */
  plates?: number[] | null;
  /** Barbell/smith only. One weight per owned pair in `unit`, overriding unlimited denominations. */
  plateInventory?: number[] | null;
  /** Machine preset id from MACHINE_PRESETS, or "custom". */
  machinePresetId?: string | null;
  /** Custom machine definition when machinePresetId is "custom". */
  customMachine?: CustomMachinePreset | null;
  /** Overrides the preset's estimated starting resistance. */
  machineStartingResistance?: TypedLoad | null;
  /** Overrides unilateral vs bilateral (reinterpreted basis). */
  machineAction?: MachineAction | null;
  machineSleeves?: 1 | 2;
  /** Selectorized/cable stack increment override. */
  stackIncrement?: TypedLoad | null;
  stackMin?: TypedLoad | null;
  stackMax?: TypedLoad | null;
  /** Dumbbell per-hand increment; default 5 lb / 2 kg. */
  dumbbellIncrement?: TypedLoad | null;
  /** Kettlebell increment; default 8 lb / 4 kg. */
  kettlebellIncrement?: TypedLoad | null;
}

/* ── Resolution helpers ───────────────────────────────────────────────── */

export interface ResolvedBar {
  presetId: BarbellPresetId;
  bar: TypedLoad;
  estimated: boolean;
}

/** Resolve the bar for barbell/smith prefs. An unconfigured smith bar is
 *  always flagged estimated: smith bar weights vary far more than Olympic
 *  bars, so the 45 lb / 20 kg default is a guess until configured. */
export function resolveBarbell(prefs: LoadingPreferences, opts?: { smith?: boolean }): ResolvedBar {
  const fallbackId = defaultBarbellPresetId(prefs.unit);
  const fallback = BARBELL_PRESETS.find((p) => p.id === fallbackId) ?? BARBELL_PRESETS[0];
  const configured = prefs.barbellPresetId != null || prefs.customBar != null;
  const presetId = prefs.barbellPresetId ?? fallbackId;

  if (presetId === "custom") {
    if (prefs.customBar) return { presetId, bar: prefs.customBar, estimated: false };
    return { presetId, bar: fallback.bar, estimated: true };
  }
  const preset = BARBELL_PRESETS.find((p) => p.id === presetId) ?? fallback;
  const smithUnconfigured = opts?.smith === true && !configured;
  return { presetId: preset.id, bar: preset.bar, estimated: preset.estimated || smithUnconfigured };
}

/** Resolve the machine preset for prefs, falling back to a generic
 *  estimated plate-loaded machine when nothing is configured. */
export function machinePresetFor(prefs: LoadingPreferences): MachinePreset {
  const id = prefs.machinePresetId ?? null;
  if (id === "custom" && prefs.customMachine) {
    const c = prefs.customMachine;
    return {
      id: "custom",
      brand: "custom", factor: 1,
      brandLabel: c.brandLabel || "Custom",
      model: c.model || "Custom machine",
      loading: c.loading,
      action: c.action,
      startingResistance: c.startingResistance,
      stackIncrement: c.stackIncrement ?? undefined,
      estimated: false,
    };
  }
  if (id) {
    const found = findMachinePreset(id);
    if (found) return found;
  }
  return {
    id: "generic-plate-loaded",
    brand: "custom", factor: 1,
    brandLabel: "Generic",
    model: "Plate-loaded machine (estimated)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: prefs.unit === "kg" ? { amount: 20, unit: "kg" } : { amount: 45, unit: "lb" },
    estimated: true,
  };
}

function defaultStackIncrement(unit: WeightUnit): TypedLoad {
  return unit === "kg" ? { amount: 5, unit } : { amount: 10, unit };
}

function defaultDumbbellIncrement(unit: WeightUnit): TypedLoad {
  return unit === "kg" ? { amount: 2, unit } : { amount: 5, unit };
}

function defaultKettlebellIncrement(unit: WeightUnit): TypedLoad {
  return unit === "kg" ? { amount: 4, unit } : { amount: 8, unit };
}

/* ── Dispatch ─────────────────────────────────────────────────────────── */

export type LoadPlan =
  | { kind: "barbell"; equipment: "barbell" | "smith"; breakdown: PlateBreakdown }
  | { kind: "plate-loaded-machine"; breakdown: MachineLoadBreakdown }
  | { kind: "selectorized-machine"; presetId: string; breakdown: StackBreakdown }
  | { kind: "cable-stack"; breakdown: StackBreakdown }
  | { kind: "dumbbell-single"; breakdown: IncrementBreakdown }
  | { kind: "dumbbell-pair"; breakdown: DumbbellBreakdown }
  | { kind: "kettlebell"; breakdown: IncrementBreakdown }
  | { kind: "bodyweight"; addedLoad: TypedLoad }
  | { kind: "band"; note: string }
  | { kind: "unsupported"; equipment: EquipmentClass };

/**
 * Route a target load through the right equipment math. The target is
 * normalized into prefs.unit first; every breakdown is expressed in it.
 */
export function planLoad(equipment: EquipmentClass, target: TypedLoad, prefs: LoadingPreferences): LoadPlan {
  const unit = prefs.unit;
  const t: TypedLoad = { amount: convertAmount(target.amount, target.unit, unit), unit };

  switch (equipment) {
    case "barbell":
    case "smith": {
      const resolved = resolveBarbell(prefs, { smith: equipment === "smith" });
      const breakdown = barbellBreakdown(t, resolved.bar, prefs.plates ?? undefined, {
        barEstimated: resolved.estimated,
        plateInventory: prefs.plateInventory,
      });
      return { kind: "barbell", equipment, breakdown };
    }
    case "plate-loaded-machine": {
      const preset = machinePresetFor(prefs);
      if (preset.loading === "selectorized") {
        const breakdown = stackBreakdown(t, {
          increment: prefs.stackIncrement ?? preset.stackIncrement ?? defaultStackIncrement(unit),
          min: prefs.stackMin ?? preset.startingResistance,
          max: prefs.stackMax ?? null,
        });
        return { kind: "selectorized-machine", presetId: preset.id, breakdown };
      }
      const breakdown = machineBreakdown(t, preset, {
        startingResistance: prefs.machineStartingResistance,
        action: prefs.machineAction,
        sleeves: prefs.machineSleeves,
        plates: prefs.plates,
      });
      return { kind: "plate-loaded-machine", breakdown };
    }
    case "selectorized-machine": {
      const preset = machinePresetFor(prefs);
      const breakdown = stackBreakdown(t, {
        increment: prefs.stackIncrement ?? preset.stackIncrement ?? defaultStackIncrement(unit),
        min: prefs.stackMin ?? (preset.loading === "selectorized" ? preset.startingResistance : null),
        max: prefs.stackMax ?? null,
      });
      return { kind: "selectorized-machine", presetId: preset.id, breakdown };
    }
    case "cable": {
      const breakdown = stackBreakdown(t, {
        increment: prefs.stackIncrement ?? defaultStackIncrement(unit),
        min: prefs.stackMin ?? null,
        max: prefs.stackMax ?? null,
      });
      return { kind: "cable-stack", breakdown };
    }
    case "dumbbell": {
      const breakdown = dumbbellPairBreakdown(t, prefs.dumbbellIncrement ?? defaultDumbbellIncrement(unit));
      return { kind: "dumbbell-pair", breakdown };
    }
    case "kettlebell": {
      const breakdown = nearestIncrementLoad(t, prefs.kettlebellIncrement ?? defaultKettlebellIncrement(unit));
      return { kind: "kettlebell", breakdown };
    }
    case "bodyweight":
      return { kind: "bodyweight", addedLoad: t };
    case "band":
      return {
        kind: "band",
        note: "Log the rated resistance of the band.",
      };
    default:
      return { kind: "unsupported", equipment };
  }
}
