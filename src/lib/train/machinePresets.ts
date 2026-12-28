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

const brands = {
  "hammer-strength": "Hammer Strength", cybex: "Cybex", "life-fitness": "Life Fitness",
  nautilus: "Nautilus", panatta: "Panatta", prime: "Prime Fitness", technogym: "Technogym",
  arsenal: "Arsenal Strength", rogers: "Rogers Athletic", precor: "Precor", matrix: "Matrix",
  hoist: "HOIST", atlantis: "Atlantis", rogue: "Rogue", "star-trac": "Star Trac", watson: "Watson",
  custom: "Custom",
};
export type MachineBrandId = keyof typeof brands;
export const MACHINE_BRANDS = (Object.keys(brands) as MachineBrandId[]).map(id => ({ id, label: brands[id] }));

// Only compare like movements. A cable station can also power an isolation exercise.
const movements = {
  "leg-press": ["leg-press", "selectorized-leg-press", "leg-press-calf-raise"],
  "hack-squat": ["hack-squat"],
  "chest-press": ["machine-chest-press", "plate-loaded-chest-press"],
  incline: ["plate-loaded-incline-press"],
  shoulder: ["machine-shoulder-press", "plate-loaded-shoulder-press"],
  row: ["plate-loaded-row", "chest-supported-machine-row", "seated-cable-row"],
  pulldown: ["plate-loaded-pulldown", "lat-pulldown", "neutral-grip-lat-pulldown"],
  extension: ["leg-extension", "single-leg-extension"],
  curl: ["seated-leg-curl"], prone: ["lying-leg-curl"],
  adduction: ["hip-adduction"], abduction: ["hip-abduction"],
  fly: ["pec-deck-fly", "reverse-pec-deck"],
  cable: [],
};
type Movement = keyof typeof movements;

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
  movement?: Movement;
  /** Estimated force per unit of added weight, or per unit on the pin scale.
   * Manufacturer links below reference the empty resistance only. */
  factor: number;
  sourceUrl?: string;
  estimated: boolean;
}

const lb = (amount: number): TypedLoad => ({ amount, unit: "lb" });
const kg = (amount: number): TypedLoad => ({ amount, unit: "kg" });

type Maker = Exclude<MachineBrandId, "custom">;
function plate(brand: Maker, movement: Movement, model: string, start: TypedLoad, factor: number,
  action: MachineAction = "bilateral"): MachinePreset {
  return {
    id: brand + "-" + model.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    brand, brandLabel: brands[brand], model, movement, loading: "plate-loaded", action,
    startingResistance: start, factor, estimated: true,
  };
}

// Series-level estimates, not specifications. Different regional stacks and
// model years can use different pins. Keep the physical step in its native unit.
function stack(brand: Maker, movement: Movement, model: string, step: TypedLoad, factor = 1): MachinePreset {
  return { ...plate(brand, movement, model, step, factor), loading: "selectorized", stackIncrement: step };
}

