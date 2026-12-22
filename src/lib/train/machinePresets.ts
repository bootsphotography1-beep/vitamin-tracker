import type { TypedLoad } from "./types";

/**
 * Machine brand/model presets for Train's loading engine.
 *
 * Manufacturer sources are linked when available. The estimate flag also
 * covers listed values whose per-arm basis isn't explicit. Any profile
 * can be overridden for a particular gym or model year.
 *
 * Semantics:
 * - `action: "unilateral"` (e.g. Hammer Strength ISO-Lateral) means each
 *   side moves independently and `startingResistance` is PER SIDE.
 * - `action: "bilateral"` means one shared movement and
 *   `startingResistance` is the TOTAL rest resistance of the machine.
 * - Plate-loaded machines take plates per sleeve; selectorized machines
 *   use `startingResistance` as the lightest pin and `stackIncrement`
 *   as the per-pin step.
 */

export type MachineBrandId =
  | "hammer-strength"
  | "cybex"
  | "life-fitness"
  | "nautilus"
  | "panatta"
  | "prime"
  | "technogym"
  | "arsenal"
  | "rogers"
  | "custom";

export type MachineAction = "unilateral" | "bilateral";
export type MachineLoading = "plate-loaded" | "selectorized";

export interface MachinePreset {
  id: string;
  brand: MachineBrandId;
  brandLabel: string;
  model: string;
  loading: MachineLoading;
  action: MachineAction;
  /** Rest resistance (no plates) or lightest pin. Per side when unilateral. */
  startingResistance: TypedLoad;
  /** Selectorized only: resistance added per pin. */
  stackIncrement?: TypedLoad;
  sourceUrl?: string;
  estimated: boolean;
}

export const MACHINE_BRANDS: readonly { id: MachineBrandId; label: string }[] = [
  { id: "hammer-strength", label: "Hammer Strength" },
  { id: "cybex", label: "Cybex" },
  { id: "life-fitness", label: "Life Fitness" },
  { id: "nautilus", label: "Nautilus" },
  { id: "panatta", label: "Panatta" },
  { id: "prime", label: "Prime Fitness" },
  { id: "technogym", label: "Technogym" },
  { id: "arsenal", label: "Arsenal Strength" },
  { id: "rogers", label: "Rogers Athletic" },
  { id: "custom", label: "Custom" },
];

const lb = (amount: number): TypedLoad => ({ amount, unit: "lb" });
const kg = (amount: number): TypedLoad => ({ amount, unit: "kg" });

