import { describe, expect, it } from "vitest";
import { exercises, programs } from "../src/lib/train/catalog";
import type {
  Difficulty,
  Equipment,
  LoadKind,
  MovementPattern,
  MuscleGroup,
} from "../src/lib/train/types";

const ALL_MUSCLE_GROUPS: MuscleGroup[] = [
  "chest",
  "upper-back",
  "lats",
  "shoulders",
  "rear-delts",
  "biceps",
  "triceps",
  "forearms",
  "quads",
  "hamstrings",
  "glutes",
  "calves",
  "adductors",
  "core",
];

const ALL_MOVEMENT_PATTERNS: MovementPattern[] = [
  "squat",
  "hinge",
  "lunge",
  "horizontal-push",
  "vertical-push",
  "horizontal-pull",
  "vertical-pull",
  "elbow-flexion",
  "elbow-extension",
  "knee-flexion",
  "knee-extension",
  "hip-extension",
  "calf-raise",
  "carry",
  "core-anti-extension",
  "core-rotation",
  "lateral-raise",
  "fly",
];

const ALL_EQUIPMENT: Equipment[] = [
  "barbell",
  "dumbbell",
  "kettlebell",
  "cable",
  "machine",
  "smith-machine",
  "ez-bar",
  "trap-bar",
  "bench",
  "pull-up-bar",
  "band",
  "bodyweight",
];

const ALL_LOAD_KINDS: LoadKind[] = [
  "barbell",
  "dumbbell-pair",
  "dumbbell-single",
  "machine-stack",
  "bodyweight",
  "bodyweight-plus",
];

const ALL_DIFFICULTIES: Difficulty[] = ["beginner", "intermediate", "advanced"];

