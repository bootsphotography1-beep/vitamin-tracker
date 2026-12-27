import { describe, expect, it } from "vitest";
import {
  BARBELL_PRESETS,
  STANDARD_PLATES,
  barbellBreakdown,
  convertAmount,
  defaultBarbellPresetId,
  dumbbellPairBreakdown,
  machineBreakdown,
  machinePresetFor,
  nearestIncrementLoad,
  planLoad,
  resolveBarbell,
  stackBreakdown,
  type LoadingPreferences,
  type LoadPlan,
} from "../src/lib/train/plateCalculator";
import {
  MACHINE_PRESETS,
  findMachinePreset,
  type MachinePreset,
} from "../src/lib/train/machinePresets";
import type { TypedLoad, WeightUnit } from "../src/lib/train/types";

const lb = (amount: number): TypedLoad => ({ amount, unit: "lb" });
const kg = (amount: number): TypedLoad => ({ amount, unit: "kg" });
const prefs = (unit: WeightUnit, extra: Partial<LoadingPreferences> = {}): LoadingPreferences => ({
  unit,
  ...extra,
});

function preset(id: string): MachinePreset {
  const found = findMachinePreset(id);
  if (!found) throw new Error(`missing preset ${id}`);
  return found;
}

describe("barbell presets", () => {
  it("ships the selectable bars with expected weights", () => {
    const byId = new Map(BARBELL_PRESETS.map((p) => [p.id, p]));
    expect(byId.get("olympic-45lb")?.bar).toEqual(lb(45));
    expect(byId.get("olympic-20kg")?.bar).toEqual(kg(20));
    expect(byId.get("olympic-35lb")?.bar).toEqual(lb(35));
    expect(byId.get("olympic-15kg")?.bar).toEqual(kg(15));
    expect(byId.get("ez-curl")?.bar.unit).toBe("lb");
    expect(byId.get("trap-bar")?.bar.unit).toBe("lb");
  });

  it("flags only EZ and trap bars as estimated", () => {
    for (const p of BARBELL_PRESETS) {
      const shouldEstimate = p.id === "ez-curl" || p.id === "trap-bar";
      expect(p.estimated, p.id).toBe(shouldEstimate);
    }
  });

  it("defaults to 20 kg / 45 lb by unit", () => {
    expect(defaultBarbellPresetId("kg")).toBe("olympic-20kg");
    expect(defaultBarbellPresetId("lb")).toBe("olympic-45lb");
  });
});

describe("convertAmount", () => {
  it("converts at full precision both ways", () => {
    expect(convertAmount(45, "lb", "kg")).toBeCloseTo(20.411655, 5);
    expect(convertAmount(20, "kg", "lb")).toBeCloseTo(44.092452, 5);
    expect(convertAmount(10, "kg", "kg")).toBe(10);
  });
});

