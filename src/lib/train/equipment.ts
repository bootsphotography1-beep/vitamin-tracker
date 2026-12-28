import type { Exercise } from "./types";

/**
 * Coarse equipment family used for filtering, display, and load-source logic.
 * Finer than Equipment: machines split into plate-loaded and selectorized,
 * and smith machines get their own class because the bar path is fixed.
 * Barbell-family tools (ez-bar, trap-bar, landmine) count as "barbell".
 */
export type EquipmentClass =
  | "barbell"
  | "plate-loaded-machine"
  | "selectorized-machine"
  | "dumbbell"
  | "cable"
  | "bodyweight"
  | "smith"
  | "kettlebell"
  | "band";

/**
 * Explicit class for every catalog exercise id. loadKind stays coarse
 * ("machine-stack" covers both machine types), so the plate-loaded vs
 * selectorized split is recorded here per lift. Ids are stable: never reuse
 * an id for a different exercise, and add a row whenever the catalog grows.
 * Deliberately does not import the catalog, so this module stays usable from
 * any direction without cycles.
 */
export const CATALOG_EQUIPMENT_CLASS: Record<string, EquipmentClass> = {
  /* Barbell family (barbell, ez-bar, trap-bar, landmine). */
  "barbell-back-squat": "barbell",
  "barbell-front-squat": "barbell",
  "barbell-rdl": "barbell",
  "barbell-deadlift": "barbell",
  "sumo-deadlift": "barbell",
  "trap-bar-deadlift": "barbell",
  "good-morning": "barbell",
  "barbell-bench-press": "barbell",
  "incline-barbell-bench-press": "barbell",
  "close-grip-bench-press": "barbell",
  "barbell-overhead-press": "barbell",
  "landmine-press": "barbell",
  "barbell-bent-over-row": "barbell",
  "ez-bar-curl": "barbell",
  "preacher-curl": "barbell",
  "reverse-ez-bar-curl": "barbell",
  "ez-bar-skullcrusher": "barbell",
  "barbell-hip-thrust": "barbell",
  "trap-bar-carry": "barbell",
  "box-squat": "barbell",
  "rack-pull": "barbell",
  "barbell-push-press": "barbell",
  "spider-curl": "barbell",

  /* Plate-loaded machines: load grows by adding plates, no weight stack. */
  "leg-press": "plate-loaded-machine",
  "hack-squat": "plate-loaded-machine",
  "t-bar-row": "plate-loaded-machine",
  "machine-hip-thrust": "plate-loaded-machine",
  "plate-loaded-chest-press": "plate-loaded-machine",
  "plate-loaded-incline-press": "plate-loaded-machine",
  "plate-loaded-row": "plate-loaded-machine",
  "plate-loaded-pulldown": "plate-loaded-machine",
  "plate-loaded-shoulder-press": "plate-loaded-machine",
  "leg-press-calf-raise": "plate-loaded-machine",
  "reverse-hyper": "plate-loaded-machine",

  /* Selectorized machines: load grows by moving a pin in a weight stack. */
  "selectorized-leg-press": "selectorized-machine",
  "machine-chest-press": "selectorized-machine",
  "machine-shoulder-press": "selectorized-machine",
  "chest-supported-machine-row": "selectorized-machine",
  "assisted-pull-up": "selectorized-machine",
  "machine-triceps-dip": "selectorized-machine",
  "seated-leg-curl": "selectorized-machine",
  "lying-leg-curl": "selectorized-machine",
  "hip-adduction": "selectorized-machine",
  "hip-abduction": "selectorized-machine",
  "leg-extension": "selectorized-machine",
  "single-leg-extension": "selectorized-machine",
  "standing-calf-raise": "selectorized-machine",
  "seated-calf-raise": "selectorized-machine",
  "machine-lateral-raise": "selectorized-machine",
  "pec-deck-fly": "selectorized-machine",
  "reverse-pec-deck": "selectorized-machine",
  "assisted-dip": "selectorized-machine",

  /* Dumbbells. */
  "goblet-squat": "dumbbell",
  "dumbbell-rdl": "dumbbell",
  "single-leg-dumbbell-rdl": "dumbbell",
  "bulgarian-split-squat": "dumbbell",
  "walking-lunge": "dumbbell",
  "reverse-lunge": "dumbbell",
  "split-squat": "dumbbell",
  "step-up": "dumbbell",
  "lateral-lunge": "dumbbell",
  "dumbbell-bench-press": "dumbbell",
  "incline-dumbbell-press": "dumbbell",
  "seated-dumbbell-shoulder-press": "dumbbell",
  "arnold-press": "dumbbell",
  "chest-supported-dumbbell-row": "dumbbell",
  "one-arm-dumbbell-row": "dumbbell",
  "dumbbell-bicep-curl": "dumbbell",
  "hammer-curl": "dumbbell",
  "incline-dumbbell-curl": "dumbbell",
  "dumbbell-overhead-triceps-extension": "dumbbell",
  "hip-thrust": "dumbbell",
  "single-leg-dumbbell-calf-raise": "dumbbell",
  "farmers-walk": "dumbbell",
  "dumbbell-lateral-raise": "dumbbell",
  "dumbbell-chest-fly": "dumbbell",
  "dumbbell-floor-press": "dumbbell",
  "renegade-row": "dumbbell",
  "concentration-curl": "dumbbell",
  "dumbbell-triceps-kickback": "dumbbell",
  "dumbbell-standing-calf-raise": "dumbbell",
  "overhead-carry": "dumbbell",
  "front-rack-carry": "dumbbell",
  "dumbbell-rear-delt-fly": "dumbbell",

  /* Cables and pulley stations. */
  "seated-cable-row": "cable",
  "face-pull": "cable",
  "lat-pulldown": "cable",
  "neutral-grip-lat-pulldown": "cable",
  "straight-arm-pulldown": "cable",
  "cable-bicep-curl": "cable",
  "cable-triceps-pushdown": "cable",
  "rope-triceps-pushdown": "cable",
  "overhead-cable-triceps-extension": "cable",
  "cable-pull-through": "cable",
  "cable-crunch": "cable",
  "cable-woodchop": "cable",
  "pallof-press": "cable",
  "cable-lateral-raise": "cable",
  "cable-chest-fly": "cable",
  "cable-glute-kickback": "cable",
  "single-arm-cable-row": "cable",
  "single-arm-lat-pulldown": "cable",
  "standing-cable-leg-curl": "cable",

  /* Bodyweight: floor work, bars, benches, and dip bars with no added implement. */
  "back-extension": "bodyweight",
  "bodyweight-squat": "bodyweight",
  "push-up": "bodyweight",
  "parallel-bar-dip": "bodyweight",
  "inverted-row": "bodyweight",
  "pull-up": "bodyweight",
  "chin-up": "bodyweight",
  "nordic-hamstring-curl": "bodyweight",
  "reverse-nordic": "bodyweight",
  "plank": "bodyweight",
  "hanging-leg-raise": "bodyweight",
  "ab-wheel-rollout": "bodyweight",
  "dead-bug": "bodyweight",
  "copenhagen-plank": "bodyweight",
  "wall-sit": "bodyweight",
  "cossack-squat": "bodyweight",
  "curtsy-lunge": "bodyweight",
  "glute-bridge": "bodyweight",
  "incline-push-up": "bodyweight",
  "close-grip-push-up": "bodyweight",
  "pike-push-up": "bodyweight",
  "bench-dip": "bodyweight",
  "sliding-leg-curl": "bodyweight",
  "sissy-squat": "bodyweight",
  "side-plank": "bodyweight",
  "bird-dog": "bodyweight",
  "hollow-body-hold": "bodyweight",
  "reverse-crunch": "bodyweight",
  "russian-twist": "bodyweight",
  "mountain-climber": "bodyweight",
  "lying-leg-raise": "bodyweight",

  /* Smith machines: fixed bar path on rails. */
  "smith-machine-squat": "smith",
  "smith-machine-incline-press": "smith",
  "smith-machine-rdl": "smith",
  "smith-machine-bench-press": "smith",
  "smith-machine-row": "smith",

  /* Kettlebells. */
  "kettlebell-front-squat": "kettlebell",
  "kettlebell-swing": "kettlebell",
  "kettlebell-overhead-press": "kettlebell",
  "suitcase-carry": "kettlebell",
  "kettlebell-deadlift": "kettlebell",
  "single-arm-kettlebell-row": "kettlebell",

  /* Resistance bands. */
  "banded-leg-curl": "band",
  "banded-pallof-press": "band",
  "band-pull-apart": "band",
  "band-chest-press": "band",
  "seated-band-row": "band",
  "band-bicep-curl": "band",
  "band-triceps-pushdown": "band",
  "band-lateral-raise": "band",
};