describe("train exercise catalogue", () => {
  it("bundles roughly 100 unique lifts with required stable ids and null media", () => {
    expect(exercises.length).toBeGreaterThanOrEqual(90);
    expect(exercises.length).toBeLessThanOrEqual(115);

    const ids = new Set<string>();
    const names = new Set<string>();

    for (const exercise of exercises) {
      expect(exercise.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(ids.has(exercise.id)).toBe(false);
      ids.add(exercise.id);

      expect(exercise.name.trim().length).toBeGreaterThan(0);
      expect(names.has(exercise.name)).toBe(false);
      names.add(exercise.name);

      expect(exercise.media).toBeNull();
    }

    expect(ids.has("leg-press")).toBe(true);
    expect(ids.has("machine-chest-press")).toBe(true);
    expect(ids.has("dumbbell-rdl")).toBe(true);
    expect(ids.has("barbell-back-squat")).toBe(true);
  });

  it("assigns valid muscles, equipment, and specific sentence-case cues to every exercise", () => {
    const allCueTexts = new Set<string>();

    for (const exercise of exercises) {
      expect(exercise.primary.length).toBeGreaterThan(0);
      expect(new Set(exercise.primary).size).toBe(exercise.primary.length);
      expect(new Set(exercise.secondary).size).toBe(exercise.secondary.length);

      for (const muscle of exercise.secondary) {
        expect(exercise.primary).not.toContain(muscle);
      }

      expect(exercise.equipment.length).toBeGreaterThan(0);
      expect(new Set(exercise.equipment).size).toBe(exercise.equipment.length);

      expect(exercise.cues.length).toBeGreaterThanOrEqual(2);
      for (const cue of exercise.cues) {
        expect(cue.trim()).toBe(cue);
        expect(cue.length).toBeGreaterThanOrEqual(25);
        expect(cue).toMatch(/^[A-Z0-9].*\.$/);
        expect(allCueTexts.has(cue)).toBe(false);
        allCueTexts.add(cue);
      }
    }
  });

  it("covers all movement patterns, muscle groups, equipment, load kinds, and difficulties", () => {
    const patternCounts = new Map<MovementPattern, number>();
    const primaryMuscles = new Set<MuscleGroup>();
    const equipmentSet = new Set<Equipment>();
    const loadKindSet = new Set<LoadKind>();
    const difficultySet = new Set<Difficulty>();

    for (const exercise of exercises) {
      patternCounts.set(exercise.pattern, (patternCounts.get(exercise.pattern) ?? 0) + 1);
      for (const muscle of exercise.primary) {
        primaryMuscles.add(muscle);
      }
      for (const item of exercise.equipment) {
        equipmentSet.add(item);
      }
      loadKindSet.add(exercise.loadKind);
      difficultySet.add(exercise.difficulty);
    }

    for (const pattern of ALL_MOVEMENT_PATTERNS) {
      expect(patternCounts.get(pattern) ?? 0).toBeGreaterThanOrEqual(3);
    }
    for (const muscle of ALL_MUSCLE_GROUPS) {
      expect(primaryMuscles.has(muscle)).toBe(true);
    }
    for (const item of ALL_EQUIPMENT) {
      expect(equipmentSet.has(item)).toBe(true);
    }
    for (const loadKind of ALL_LOAD_KINDS) {
      expect(loadKindSet.has(loadKind)).toBe(true);
    }
    for (const difficulty of ALL_DIFFICULTIES) {
      expect(difficultySet.has(difficulty)).toBe(true);
    }
  });
});

describe("train program catalogue and references", () => {
  const exerciseById = new Map(exercises.map((exercise) => [exercise.id, exercise]));

  it("has valid unique ids, resolvable exercise references, and consistent equipment lists", () => {
    expect(programs.map((program) => program.id)).toEqual([
      "foundation",
      "full-body",
      "upper-lower",
    ]);

    const dayIds = new Set<string>();
    const slotIds = new Set<string>();

    for (const program of programs) {
      expect(program.name.trim().length).toBeGreaterThan(0);
      expect(program.summary.trim().length).toBeGreaterThan(0);
      expect(program.days.length).toBe(program.daysPerWeek);
      expect(new Set(program.equipment).size).toBe(program.equipment.length);

      const usedEquipment = new Set<Equipment>();

      for (const day of program.days) {
        expect(dayIds.has(day.id)).toBe(false);
        dayIds.add(day.id);
        expect(day.slots.length).toBeGreaterThanOrEqual(4);

        const dayExerciseIds = new Set<string>();
        for (const slot of day.slots) {
          expect(slotIds.has(slot.id)).toBe(false);
          slotIds.add(slot.id);

          expect(dayExerciseIds.has(slot.exerciseId)).toBe(false);
          dayExerciseIds.add(slot.exerciseId);

          const exercise = exerciseById.get(slot.exerciseId);
          expect(exercise).toBeDefined();
          if (exercise) {
            for (const item of exercise.equipment) {
              usedEquipment.add(item);
              expect(program.equipment).toContain(item);
            }
          }
        }
      }

      for (const listedEquipment of program.equipment) {
        expect(usedEquipment.has(listedEquipment)).toBe(true);
      }
    }
  });

  it("honours set, rep, RIR, and rest guardrails across every program slot", () => {
    const explicitMainRepOverrides = new Set([
      "full-body-a-leg-press",
      "full-body-a-machine-chest-press",
    ]);

    for (const program of programs) {
      for (const day of program.days) {
        for (const slot of day.slots) {
          expect(slot.sets).toBe(3);
          expect(slot.targetRir).toBeGreaterThanOrEqual(1);
          expect(slot.targetRir).toBeLessThanOrEqual(2);
          expect(slot.reps.min).toBeGreaterThanOrEqual(3);
          expect(slot.reps.min).toBeLessThanOrEqual(slot.reps.max);
          expect(slot.reps.max).toBeLessThanOrEqual(15);
          expect(slot.restSeconds).toBeGreaterThanOrEqual(90);
          expect(slot.restSeconds).toBeLessThanOrEqual(180);

          if (slot.role === "main" && !explicitMainRepOverrides.has(slot.id)) {
            expect(slot.reps.min).toBeGreaterThanOrEqual(3);
            expect(slot.reps.max).toBeLessThanOrEqual(8);
          }
        }
      }
    }
  });

  it("matches the Foundation 2-day beginner template specification", () => {
    const foundation = programs.find((program) => program.id === "foundation");
    expect(foundation).toBeDefined();
    if (!foundation) return;

    expect(foundation.name).toBe("Foundation");
    expect(foundation.goal).toBe("foundation");
    expect(foundation.level).toBe("beginner");
    expect(foundation.daysPerWeek).toBe(2);
    expect(foundation.sessionMinutes).toBe(40);
    expect(foundation.equipment).not.toContain("barbell");

    const [dayA, dayB] = foundation.days;
    expect(dayA?.name).toBe("Day A");
    expect(dayA?.slots.map((slot) => slot.exerciseId)).toEqual([
      "leg-press",
      "machine-chest-press",
      "seated-cable-row",
      "dumbbell-rdl",
      "plank",
    ]);

    expect(dayB?.name).toBe("Day B");
    expect(dayB?.slots.map((slot) => slot.exerciseId)).toEqual([
      "goblet-squat",
      "lat-pulldown",
      "seated-dumbbell-shoulder-press",
      "hip-thrust",
      "cable-crunch",
    ]);

    for (const day of foundation.days) {
      for (const slot of day.slots) {
        expect(slot.progression).toBe("double");
      }
    }
  });

  it("matches the Full body 3-day novice linear + double template specification", () => {
    const fullBody = programs.find((program) => program.id === "full-body");
    expect(fullBody).toBeDefined();
    if (!fullBody) return;

    expect(fullBody.name).toBe("Full body");
    expect(fullBody.level).toBe("beginner");
    expect(fullBody.daysPerWeek).toBe(3);
    expect(fullBody.sessionMinutes).toBe(50);

    const dayA = fullBody.days[0];
    expect(dayA?.name).toBe("Full body A");
    expect(dayA?.slots.slice(0, 3).map((slot) => ({
      exerciseId: slot.exerciseId,
      sets: slot.sets,
      reps: slot.reps,
    }))).toEqual([
      { exerciseId: "leg-press", sets: 3, reps: { min: 6, max: 10 } },
      { exerciseId: "machine-chest-press", sets: 3, reps: { min: 6, max: 10 } },
      { exerciseId: "dumbbell-rdl", sets: 3, reps: { min: 8, max: 10 } },
    ]);

    for (const day of fullBody.days) {
      const mainSlots = day.slots.filter((slot) => slot.role === "main");
      const nonMainSlots = day.slots.filter((slot) => slot.role !== "main");
      expect(mainSlots.length).toBeGreaterThan(0);
      expect(nonMainSlots.length).toBeGreaterThan(0);

      for (const slot of mainSlots) {
        expect(slot.progression).toBe("linear");
      }
      for (const slot of nonMainSlots) {
        expect(slot.progression).toBe("double");
      }
    }
  });

  it("matches the Upper / lower 4-day intermediate double progression template specification", () => {
    const upperLower = programs.find((program) => program.id === "upper-lower");
    expect(upperLower).toBeDefined();
    if (!upperLower) return;

    expect(upperLower.name).toBe("Upper / lower");
    expect(upperLower.level).toBe("intermediate");
    expect(upperLower.daysPerWeek).toBe(4);
    expect(upperLower.sessionMinutes).toBe(60);
    expect(upperLower.days.map((day) => day.name)).toEqual([
      "Upper A",
      "Lower A",
      "Upper B",
      "Lower B",
    ]);

    for (const day of upperLower.days) {
      for (const slot of day.slots) {
        expect(slot.progression).toBe("double");
      }
    }
  });
});