export const MACHINE_PRESETS: readonly MachinePreset[] = [
  // Hammer Strength ISO-Lateral: plate-loaded, independent arms (per-side sleeves).
  {
    id: "hs-iso-chest-press",
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "ISO-Lateral Bench Press (Chest)",
    loading: "plate-loaded",
    action: "unilateral",
    startingResistance: lb(7),
    sourceUrl: "https://shop.lifefitness.com/products/hammer-strength-plate-loaded-iso-lateral-bench-press",
    estimated: false,
  },
  {
    id: "hs-iso-incline-press",
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "ISO-Lateral Incline Press",
    loading: "plate-loaded",
    action: "unilateral",
    startingResistance: lb(8),
    sourceUrl: "https://shop.lifefitness.com/products/hammer-strength-plate-loaded-iso-lateral-incline-press",
    estimated: true,
  },
  {
    id: "hs-iso-row",
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "ISO-Lateral Row",
    loading: "plate-loaded",
    action: "unilateral",
    startingResistance: lb(12),
    sourceUrl: "https://shop.lifefitness.com/products/hammer-strength-plate-loaded-iso-lateral-row",
    estimated: false,
  },
  {
    id: "hs-iso-pulldown",
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "ISO-Lateral Front Lat Pulldown",
    loading: "plate-loaded",
    action: "unilateral",
    startingResistance: lb(1),
    sourceUrl: "https://shop.lifefitness.com/products/hammer-strength-plate-loaded-iso-lateral-front-lat-pulldown",
    estimated: true,
  },
  {
    id: "hs-iso-leg-press",
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "ISO-Lateral Leg Press",
    loading: "plate-loaded",
    action: "unilateral",
    startingResistance: lb(40),
    estimated: true,
  },

  {
    id: "hs-linear-leg-press",
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "Linear Leg Press",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(118),
    sourceUrl: "https://shop.lifefitness.com/products/hammer-strength-plate-loaded-linear-leg-press",
    estimated: false,
  },

  // Model-specific starting points. Confirm the label on the machine at your gym.
  ...([
    ["cybex", "Cybex", "45 Degree Leg Press", lb(100), "bilateral"],
    ["life-fitness", "Life Fitness", "Signature Series Plate-Loaded Chest Press", lb(10), "unilateral"],
    ["nautilus", "Nautilus", "Leverage Horizontal Leg Press", lb(45), "bilateral"],
    ["panatta", "Panatta", "Super Inclined Chest Press", kg(5), "unilateral"],
    ["prime", "Prime Fitness", "Plate Loaded Extreme Row", lb(10), "unilateral"],
    ["technogym", "Technogym", "Pure Strength Chest Press", kg(5), "unilateral"],
    ["arsenal", "Arsenal Strength", "Reloaded Hack Squat", lb(90), "bilateral"],
    ["rogers", "Rogers Athletic", "Pendulum Power Squat Pro", lb(45), "bilateral"],
  ] as const).map(([brand, brandLabel, model, startingResistance, action]): MachinePreset => ({
    id: brand + "-" + model.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    brand, brandLabel, model, startingResistance, action, loading: "plate-loaded", estimated: true,
  })),

  // Brand-generic plate-loaded machines (bilateral, total rest resistance).
  {
    id: "cybex-plate-loaded",
    brand: "cybex",
    brandLabel: "Cybex",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(45),
    estimated: true,
  },
  {
    id: "life-fitness-plate-loaded",
    brand: "life-fitness",
    brandLabel: "Life Fitness",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(45),
    estimated: true,
  },
  {
    id: "nautilus-plate-loaded",
    brand: "nautilus",
    brandLabel: "Nautilus",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(40),
    estimated: true,
  },
  {
    id: "panatta-plate-loaded",
    brand: "panatta",
    brandLabel: "Panatta",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: kg(20),
    estimated: true,
  },
  {
    id: "prime-plate-loaded",
    brand: "prime",
    brandLabel: "Prime Fitness",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(45),
    estimated: true,
  },
  {
    id: "technogym-plate-loaded",
    brand: "technogym",
    brandLabel: "Technogym",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: kg(20),
    estimated: true,
  },
  {
    id: "arsenal-plate-loaded",
    brand: "arsenal",
    brandLabel: "Arsenal Strength",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(45),
    estimated: true,
  },
  {
    id: "rogers-plate-loaded",
    brand: "rogers",
    brandLabel: "Rogers Athletic",
    model: "Plate-loaded (generic)",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(45),
    estimated: true,
  },

  // Brand-generic selectorized stacks (startingResistance = lightest pin).
  {
    id: "cybex-selectorized",
    brand: "cybex",
    brandLabel: "Cybex",
    model: "Selectorized stack (generic)",
    loading: "selectorized",
    action: "bilateral",
    startingResistance: lb(10),
    stackIncrement: lb(10),
    estimated: true,
  },
  {
    id: "life-fitness-selectorized",
    brand: "life-fitness",
    brandLabel: "Life Fitness",
    model: "Selectorized stack (generic)",
    loading: "selectorized",
    action: "bilateral",
    startingResistance: lb(10),
    stackIncrement: lb(10),
    estimated: true,
  },
  {
    id: "nautilus-selectorized",
    brand: "nautilus",
    brandLabel: "Nautilus",
    model: "Selectorized stack (generic)",
    loading: "selectorized",
    action: "bilateral",
    startingResistance: lb(10),
    stackIncrement: lb(10),
    estimated: true,
  },
  {
    id: "panatta-selectorized",
    brand: "panatta",
    brandLabel: "Panatta",
    model: "Selectorized stack (generic)",
    loading: "selectorized",
    action: "bilateral",
    startingResistance: kg(5),
    stackIncrement: kg(5),
    estimated: true,
  },
  {
    id: "prime-selectorized",
    brand: "prime",
    brandLabel: "Prime Fitness",
    model: "Selectorized stack (generic)",
    loading: "selectorized",
    action: "bilateral",
    startingResistance: lb(10),
    stackIncrement: lb(10),
    estimated: true,
  },
  {
    id: "technogym-selectorized",
    brand: "technogym",
    brandLabel: "Technogym",
    model: "Selectorized stack (generic)",
    loading: "selectorized",
    action: "bilateral",
    startingResistance: kg(5),
    stackIncrement: kg(5),
    estimated: true,
  },
];

export function findMachinePreset(id: string): MachinePreset | undefined {
  return MACHINE_PRESETS.find((p) => p.id === id);
}
