import { describe, expect, it, vi } from "vitest";
import {
  compareShadowFoods,
  createShadowFoodStore,
  selectShadowFoodsForDay,
  shadowFoodFromRow,
  type ShadowFood,
  type ShadowFoodRow,
} from "../src/lib/shadowFoods";

/* S3 · shadow foods, store and grouping. Pure: no network, no React. */

const DAY = "2026-12-05";
const OWNER = "11111111-1111-4111-8111-111111111111";
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function food(overrides: Partial<ShadowFood> & { id: string }): ShadowFood {
  return {
    forDate: DAY,
    meal: "lunch",
    foodName: "Lentil soup",
    searchTerm: "lentil soup",
    fdcId: null,
    replacesFoodName: null,
    reason: null,
    status: "pending",
    createdAt: "2026-12-05T08:00:00.000Z",
    updatedAt: "2026-12-05T08:00:00.000Z",
    ...overrides,
  };
}

describe("selectShadowFoodsForDay · grouping by meal", () => {
  it("groups the day's pending foods by meal, with every meal key present", () => {
    const rows = [
      food({ id: uid(1), meal: "breakfast", foodName: "Oats" }),
      food({ id: uid(2), meal: "lunch", foodName: "Soup" }),
      food({ id: uid(3), meal: "dinner", foodName: "Salmon" }),
    ];
    const day = selectShadowFoodsForDay(rows, DAY);
    expect(Object.keys(day.byMeal).sort()).toEqual(["breakfast", "dinner", "lunch", "snacks"]);
    expect(day.byMeal.breakfast.map((f) => f.foodName)).toEqual(["Oats"]);
    expect(day.byMeal.lunch.map((f) => f.foodName)).toEqual(["Soup"]);
    expect(day.byMeal.dinner.map((f) => f.foodName)).toEqual(["Salmon"]);
    expect(day.byMeal.snacks).toEqual([]);
    expect(day.unassigned).toEqual([]);
    expect(day.count).toBe(3);
    expect(day.all).toHaveLength(3);
  });

  it("a suggestion with meal null is unassigned, not dropped and not put under a meal", () => {
    const day = selectShadowFoodsForDay([food({ id: uid(1), meal: null, foodName: "Apple" })], DAY);
    expect(day.unassigned.map((f) => f.foodName)).toEqual(["Apple"]);
    expect(Object.values(day.byMeal).flat()).toEqual([]);
    expect(day.all.map((f) => f.foodName)).toEqual(["Apple"]);
    expect(day.count).toBe(1);
  });

  it("shows only the given day's PENDING suggestions", () => {
    const rows = [
      food({ id: uid(1), foodName: "Today" }),
      food({ id: uid(2), forDate: "2026-12-04", foodName: "Yesterday" }),
      food({ id: uid(3), forDate: "2026-12-06", foodName: "Tomorrow" }),
      food({ id: uid(4), status: "added", foodName: "Added" }),
      food({ id: uid(5), status: "dismissed", foodName: "Dismissed" }),
    ];
    const day = selectShadowFoodsForDay(rows, DAY);
    expect(day.all.map((f) => f.foodName)).toEqual(["Today"]);
    expect(selectShadowFoodsForDay(rows, "2026-12-07").count).toBe(0);
  });

  it("orders by created_at, then food name, then id, whatever order the rows arrive in", () => {
    const rows = [
      food({ id: uid(4), createdAt: "2026-12-05T09:00:00.000Z", foodName: "Bagel" }),
      food({ id: uid(3), createdAt: "2026-12-05T08:00:00.000Z", foodName: "Zucchini" }),
      food({ id: uid(1), createdAt: "2026-12-05T08:00:00.000Z", foodName: "Apple" }),
      food({ id: uid(2), createdAt: "2026-12-05T08:00:00.000Z", foodName: "Apple" }),
    ];
    const names = selectShadowFoodsForDay(rows, DAY).all.map((f) => `${f.createdAt.slice(11, 16)} ${f.foodName} ${f.id.slice(-1)}`);
    expect(names).toEqual(["08:00 Apple 1", "08:00 Apple 2", "08:00 Zucchini 3", "09:00 Bagel 4"]);
    expect(selectShadowFoodsForDay([...rows].reverse(), DAY).all.map((f) => f.id)).toEqual(selectShadowFoodsForDay(rows, DAY).all.map((f) => f.id));
    expect(compareShadowFoods(rows[0], rows[0])).toBe(0);
  });

  it("an unknown meal from the server is kept as unassigned rather than lost", () => {
    const mapped = shadowFoodFromRow({
      id: uid(1),
      owner_id: OWNER,
      source: "blood-buddy",
      for_date: DAY,
      meal: "brunch",
      food_name: "Eggs",
      search_term: "eggs",
      fdc_id: null,
      replaces_food_name: null,
      reason: null,
      status: "pending",
      created_at: "2026-12-05T08:00:00.000Z",
      updated_at: "2026-12-05T08:00:00.000Z",
    } as ShadowFoodRow);
    expect(mapped?.meal).toBeNull();
    expect(selectShadowFoodsForDay([mapped!], DAY).unassigned).toHaveLength(1);
  });
});

