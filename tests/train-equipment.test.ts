import { describe, expect, it } from "vitest";
import { exercises } from "../src/lib/train/catalog";
import { CATALOG_EQUIPMENT_CLASS, equipmentClass } from "../src/lib/train/equipment";
import type { EquipmentClass } from "../src/lib/train/equipment";
import type { Exercise } from "../src/lib/train/types";

const ALL_CLASSES: EquipmentClass[] = [
  "barbell",
  "plate-loaded-machine",
  "selectorized-machine",
  "dumbbell",
  "cable",
  "bodyweight",
  "smith",
  "kettlebell",
  "band",
];

const MACHINE_CLASSES: EquipmentClass[] = ["plate-loaded-machine", "selectorized-machine"];

/** A custom lift as storage holds it: unknown id, own equipment and loadKind. */
function customLift(id: string, equipment: Exercise["equipment"], loadKind: Exercise["loadKind"]): Exercise {
  return {
    id,
    name: "Custom lift",
    pattern: "squat",
    primary: ["quads"],
    secondary: [],
    equipment,
    loadKind,
    difficulty: "beginner",
    compound: false,
    cues: [],
    media: null,
  };
}

describe("train equipment classification", () => {
  it("classifies every catalog exercise through the explicit map, with no dead entries", () => {
    const ids = new Set(exercises.map((exercise) => exercise.id));

    for (const exercise of exercises) {
      expect(CATALOG_EQUIPMENT_CLASS[exercise.id], `missing map entry for ${exercise.id}`).toBeDefined();
      expect(equipmentClass(exercise)).toBe(CATALOG_EQUIPMENT_CLASS[exercise.id]);
    }
    for (const id of Object.keys(CATALOG_EQUIPMENT_CLASS)) {
      expect(ids.has(id), `dead map entry for unknown id ${id}`).toBe(true);
    }
  });

  it("never contradicts an exercise's own equipment list", () => {
    for (const exercise of exercises) {
      const cls = equipmentClass(exercise);
      const equipment = exercise.equipment;

      if (equipment.includes("smith-machine")) expect(cls, exercise.id).toBe("smith");
      // A back extension uses a support pad and optional hand-held load.
      if (exercise.id === "back-extension") {
        expect(cls).toBe("bodyweight");
        expect(exercise.loadKind).toBe("bodyweight-plus");
        continue;
      }
      if (equipment.includes("machine")) expect(MACHINE_CLASSES, exercise.id).toContain(cls);

      if (cls === "smith") expect(equipment, exercise.id).toContain("smith-machine");
      if (cls === "barbell") {
        expect(equipment.some((item) => item === "barbell" || item === "ez-bar" || item === "trap-bar"), exercise.id).toBe(true);
      }
      if (cls === "dumbbell") expect(equipment, exercise.id).toContain("dumbbell");
      if (cls === "kettlebell") expect(equipment, exercise.id).toContain("kettlebell");
      if (cls === "cable") expect(equipment, exercise.id).toContain("cable");
      if (cls === "band") expect(equipment, exercise.id).toContain("band");
      if (MACHINE_CLASSES.includes(cls)) expect(equipment, exercise.id).toContain("machine");
      if (cls === "bodyweight") {
        for (const item of equipment) {
          expect(["bodyweight", "bench", "pull-up-bar"], `${exercise.id} equipment ${item}`).toContain(item);
        }
      }
    }
  });

  it("uses all nine equipment classes across the catalog", () => {
    const used = new Set(exercises.map((exercise) => equipmentClass(exercise)));
    for (const cls of ALL_CLASSES) {
      expect(used.has(cls), `class ${cls} unused`).toBe(true);
    }
  });

  it("splits machines into plate-loaded and selectorized, both represented", () => {
    const machines = exercises.filter((exercise) => exercise.equipment.includes("machine") && exercise.loadKind !== "bodyweight-plus");
    expect(machines.length).toBeGreaterThan(0);

    const classes = new Set(machines.map((exercise) => equipmentClass(exercise)));
    expect(classes.has("plate-loaded-machine")).toBe(true);
    expect(classes.has("selectorized-machine")).toBe(true);
    for (const machine of machines) {
      expect(MACHINE_CLASSES, machine.id).toContain(equipmentClass(machine));
    }
  });

  it("derives a class for custom exercises from equipment and loadKind", () => {
    expect(equipmentClass(customLift("custom-a", ["dumbbell"], "dumbbell-pair"))).toBe("dumbbell");
    expect(equipmentClass(customLift("custom-b", ["dumbbell", "bench"], "dumbbell-single"))).toBe("dumbbell");
    expect(equipmentClass(customLift("custom-c", ["barbell", "bench"], "barbell"))).toBe("barbell");
    expect(equipmentClass(customLift("custom-d", ["ez-bar"], "barbell"))).toBe("barbell");
    expect(equipmentClass(customLift("custom-e", ["trap-bar"], "barbell"))).toBe("barbell");
    expect(equipmentClass(customLift("custom-f", ["smith-machine"], "barbell"))).toBe("smith");
    expect(equipmentClass(customLift("custom-g", ["kettlebell"], "dumbbell-single"))).toBe("kettlebell");
    expect(equipmentClass(customLift("custom-h", ["cable"], "machine-stack"))).toBe("cable");
    expect(equipmentClass(customLift("custom-i", ["band"], "bodyweight"))).toBe("band");
    expect(equipmentClass(customLift("custom-j", ["bodyweight"], "bodyweight"))).toBe("bodyweight");
    expect(equipmentClass(customLift("custom-k", ["pull-up-bar"], "bodyweight-plus"))).toBe("bodyweight");
    expect(equipmentClass(customLift("custom-l", ["bench", "bodyweight"], "bodyweight"))).toBe("bodyweight");

    // Machine fallback splits on loadKind: stack-loaded reads selectorized.
    expect(equipmentClass(customLift("custom-m", ["machine"], "machine-stack"))).toBe("selectorized-machine");
    expect(equipmentClass(customLift("custom-n", ["machine"], "bodyweight-plus"))).toBe("plate-loaded-machine");
  });
});
