import { closestModel } from "../src/components/train/LoadHelper";
import { describe, expect, it } from "vitest";
import { machinesForExercise, MACHINE_PRESETS, findMachinePreset } from "../src/lib/train/machinePresets";
import { calibrationFor, convertMachineWeight, machineBasis, selectMachine } from "../src/lib/train/machineConversion";
import { planExerciseLoading } from "../src/lib/train/trainPreferences";
import { byId } from "../src/lib/train/workout";
import type { LoadingPreferences } from "../src/lib/train/plateCalculator";

const lb = (amount: number) => ({ unit: "lb" as const, amount });
const kg = (amount: number) => ({ unit: "kg" as const, amount });
const machine = (machinePresetId: string, unit: "lb" | "kg" = "lb"): LoadingPreferences => ({ machinePresetId, unit });
const tech = machine("technogym-pure-strength-chest-press");
const hammer = machine("hs-iso-chest-press");
const stack = machine("cybex-selectorized");

describe("exercise-specific machines", () => {
  it("only matches the requested movement and makes incline, hip and cable machines reachable", () => {
    for (const id of ["leg-press", "hack-squat", "machine-chest-press", "plate-loaded-incline-press", "machine-shoulder-press",
      "lat-pulldown", "seated-cable-row", "leg-extension", "seated-leg-curl", "lying-leg-curl", "hip-adduction", "hip-abduction", "pec-deck-fly"]) {
      expect(byId.has(id), id).toBe(true);
      const models = machinesForExercise(id);
      expect(new Set(models.map(m => m.brand)).size, id).toBeGreaterThan(1);
      expect(models.every(m => m.movement && m.movement === models[0].movement)).toBe(true);
    }
    expect(machinesForExercise("leg-press").some(m => m.id === hammer.machinePresetId)).toBe(false);
    expect(machinesForExercise("face-pull", true).every(m => m.movement === "cable")).toBe(true);
    expect(machinesForExercise("lat-pulldown", true).some(m => m.brand === "rogue")).toBe(true);
    expect(findMachinePreset("hs-linear-leg-press")?.sourceUrl).toContain("lifefitness");
    expect(new Set(MACHINE_PRESETS.filter(m => m.movement).map(m => m.brand)).size).toBe(16);
    for (const model of MACHINE_PRESETS) expect(model.factor, model.id).toBeGreaterThan(0);
  });
  it("prefers a matching loading style and falls back to a generic model for an unrelated brand", () => {
    expect(closestModel("technogym", byId.get("machine-chest-press")!).loading).toBe("selectorized");
    expect(closestModel("technogym", byId.get("plate-loaded-chest-press")!).loading).toBe("plate-loaded");
    expect(closestModel("rogue", byId.get("hack-squat")!).id).toBe("rogue-plate-loaded");
  });
  it("uses the selected stack and real pin increment for a cable lift", () => {
    expect(planExerciseLoading(byId.get("face-pull")!, lb(54), machine("rogue-functional-trainer")))
      .toMatchObject({ kind: "selectorized-machine", breakdown: { achievedTotal: 50, increment: 10 } });
  });
});

describe("machine conversion", () => {
  it("uses total resistance, applies leverage to added plates only, and balances the sleeves", () => {
    expect(machineBasis(hammer).rest).toBe(14);
    expect(convertMachineWeight(lb(160), tech, hammer)).toEqual({ load: lb(144), perSleeve: 65, limited: false });
    expect(convertMachineWeight(lb(160), { ...tech, machineStartingResistance: lb(10), machineAction: "bilateral" }, stack)?.load).toEqual(lb(140));
    expect(machineBasis(machine("hs-linear-leg-press")).rest).toBe(118);
  });
  it("rounds ties down on 2.5 lb and 1.25 kg plates, accounting for both sleeves", () => {
    expect(convertMachineWeight(lb(106.5), stack, hammer)?.load).toEqual(lb(104));
    const target = { ...hammer, unit: "kg" as const, machineStartingResistance: kg(5) };
    expect(convertMachineWeight(kg(51.25), stack, target)?.load).toEqual(kg(50));
    expect(convertMachineWeight(kg(51.26), stack, target)?.perSleeve).toBe(21.25);
  });
  it("handles pulley ratios, native pin grids, first-pin offsets and mixed units", () => {
    const cable = machine("rogue-functional-trainer");
    expect(convertMachineWeight(lb(100), cable, stack)?.load).toEqual(lb(50));
    expect(convertMachineWeight(lb(100), stack, cable)?.load).toEqual(lb(200));
    expect(convertMachineWeight(lb(100), stack, { ...stack, stackMin: lb(5) })?.load).toEqual(lb(95));
    expect(convertMachineWeight(lb(100), stack, machine("technogym-selection-leg-extension", "kg"))?.load).toEqual(kg(45));
  });
  it("retains gym-specific tuning across switches, including legacy start overrides", () => {
    const home = { ...tech, machineStartingResistance: lb(8) };
    const away = selectMachine(home, hammer.machinePresetId!, "East", { percent: 20 });
    const other = selectMachine(away, hammer.machinePresetId!, "West", { percent: -10 });
    const saved = JSON.parse(JSON.stringify(other));
    expect(calibrationFor(saved, hammer.machinePresetId!, " east ")).toEqual({ percent: 20 });
    expect(calibrationFor(saved, tech.machinePresetId!).start).toEqual(lb(8));
    expect(convertMachineWeight(lb(120), stack, away)?.load).toEqual(lb(99));
    expect(convertMachineWeight(lb(120), stack, other)?.load).toEqual(lb(134));
    expect(convertMachineWeight(lb(99), away, stack)?.load).toEqual(lb(120));
    expect(convertMachineWeight(lb(120), stack, selectMachine(away, hammer.machinePresetId!, "East", { percent: 0 }))?.load).toEqual(lb(119));
  });
  it("rejects invalid input and flags unreachable settings instead of calling them equivalent", () => {
    for (const amount of [NaN, Infinity, -1, 0, 13]) expect(convertMachineWeight(lb(amount), hammer, stack)).toBeNull();
    expect(convertMachineWeight(lb(50), stack, machine("hs-linear-leg-press"))?.limited).toBe(true);
    expect(convertMachineWeight(lb(140), hammer, { ...stack, stackMax: lb(100) })?.limited).toBe(true);
  });
});