/**
 * Class for exercises without an explicit catalog entry (custom lifts).
 * Derived from the equipment list in priority order — smith machine, machine,
 * barbell family, dumbbell, kettlebell, cable, band, then bodyweight — with
 * machines split by loadKind: a stack-loaded custom machine reads as
 * selectorized, anything else as plate-loaded.
 */
function fallbackEquipmentClass(exercise: Exercise): EquipmentClass {
  const equipment = exercise.equipment;
  if (equipment.includes("smith-machine")) return "smith";
  if (equipment.includes("machine")) {
    return exercise.loadKind === "machine-stack" ? "selectorized-machine" : "plate-loaded-machine";
  }
  if (equipment.includes("barbell") || equipment.includes("ez-bar") || equipment.includes("trap-bar")) {
    return "barbell";
  }
  if (equipment.includes("dumbbell")) return "dumbbell";
  if (equipment.includes("kettlebell")) return "kettlebell";
  if (equipment.includes("cable")) return "cable";
  if (equipment.includes("band")) return "band";
  return "bodyweight";
}

/**
 * Equipment class of any exercise: the explicit catalog entry when the id is
 * known, otherwise the deterministic fallback (custom lifts). Always returns
 * a class; never undefined.
 */
export function equipmentClass(exercise: Exercise): EquipmentClass {
  return CATALOG_EQUIPMENT_CLASS[exercise.id] ?? fallbackEquipmentClass(exercise);
}