describe("createShadowFoodStore · observable and immutable", () => {
  it("notifies subscribers on change, and not on a no-op", () => {
    const store = createShadowFoodStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.setRows([food({ id: uid(1) })]);
    expect(listener).toHaveBeenCalledTimes(1);
    store.setLoading(false); // already false: no change, no notification
    store.bind(null); // already unbound: no change
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    store.setRows([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("every write installs a new snapshot object (safe for useSyncExternalStore)", () => {
    const store = createShadowFoodStore();
    const before = store.getSnapshot();
    store.bind(OWNER);
    const bound = store.getSnapshot();
    expect(bound).not.toBe(before);
    expect(store.getSnapshot()).toBe(bound); // reading does not change it
    store.setRows([food({ id: uid(1) })]);
    expect(bound.rows).toEqual([]); // the old snapshot is untouched
  });

  it("bind to another owner drops every row; clear drops them and the owner", () => {
    const store = createShadowFoodStore();
    store.bind(OWNER);
    store.setRows([food({ id: uid(1) })]);
    store.bind(OWNER); // same owner: kept
    expect(store.getSnapshot().rows).toHaveLength(1);
    store.bind("22222222-2222-4222-8222-222222222222");
    expect(store.getSnapshot()).toMatchObject({ ownerId: "22222222-2222-4222-8222-222222222222", rows: [] });
    store.setRows([food({ id: uid(2) })]);
    store.clear();
    expect(store.getSnapshot()).toMatchObject({ ownerId: null, rows: [], loading: false });
  });

  it("removeRow returns the removed row; putRow restores it without duplicating", () => {
    const store = createShadowFoodStore();
    store.setRows([food({ id: uid(1), foodName: "A" }), food({ id: uid(2), foodName: "B" })]);
    const removed = store.removeRow(uid(1));
    expect(removed?.foodName).toBe("A");
    expect(store.removeRow(uid(1))).toBeNull();
    expect(store.getSnapshot().rows.map((r) => r.id)).toEqual([uid(2)]);
    store.putRow(removed!);
    store.putRow(removed!);
    expect(store.getSnapshot().rows.map((r) => r.foodName)).toEqual(["A", "B"]); // same created_at: by name
    expect(store.getSnapshot().rows.filter((r) => r.id === uid(1))).toHaveLength(1);
  });

  it("setRows sorts into the stable order", () => {
    const store = createShadowFoodStore();
    store.setRows([food({ id: uid(2), createdAt: "2026-12-05T10:00:00.000Z" }), food({ id: uid(1), createdAt: "2026-12-05T06:00:00.000Z" })]);
    expect(store.getSnapshot().rows.map((r) => r.id)).toEqual([uid(1), uid(2)]);
  });
});