export const MACHINE_PRESETS: readonly MachinePreset[] = [
  // Hammer Strength ISO-Lateral: plate-loaded, independent arms (per-side sleeves).
  {
    id: "hs-iso-chest-press",
    movement: "chest-press", factor: 1,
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
    movement: "incline", factor: 1,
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
    movement: "row", factor: 1,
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
    movement: "pulldown", factor: 1,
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
    movement: "leg-press", factor: 1,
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
    movement: "leg-press", factor: 0.71,
    brand: "hammer-strength",
    brandLabel: "Hammer Strength",
    model: "Linear Leg Press",
    loading: "plate-loaded",
    action: "bilateral",
    startingResistance: lb(118),
    sourceUrl: "https://shop.lifefitness.com/products/hammer-strength-plate-loaded-linear-leg-press",
    estimated: false,
  },

  plate("cybex", "leg-press", "45 Degree Leg Press", lb(100), .71),
  plate("life-fitness", "chest-press", "Signature Series Plate-Loaded Chest Press", lb(10), 1, "unilateral"),
  plate("nautilus", "leg-press", "Leverage Horizontal Leg Press", lb(45), 1),
  plate("panatta", "incline", "Super Inclined Chest Press", kg(5), 1, "unilateral"),
  plate("prime", "row", "Plate Loaded Extreme Row", lb(10), 1, "unilateral"),
  plate("technogym", "chest-press", "Pure Strength Chest Press", kg(5), .9, "unilateral"),
  plate("arsenal", "hack-squat", "Reloaded Hack Squat", lb(90), .71),
  plate("rogers", "hack-squat", "Pendulum Power Squat Pro", lb(45), 1),
  plate("hammer-strength", "shoulder", "ISO-Lateral Shoulder Press", lb(10), 1, "unilateral"),
  plate("hammer-strength", "hack-squat", "Plate Loaded Hack Squat", lb(90), .71),
  plate("technogym", "leg-press", "Pure Strength Leg Press", kg(45), .71),
  plate("technogym", "hack-squat", "Pure Strength Hack Squat", kg(40), .71),
  plate("technogym", "incline", "Pure Strength Incline Chest Press", kg(5), .9, "unilateral"),
  plate("technogym", "shoulder", "Pure Strength Shoulder Press", kg(5), .9, "unilateral"),
  plate("technogym", "row", "Pure Strength Low Row", kg(5), .9, "unilateral"),
  plate("technogym", "pulldown", "Pure Strength Pulldown", kg(5), .9, "unilateral"),
  plate("nautilus", "chest-press", "Leverage Chest Press", lb(10), 1, "unilateral"),
  plate("nautilus", "incline", "Leverage Incline Press", lb(10), 1, "unilateral"),
  plate("nautilus", "shoulder", "Leverage Shoulder Press", lb(10), 1, "unilateral"),
  plate("nautilus", "row", "Leverage Row", lb(10), 1, "unilateral"),
  plate("nautilus", "pulldown", "Leverage Lat Pulldown", lb(10), 1, "unilateral"),
  plate("nautilus", "hack-squat", "Leverage Hack Squat", lb(90), .71),
  plate("panatta", "leg-press", "Leg Press 45°", kg(45), .71),
  plate("panatta", "hack-squat", "Super Hack Squat", kg(40), .71),
  plate("panatta", "chest-press", "Super Horizontal Bench Press", kg(5), 1, "unilateral"),
  plate("arsenal", "leg-press", "Reloaded Leg Press", lb(100), .71),
  plate("arsenal", "chest-press", "Reloaded Chest Press", lb(10), 1, "unilateral"),
  plate("atlantis", "leg-press", "40 Degree Leg Press", lb(100), .64),
  plate("atlantis", "hack-squat", "Hack Squat", lb(90), .71),
  plate("watson", "leg-press", "Animal Leg Press", kg(40), .71),
  plate("watson", "hack-squat", "Animal Hack Squat", kg(40), .71),
  plate("precor", "leg-press", "Discovery Angled Leg Press", lb(100), .71),
  plate("matrix", "leg-press", "Magnum 45° Leg Press", lb(100), .71),
  plate("prime", "chest-press", "Plate Loaded Chest Press", lb(10), 1, "unilateral"),

  ...([
    ["technogym", "Selection", kg(5)], ["nautilus", "Inspiration", lb(10)],
    ["life-fitness", "Insignia", lb(10)], ["matrix", "Versa", lb(10)],
    ["precor", "Discovery", lb(10)], ["cybex", "Eagle", lb(10)],
  ] as const).flatMap(([brand, series, step]) => [
    stack(brand, "chest-press", series + " Chest Press", step),
    stack(brand, "shoulder", series + " Shoulder Press", step),
    stack(brand, "row", series + " Seated Row", step),
    stack(brand, "pulldown", series + " Lat Pulldown", step),
    stack(brand, "leg-press", series + " Leg Press", step),
    stack(brand, "extension", series + " Leg Extension", step),
    stack(brand, "curl", series + " Seated Leg Curl", step),
    stack(brand, "prone", series + " Prone Leg Curl", step),
    stack(brand, "adduction", series + " Hip Adductor", step),
    stack(brand, "abduction", series + " Hip Abductor", step),
    stack(brand, "fly", series + " Pec Fly / Rear Delt", step),
  ]),
  stack("hoist", "chest-press", "ROC-IT Chest Press", lb(10)),
  stack("hoist", "row", "ROC-IT Seated Mid Row", lb(10)),
  stack("hoist", "extension", "ROC-IT Leg Extension", lb(10)),
  stack("star-trac", "chest-press", "Impact Chest Press", lb(10)),
  stack("star-trac", "curl", "Impact Seated Leg Curl", lb(10)),
  stack("star-trac", "extension", "Impact Leg Extension", lb(10)),
  stack("rogue", "pulldown", "Monster Lat Pulldown", lb(10)),
  stack("rogue", "row", "Monster Low Row", lb(10)),
  stack("rogue", "cable", "Functional Trainer", lb(10), .5),
  stack("technogym", "cable", "Kinesis One", kg(5), .5),
  stack("nautilus", "cable", "Freedom Trainer", lb(10), .5),
  stack("life-fitness", "cable", "Signature Dual Adjustable Pulley", lb(10), .25),
  stack("matrix", "cable", "Functional Trainer", lb(10), .5),
  stack("precor", "cable", "FTS Glide", lb(10), .5),
  stack("prime", "cable", "Functional Trainer", lb(10), .5),

  // Keep previous generic IDs readable for saved preferences and custom lifts.
  ...MACHINE_BRANDS.flatMap(({ id, label }): MachinePreset[] => {
    if (id === "custom") return [];
    const metric = id === "panatta" || id === "technogym";
    const step = metric ? kg(5) : lb(10);
    const common = { brand: id, brandLabel: label, factor: 1, estimated: true } as const;
    return [
      { ...common, id: id + "-plate-loaded", model: "Plate-loaded (generic)", loading: "plate-loaded",
        action: "bilateral", startingResistance: metric ? kg(20) : lb(id === "nautilus" ? 40 : 45) },
      { ...common, id: id + "-selectorized", model: "Selectorized stack (generic)", loading: "selectorized",
        action: "bilateral", startingResistance: step, stackIncrement: step },
    ];
  }),
];

export function machinesForExercise(id: string, cable = false): MachinePreset[] {
  const movement = (Object.keys(movements) as Movement[]).find(key => (movements[key] as string[]).includes(id));
  if (!movement && !cable) return MACHINE_PRESETS.filter(p => !p.movement);
  return MACHINE_PRESETS.filter(p => (movement && p.movement === movement) || (cable && p.movement === "cable"));
}

export function findMachinePreset(id: string): MachinePreset | undefined {
  return MACHINE_PRESETS.find((p) => p.id === id);
}