describe("barbellBreakdown", () => {
  it.each([
    [315, [45, 45, 45]],
    [345, [45, 45, 45, 10, 5]],
    [355, [45, 45, 45, 10, 10]],
    [405, [45, 45, 45, 45]],
    [615, [45, 45, 45, 45, 45, 45, 10, 5]],
  ] as const)("loads 45s first for %i lb, even when that takes more plates", (total, perSide) => {
    expect(barbellBreakdown(lb(total), lb(45))).toMatchObject({ perSide, achievedTotal: total, exact: true });
  });

  it("loads 25 kg plates before 20s and smaller plates", () => {
    expect(barbellBreakdown(kg(160), kg(20)).perSide).toEqual([25, 25, 20]);
    expect(barbellBreakdown(kg(200), kg(20)).perSide).toEqual([25, 25, 25, 15]);
  });

  it("uses only owned pairs from the exercise inventory, even for an unreachable load", () => {
    const rack = prefs("lb", { plateInventory: [25, 45, 35, 45] });
    expect(planLoad("barbell", lb(345), rack)).toMatchObject({
      breakdown: { perSide: [45, 45, 35, 25], exact: true },
    });
    expect(planLoad("barbell", lb(405), rack)).toMatchObject({
      breakdown: { perSide: [45, 45, 35, 25], achievedTotal: 345, exact: false },
    });
  });

  it("skips an owned heavy plate when only a lighter combination hits the target", () => {
    expect(planLoad("barbell", lb(165), prefs("lb", { plateInventory: [45, 35, 25] }))).toMatchObject({
      breakdown: { perSide: [35, 25], exact: true },
    });
  });

  it("loads 135 lb on a 45 lb bar exactly, one 45 per side", () => {
    const b = barbellBreakdown(lb(135), lb(45));
    expect(b.perSide).toEqual([45]);
    expect(b.perSideTotal).toBe(45);
    expect(b.achievedTotal).toBe(135);
    expect(b.exact).toBe(true);
    expect(b.delta).toBe(0);
    expect(b.feasible).toBe(true);
    expect(b.unit).toBe("lb");
  });

  it("loads 100 kg on a 20 kg bar exactly", () => {
    const b = barbellBreakdown(kg(100), kg(20));
    expect(b.perSideTotal).toBe(40);
    expect(b.achievedTotal).toBe(100);
    expect(b.exact).toBe(true);
    // per-side list is descending and sums to the total
    const sorted = [...b.perSide].sort((a, c) => c - a);
    expect(b.perSide).toEqual(sorted);
    expect(b.perSide.reduce((a, c) => a + c, 0)).toBeCloseTo(40, 6);
  });

  it("loads 95 lb on a 35 lb bar exactly", () => {
    const b = barbellBreakdown(lb(95), lb(35));
    expect(b.perSideTotal).toBe(30);
    expect(b.achievedTotal).toBe(95);
    expect(b.exact).toBe(true);
  });

  it("converts the bar into the target unit (kg target, lb bar)", () => {
    const b = barbellBreakdown(kg(60), lb(45));
    expect(b.bar).toBeCloseTo(20.411655, 5);
    // per side ≈ 19.79 kg → nearest kg plates is 20 (above), not 18.75
    expect(b.perSideTotal).toBe(20);
    expect(b.achievedTotal).toBeCloseTo(60.411655, 5);
    expect(b.exact).toBe(false);
    expect(b.delta).toBeGreaterThan(0);
  });

  it("picks the nearest achievable load above target when closer", () => {
    // 100 kg on a 45 lb bar: per side ≈ 39.79 → 40 (25+15) beats 38.75
    const b = barbellBreakdown(kg(100), lb(45));
    expect(b.perSideTotal).toBe(40);
    expect(b.achievedTotal).toBeGreaterThan(100);
    expect(b.exact).toBe(false);
    expect(b.delta).toBeCloseTo(b.achievedTotal - 100, 6);
  });

  it("picks the nearest achievable load below target when closer", () => {
    // 47 lb on a 45 lb bar: per side 1 → 0 (diff 1) beats 2.5 (diff 1.5)
    const b = barbellBreakdown(lb(47), lb(45));
    expect(b.perSide).toEqual([]);
    expect(b.achievedTotal).toBe(45);
    expect(b.delta).toBe(-2);
    expect(b.exact).toBe(false);
    expect(b.feasible).toBe(true);
  });

  it("breaks exact ties toward the lower load", () => {
    // per side 3.75 with [5, 2.5]: 2.5 and 5 are equidistant → 2.5
    const b = barbellBreakdown(lb(52.5), lb(45), [5, 2.5]);
    expect(b.perSideTotal).toBe(2.5);
    expect(b.achievedTotal).toBe(50);
    expect(b.delta).toBe(-2.5);
  });

  it("reports infeasible when the target is under the empty bar", () => {
    const b = barbellBreakdown(lb(40), lb(45));
    expect(b.feasible).toBe(false);
    expect(b.perSide).toEqual([]);
    expect(b.achievedTotal).toBe(45);
    expect(b.exact).toBe(false);
    expect(b.delta).toBe(5);
  });

  it("respects custom plate denominations", () => {
    const exact = barbellBreakdown(lb(85), lb(45), [20, 10]);
    expect(exact.perSide).toEqual([20]);
    expect(exact.achievedTotal).toBe(85);
    expect(exact.exact).toBe(true);

    const near = barbellBreakdown(lb(90), lb(45), [20, 10]);
    // per side 22.5 → 20 (diff 2.5) beats 30 (diff 7.5)
    expect(near.perSideTotal).toBe(20);
    expect(near.achievedTotal).toBe(85);
    expect(near.delta).toBe(-5);
    expect(near.exact).toBe(false);
  });

  it("handles an empty plate list as bar-only", () => {
    const b = barbellBreakdown(lb(200), lb(45), []);
    expect(b.perSide).toEqual([]);
    expect(b.achievedTotal).toBe(45);
    expect(b.exact).toBe(false);
  });

  it("standard plate sets are descending and positive", () => {
    for (const unit of ["lb", "kg"] as const) {
      const plates = STANDARD_PLATES[unit];
      expect(plates.length).toBeGreaterThan(0);
      expect([...plates].sort((a, b) => b - a)).toEqual(plates);
      expect(plates.every((p) => p > 0)).toBe(true);
    }
  });
});

