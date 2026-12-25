import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMacroColumns,
  buildMicronutrientScore,
  hasPersonalMacroTargets,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import type { Food } from "../src/data/foodTypes";
import { syncTodayWidgetSnapshot } from "../src/lib/nativeNotifications";
import { computeTotals } from "../src/lib/nutrition";
import type { DiaryEntry } from "../src/lib/storage";
import { buildTodayWidgetSnapshot } from "../src/lib/todayWidgetSnapshot";

const date = "2026-12-12";
const updatedAt = Date.parse("2026-12-12T17:00:00Z");
const food: Food = {
  id: "fixture-food",
  name: "Fixture food name",
  source: "label",
  servings: [{ label: "Test serving", grams: 100 }],
  per100g: { energy: 450, protein: 62, carbohydrates: 156, totalFat: 42, vitaminD: 8, magnesium: 210, calcium: 325, potassium: 2600, folate: 260, vitaminC: 90 },
};
const entry: DiaryEntry = {
  id: "fixture-entry",
  name: food.name,
  foodId: food.id,
  grams: 100,
  date,
  meal: "54b21dd0-cddb-456d-81d2-82b24c630591",
  addedAt: updatedAt,
};
const getFood = () => food;
const personalTargets = { energy: 2000, protein: 50, carbohydrates: 200, totalFat: 60 };

afterEach(() => vi.unstubAllGlobals());