describe("machineBreakdown", () => {
  it("treats Hammer Strength ISO-lateral starts as per side", () => {
    const b = machineBreakdown(lb(64), preset("hs-iso-chest-press"));
    expect(b.action).toBe("unilateral");
    expect(b.basis).toBe("per-side");
    expect(b.startingResistance).toBe(7);
    expect(b.startTotal).toBe(14);
    expect(b.addedPerSleeveTotal).toBe(25);
    expect(b.addedPerSleeve).toEqual([25]);
    expect(b.achievedTotal).toBe(64);
    expect(b.exact).toBe(true);
    expect(b.startingResistanceEstimated).toBe(false);
  });

  it("accepts an override of the estimated starting resistance", () => {
    const b = machineBreakdown(lb(100), preset("hs-iso-chest-press"), {
      startingResistance: lb(30),
    });
    expect(b.startingResistance).toBe(30);
    expect(b.startTotal).toBe(60);
    expect(b.addedPerSleeveTotal).toBe(20);
    expect(b.achievedTotal).toBe(100);
    expect(b.exact).toBe(true);
    expect(b.startingResistanceEstimated).toBe(false);
  });

  it("treats bilateral machine starts as a total", () => {
    const b = machineBreakdown(lb(135), preset("cybex-plate-loaded"));
    expect(b.basis).toBe("total");
    expect(b.startTotal).toBe(45);
    expect(b.addedPerSleeveTotal).toBe(45);
    expect(b.addedPerSleeve).toEqual([45]);
    expect(b.achievedTotal).toBe(135);
    expect(b.exact).toBe(true);
  });

  it("reports infeasible under the machine's rest resistance", () => {
    const b = machineBreakdown(lb(10), preset("hs-iso-chest-press"));
    expect(b.feasible).toBe(false);
    expect(b.addedPerSleeve).toEqual([]);
    expect(b.achievedTotal).toBe(14);
    expect(b.delta).toBe(4);
  });

  it("reinterprets the basis when action is overridden", () => {
    const b = machineBreakdown(lb(100), preset("hs-iso-chest-press"), {
      action: "bilateral", startingResistance: lb(25),
    });
    expect(b.action).toBe("bilateral");
    expect(b.basis).toBe("total");
    expect(b.startTotal).toBe(25);
    // added 75 total → 37.5 per sleeve → 35 + 2.5 exact
    expect(b.addedPerSleeveTotal).toBe(37.5);
    expect(b.achievedTotal).toBe(100);
    expect(b.exact).toBe(true);
  });

  it("works in kg with kg presets", () => {
    const b = machineBreakdown(kg(60), preset("technogym-plate-loaded"));
    expect(b.startTotal).toBe(20);
    expect(b.addedPerSleeveTotal).toBe(20);
    expect(b.achievedTotal).toBe(60);
    expect(b.exact).toBe(true);
  });

  it("honors custom plate denominations per sleeve", () => {
    const b = machineBreakdown(lb(105), preset("cybex-plate-loaded"), { plates: [20, 10] });
    // added 60 → 30 per sleeve → 20 + 10 exact
    expect(b.addedPerSleeve).toEqual([20, 10]);
    expect(b.achievedTotal).toBe(105);
    expect(b.exact).toBe(true);
  });
});

describe("stackBreakdown (selectorized / cable, no bar math)", () => {
  it("hits exact pin loads", () => {
    const s = stackBreakdown(lb(60), { increment: lb(10) });
    expect(s.steps).toBe(6);
    expect(s.achievedTotal).toBe(60);
    expect(s.exact).toBe(true);
    expect(s.delta).toBe(0);
    expect(s.clamped).toBe(false);
  });

  it("breaks half-increment ties toward the lower pin", () => {
    const s = stackBreakdown(lb(55), { increment: lb(10) });
    expect(s.steps).toBe(5);
    expect(s.achievedTotal).toBe(50);
    expect(s.exact).toBe(false);
    expect(s.delta).toBe(-5);
  });

  it("rounds up when past the halfway point", () => {
    const s = stackBreakdown(lb(56), { increment: lb(10) });
    expect(s.achievedTotal).toBe(60);
    expect(s.delta).toBe(4);
  });

  it("clamps to min and max", () => {
    const spec = { increment: lb(10), min: lb(20), max: lb(100) };
    const high = stackBreakdown(lb(150), spec);
    expect(high.achievedTotal).toBe(100);
    expect(high.clamped).toBe(true);

    const low = stackBreakdown(lb(5), spec);
    expect(low.achievedTotal).toBe(20);
    expect(low.clamped).toBe(true);

    const mid = stackBreakdown(lb(50), spec);
    expect(mid.achievedTotal).toBe(50);
    expect(mid.steps).toBe(3);
    expect(mid.exact).toBe(true);
    expect(mid.clamped).toBe(false);
  });

  it("converts increment and bounds into the target unit", () => {
    const s = stackBreakdown(kg(50), { increment: lb(10), min: kg(5) });
    expect(s.increment).toBeCloseTo(4.535924, 5);
    expect(s.min).toBe(5);
  });
});

describe("dumbbellPairBreakdown (no bar math)", () => {
  it("reports per-hand and pair totals", () => {
    const d = dumbbellPairBreakdown(lb(30), lb(5));
    expect(d.perHand).toBe(30);
    expect(d.pairTotal).toBe(60);
    expect(d.exact).toBe(true);
    expect(d.deltaPerHand).toBe(0);
  });

  it("rounds to the nearest increment per hand", () => {
    const up = dumbbellPairBreakdown(lb(33), lb(5));
    expect(up.perHand).toBe(35);
    expect(up.pairTotal).toBe(70);
    expect(up.exact).toBe(false);
    expect(up.deltaPerHand).toBe(2);

    const tie = dumbbellPairBreakdown(lb(32.5), lb(5));
    expect(tie.perHand).toBe(30);
    expect(tie.deltaPerHand).toBe(-2.5);
  });
});

describe("nearestIncrementLoad (kettlebell)", () => {
  it("picks the nearest bell", () => {
    const down = nearestIncrementLoad(kg(25), kg(4));
    expect(down.achieved).toBe(24);
    expect(down.delta).toBe(-1);

    const up = nearestIncrementLoad(kg(27), kg(4));
    expect(up.achieved).toBe(28);
    expect(up.delta).toBe(1);
    expect(up.exact).toBe(false);

    const exact = nearestIncrementLoad(kg(24), kg(4));
    expect(exact.exact).toBe(true);
  });
});

describe("machine presets catalog", () => {
  it("covers every required brand", () => {
    const brands = new Set(MACHINE_PRESETS.map((p) => p.brand));
    for (const brand of [
      "hammer-strength",
      "cybex",
      "life-fitness",
      "nautilus",
      "panatta",
      "prime",
      "technogym",
      "arsenal",
      "rogers",
    ]) {
      expect(brands.has(brand as never), brand).toBe(true);
    }
  });

  it("ships the five Hammer Strength ISO-lateral models", () => {
    for (const id of [
      "hs-iso-chest-press",
      "hs-iso-row",
      "hs-iso-pulldown",
      "hs-iso-incline-press",
      "hs-iso-leg-press",
    ]) {
      const p = findMachinePreset(id);
      expect(p, id).toBeDefined();
      expect(p?.brand).toBe("hammer-strength");
      expect(p?.loading).toBe("plate-loaded");
      expect(p?.action).toBe("unilateral");
    }
  });

  it("requires a source for every non-estimated catalog value and unique ids", () => {
    const ids = new Set<string>();
    for (const p of MACHINE_PRESETS) {
      if (!p.estimated) expect(p.sourceUrl, p.id).toMatch(/^https:/);
      expect(p.startingResistance.amount).toBeGreaterThan(0);
      expect(ids.has(p.id), p.id).toBe(false);
      ids.add(p.id);
    }
  });
});