describe("Today widget snapshot", () => {
  it("writes Today's exact micro score and macro amounts, with the lowest measured nutrients first", async () => {
    const snapshot = buildTodayWidgetSnapshot(
      [entry, { ...entry, id: "yesterday", date: "2026-12-11" }],
      getFood, {}, personalTargets, date, 3, updatedAt,
    );
    const { totals } = computeTotals([entry], getFood);
    const micros = buildMicronutrientScore(totals, {}, true);
    const macros = buildMacroColumns(
      totals, selectDiaryTargets({}, personalTargets), true, false, hasPersonalMacroTargets({}, personalTargets),
    );

    expect(snapshot).toMatchObject({
      date, cutoffHour: 3, updatedAt,
      micro: { score: micros.score, covered: micros.covered, total: micros.total },
    });
    expect(snapshot.macros.map(({ id, grams, targetGrams, fill }) => ({ id, grams, targetGrams, fill }))).toEqual(
      macros.map(({ id, grams, targetGrams, fill }) => ({ id, grams, targetGrams, fill })),
    );
    expect(snapshot.macros.map(({ label, value, grams, targetGrams }) => [label, value, grams, targetGrams])).toEqual([
      ["Protein", "62 / 50 g", 62, 50], ["Carbs", "156 / 200 g", 156, 200], ["Fat", "42 / 60 g", 42, 60],
    ]);
    expect(snapshot.macros[0].fill).toBe(1);
    expect(snapshot.calories).toEqual({ value: "450", target: "2,000", fill: 0.225 });
    expect(snapshot.lowest.map(({ label }) => label)).toEqual(micros.lowLabels.slice(0, 4));
    expect(snapshot.lowest).toHaveLength(4);
    expect(snapshot.lowest.map(({ fill }) => fill)).toEqual(snapshot.lowest.map(({ fill }) => fill).sort((a, b) => a - b));
    expect(snapshot.lowest.every(({ value }) => /^<?\d+%$/.test(value))).toBe(true);

    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeNotifications: { syncTodayWidgetSnapshot: write } } });
    await syncTodayWidgetSnapshot(snapshot);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ snapshot });
    const json = JSON.stringify(write.mock.calls[0][0]);
    for (const privateValue of [food.name, entry.foodId, entry.id, entry.meal, "energy", '"macro":']) {
      expect(json).not.toContain(privateValue);
    }
  });

  it("sends the family split Today's ring draws, so the widget never works one out", () => {
    const snapshot = buildTodayWidgetSnapshot([entry], getFood, {}, personalTargets, date, 0, updatedAt);
    const { totals } = computeTotals([entry], getFood);
    const micros = buildMicronutrientScore(totals, {}, true);

    expect(snapshot.micro.families).toEqual([
      { id: "vitamin", ...micros.vitamins },
      { id: "mineral", ...micros.minerals },
      { id: "electrolyte", ...micros.electrolytes },
    ]);
    // The families are the whole ring: nothing is left out or counted twice.
    expect(snapshot.micro.families.reduce((sum, f) => sum + f.total, 0)).toBe(snapshot.micro.total);
    expect(snapshot.micro.families.reduce((sum, f) => sum + f.covered, 0)).toBe(snapshot.micro.covered);
    for (const reading of snapshot.lowest) {
      expect(reading.group).toBe(micros.segments.find((segment) => segment.id === reading.id)?.group);
    }
  });

  describe("the Ring card", () => {
    const eat = (grams: number, over: Partial<Food["per100g"]> = {}) => [
      [{ ...entry, grams }], () => ({ ...food, per100g: { ...food.per100g, ...over } }) as Food,
    ] as const;
    const ringOf = ([diary, resolve]: ReturnType<typeof eat>, targets: typeof personalTargets | null = personalTargets, profile = {}, hide = false) =>
      buildTodayWidgetSnapshot(diary, resolve, profile, targets, date, 0, updatedAt, hide).ring;

    it("shares the calories eaten between the macros by their energy, on a circle that is the goal", () => {
      const ring = ringOf(eat(100));
      // Protein 62 x 4 = 248, carbs 156 x 4 = 624, fat 42 x 9 = 378: 1,250 parts of the 450 eaten, on 2,000.
      expect(ring).toEqual({
        state: "under", eaten: "450", goal: "2,000", mark: null,
        arcs: [
          { id: "protein", from: 0, to: 0.0446 },
          { id: "carbohydrates", from: 0.0446, to: 0.157 },
          { id: "totalFat", from: 0.157, to: 0.225 },
        ],
        macros: [
          { id: "protein", label: "Protein", grams: 62, goal: 50 },
          { id: "carbohydrates", label: "Carbs", grams: 156, goal: 200 },
          { id: "totalFat", label: "Fat", grams: 42, goal: 60 },
        ],
      });
    });

    it("says goal met at the goal and not before, and draws where the goal was once the day is 5% past it", () => {
      const at = (energy: number) => ringOf(eat(100, { energy }));
      expect(at(1999)).toMatchObject({ state: "under", mark: null });
      expect(at(2000)).toMatchObject({ state: "reached", mark: null });
      expect(at(2000).arcs.at(-1)!.to).toBe(1);
      expect(at(2100)).toMatchObject({ state: "reached", mark: null });
      const past = at(2500);
      expect(past).toMatchObject({ state: "past", eaten: "2,500", goal: "2,000", mark: 0.8 });
      // Past the goal the circle is everything eaten, so nothing is cut off.
      expect(past.arcs[0]!.from).toBe(0);
      expect(past.arcs.at(-1)!.to).toBe(1);
    });

    it("has no goal in track-only and protein focus, and no macro goals without personal ones", () => {
      expect(ringOf(eat(100), personalTargets, { goal: "track-only" })).toMatchObject({ state: "no-goal", goal: null, mark: null });
      const focus = ringOf(eat(100), personalTargets, {}, true);
      expect(focus).toMatchObject({ state: "no-goal", goal: null });
      expect(focus.macros[0]).toMatchObject({ grams: 62, goal: 50 });
      // Without a goal the circle is what was eaten.
      expect(focus.arcs.at(-1)!.to).toBe(1);
      expect(ringOf(eat(100), null).macros.map(({ goal }) => goal)).toEqual([null, null, null]);
    });

    it("tells an empty day from an unknown one", () => {
      const empty = buildTodayWidgetSnapshot([], getFood, {}, personalTargets, date, 0, updatedAt).ring;
      expect(empty).toMatchObject({ state: "empty", eaten: "0", goal: "2,000", arcs: [], mark: null });
      expect(empty.macros.map(({ grams, goal }) => [grams, goal])).toEqual([[0, 50], [0, 200], [0, 60]]);

      const { energy: _energy, protein: _protein, ...rest } = food.per100g;
      const unknown = ringOf([[entry], () => ({ ...food, per100g: rest }) as Food]);
      expect(unknown).toMatchObject({ eaten: "—", arcs: [] });
      expect(unknown.macros[0]!.grams).toBeNull();
    });

    it("gives calories without macros an arc of their own", () => {
      const bare = { ...food, per100g: { energy: 500 } } as Food;
      expect(ringOf([[entry], () => bare]).arcs).toEqual([{ id: "other", from: 0, to: 0.25 }]);
    });
  });

  it("shows only grams without personalized targets, including track-only mode", () => {
    const defaultProfile = buildTodayWidgetSnapshot([entry], getFood, {}, null, date, 0, updatedAt);
    const trackOnly = buildTodayWidgetSnapshot([entry], getFood, { goal: "track-only" }, personalTargets, date, 0, updatedAt);
    for (const snapshot of [defaultProfile, trackOnly]) {
      expect(snapshot.macros[0]).toMatchObject({ grams: 62, targetGrams: null, value: "62 g" });
    }
  });

  it("shows calories the way Today does: no target in track-only or protein focus, none when unknown", () => {
    const build = (profile = {}, hide = false, resolve: () => Food = getFood) =>
      buildTodayWidgetSnapshot([entry], resolve, profile, personalTargets, date, 0, updatedAt, hide).calories;
    expect(build({ goal: "track-only" })).toEqual({ value: "450", target: null, fill: 0 });
    expect(build({}, true)).toEqual({ value: "450", target: null, fill: 0 });
    expect(build({}, false, () => ({ ...food, per100g: { ...food.per100g, energy: 2400 } }))).toEqual({ value: "2,400", target: "2,000", fill: 1 });
    const { energy: _energy, ...withoutEnergy } = food.per100g;
    expect(build({}, false, () => ({ ...food, per100g: withoutEnergy }) as Food)).toBeNull();
  });

  it("keeps empty days neutral even with personalized targets", () => {
    const snapshot = buildTodayWidgetSnapshot([], getFood, {}, personalTargets, date, 0, updatedAt);
    expect(snapshot.micro.score).toBeNull();
    expect(snapshot.lowest).toEqual([]);
    expect(snapshot.macros).toEqual([]);
    expect(snapshot.calories).toBeNull();
    expect(snapshot.ring.state).toBe("empty");
  });
});