describe("resolveBarbell / machinePresetFor", () => {
  it("resolves custom bars as user-measured", () => {
    const r = resolveBarbell(prefs("lb", { barbellPresetId: "custom", customBar: lb(15) }));
    expect(r.bar).toEqual(lb(15));
    expect(r.estimated).toBe(false);
  });

  it("falls back to an estimated default for a custom bar without a weight", () => {
    const r = resolveBarbell(prefs("kg", { barbellPresetId: "custom" }));
    expect(r.bar).toEqual(kg(20));
    expect(r.estimated).toBe(true);
  });

  it("flags an unconfigured smith bar as estimated", () => {
    const bare = resolveBarbell(prefs("lb"), { smith: true });
    expect(bare.estimated).toBe(true);
    const configured = resolveBarbell(prefs("lb", { barbellPresetId: "olympic-45lb" }), { smith: true });
    expect(configured.estimated).toBe(false);
  });

  it("falls back to a generic estimated machine", () => {
    const m = machinePresetFor(prefs("lb"));
    expect(m.id).toBe("generic-plate-loaded");
    expect(m.estimated).toBe(true);
    expect(m.startingResistance).toEqual(lb(45));
  });

  it("builds a custom machine from prefs", () => {
    const m = machinePresetFor(
      prefs("lb", {
        machinePresetId: "custom",
        customMachine: {
          brandLabel: "Old Gym Co",
          model: "Chest Press",
          loading: "plate-loaded",
          action: "bilateral",
          startingResistance: lb(35),
        },
      }),
    );
    expect(m.brand).toBe("custom");
    expect(m.estimated).toBe(false);
    expect(m.startingResistance).toEqual(lb(35));
  });
});

describe("planLoad dispatch", () => {
  it("routes barbell through bar math with unit defaults", () => {
    const plan = planLoad("barbell", lb(135), prefs("lb"));
    expect(plan.kind).toBe("barbell");
    if (plan.kind !== "barbell") return;
    expect(plan.equipment).toBe("barbell");
    expect(plan.breakdown.bar).toBe(45);
    expect(plan.breakdown.achievedTotal).toBe(135);
    expect(plan.breakdown.exact).toBe(true);

    const metric = planLoad("barbell", kg(100), prefs("kg"));
    if (metric.kind !== "barbell") throw new Error("wrong kind");
    expect(metric.breakdown.bar).toBe(20);
    expect(metric.breakdown.achievedTotal).toBe(100);
  });

  it("normalizes the target into prefs.unit", () => {
    const plan = planLoad("barbell", lb(135), prefs("kg"));
    if (plan.kind !== "barbell") throw new Error("wrong kind");
    expect(plan.breakdown.unit).toBe("kg");
    expect(plan.breakdown.target).toBeCloseTo(61.234970, 5);
  });

  it("routes smith through bar math and flags unconfigured bars", () => {
    const plan = planLoad("smith", lb(135), prefs("lb"));
    if (plan.kind !== "barbell") throw new Error("wrong kind");
    expect(plan.equipment).toBe("smith");
    expect(plan.breakdown.barEstimated).toBe(true);
  });

  it("routes plate-loaded machines through machine math", () => {
    const plan = planLoad("plate-loaded-machine", lb(100), prefs("lb", { machinePresetId: "hs-iso-row" }));
    expect(plan.kind).toBe("plate-loaded-machine");
    if (plan.kind !== "plate-loaded-machine") return;
    expect(plan.breakdown.presetId).toBe("hs-iso-row");
    expect(plan.breakdown.startTotal).toBe(24);
    expect(plan.breakdown.addedPerSleeveTotal).toBe(37.5);
    expect(plan.breakdown.achievedTotal).toBe(99);
  });

  it("applies machine overrides from prefs", () => {
    const plan = planLoad("plate-loaded-machine", lb(100), prefs("lb", {
      machinePresetId: "hs-iso-chest-press",
      machineStartingResistance: lb(30),
      machineAction: "bilateral",
    }));
    if (plan.kind !== "plate-loaded-machine") throw new Error("wrong kind");
    expect(plan.breakdown.startingResistance).toBe(30);
    expect(plan.breakdown.startingResistanceEstimated).toBe(false);
    expect(plan.breakdown.basis).toBe("total");
    expect(plan.breakdown.startTotal).toBe(30);
  });

  it("routes selectorized machines through stack math with preset bounds", () => {
    const plan = planLoad("selectorized-machine", lb(50), prefs("lb", { machinePresetId: "cybex-selectorized" }));
    expect(plan.kind).toBe("selectorized-machine");
    if (plan.kind !== "selectorized-machine") return;
    expect(plan.presetId).toBe("cybex-selectorized");
    expect(plan.breakdown.min).toBe(10);
    expect(plan.breakdown.increment).toBe(10);
    expect(plan.breakdown.achievedTotal).toBe(50);
    expect(plan.breakdown.exact).toBe(true);
  });

  it("routes cables through stack math with overridable increments", () => {
    const plan = planLoad("cable", lb(55), prefs("lb"));
    if (plan.kind !== "cable-stack") throw new Error("wrong kind");
    expect(plan.breakdown.increment).toBe(10);
    expect(plan.breakdown.achievedTotal).toBe(50);

    const custom = planLoad("cable", lb(55), prefs("lb", { stackIncrement: lb(5) }));
    if (custom.kind !== "cable-stack") throw new Error("wrong kind");
    expect(custom.breakdown.achievedTotal).toBe(55);
    expect(custom.breakdown.exact).toBe(true);
  });

  it("routes dumbbells through the pair helper, never bar math", () => {
    const plan = planLoad("dumbbell", lb(33), prefs("lb"));
    expect(plan.kind).toBe("dumbbell-pair");
    if (plan.kind !== "dumbbell-pair") return;
    expect(plan.breakdown.perHand).toBe(35);
    expect(plan.breakdown.pairTotal).toBe(70);
  });

  it("routes kettlebells through the single-bell helper", () => {
    const plan = planLoad("kettlebell", kg(27), prefs("kg"));
    expect(plan.kind).toBe("kettlebell");
    if (plan.kind !== "kettlebell") return;
    expect(plan.breakdown.increment).toBe(4);
    expect(plan.breakdown.achieved).toBe(28);
  });

  it("passes bodyweight added load through untouched", () => {
    const plan = planLoad("bodyweight", lb(25), prefs("lb"));
    expect(plan).toEqual({ kind: "bodyweight", addedLoad: lb(25) });
  });

  it("declines band math with a note", () => {
    const plan = planLoad("band", lb(50), prefs("lb"));
    expect(plan.kind).toBe("band");
  });

  it("reports unsupported equipment classes", () => {
    const plan = planLoad("space-ship" as Parameters<typeof planLoad>[0], lb(50), prefs("lb"));
    expect(plan.kind).toBe("unsupported");
  });
});

describe("LoadingPreferences serialization", () => {
  it("survives a JSON round-trip with identical results", () => {
    const original: LoadingPreferences = prefs("lb", {
      barbellPresetId: "custom",
      customBar: lb(35),
      plates: [45, 25, 10, 5],
      machinePresetId: "hs-iso-incline-press",
      machineStartingResistance: lb(20),
      machineAction: "unilateral",
      stackIncrement: lb(15),
      stackMin: lb(15),
      stackMax: lb(200),
      dumbbellIncrement: lb(10),
      kettlebellIncrement: lb(12),
    });
    const restored = JSON.parse(JSON.stringify(original)) as LoadingPreferences;
    expect(restored).toEqual(original);

    const target = lb(140);
    const a = planLoad("barbell", target, original);
    const b = planLoad("barbell", target, restored);
    expect(b).toEqual(a);

    const m1 = planLoad("plate-loaded-machine", target, original);
    const m2 = planLoad("plate-loaded-machine", target, restored);
    expect(m2).toEqual(m1);
  });

  it("produces fully serializable plans", () => {
    const plans: LoadPlan[] = [
      planLoad("barbell", lb(135), prefs("lb")),
      planLoad("plate-loaded-machine", lb(100), prefs("lb", { machinePresetId: "hs-iso-chest-press" })),
      planLoad("selectorized-machine", lb(50), prefs("lb", { machinePresetId: "cybex-selectorized" })),
      planLoad("cable", lb(55), prefs("lb")),
      planLoad("dumbbell", lb(33), prefs("lb")),
      planLoad("kettlebell", kg(27), prefs("kg")),
      planLoad("bodyweight", lb(25), prefs("lb")),
      planLoad("band", lb(50), prefs("lb")),
    ];
    for (const plan of plans) {
      expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    }
  });
});

describe("nonstandard racks and loading horns", () => {
  it("finds the fewest plates even when the largest plate is a poor choice", () => {
    expect(barbellBreakdown(kg(32), kg(20), [5, 3, 0.5]).perSide).toEqual([3, 3]);
    expect(barbellBreakdown(kg(21.25), kg(20), [0.625]).perSide).toEqual([0.625]);
  });

  it("uses one starting arm for a single-arm target", () => {
    const machine = preset("hs-iso-row");
    expect(machineBreakdown(lb(57), machine, { sleeves: 1 })).toMatchObject({
      sleeves: 1, startTotal: 12, addedPerSleeve: [45], exact: true,
    });
  });

  it("keeps the pin number and result aligned at an off-grid maximum", () => {
    expect(stackBreakdown(lb(91), { increment: lb(10), min: lb(5), max: lb(83) }))
      .toMatchObject({ steps: 7, achievedTotal: 75, clamped: true });
    expect(() => stackBreakdown(lb(20), { increment: lb(0) })).toThrow(RangeError);
  });
});
