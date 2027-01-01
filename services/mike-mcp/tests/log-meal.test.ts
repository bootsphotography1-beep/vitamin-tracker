import { describe, expect, it } from "vitest";
import { CATALOG_MAP, LIT_PERCENT, mealCoverage, mealMoment, RING_NUTRIENT_ORDER } from "../src/app";
import { entryFromRow, entryToRow } from "../../../src/lib/sync/client";
import adapterSource from "../../../src/lib/sync/adapter.ts?raw";
import { unpackFoodId } from "../../../src/lib/sync/types";
import { SNAPSHOT_FOOD_PREFIX } from "../src/tools";
import { harness } from "./support/harness";

const OATS = "usda-173904";
const BANANA = "usda-173944";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function finiteOnly(per100g: Record<string, number | undefined>) {
  return Object.fromEntries(Object.entries(per100g).filter(([, v]) => typeof v === "number" && Number.isFinite(v)));
}

describe("log_meal writes exactly what the app's sync engine expects", () => {
  it("catalogue items: exact diary_days and diary_entries rows", async () => {
    const h = await harness({ now: "2026-12-08T12:30:00Z" });
    const r = await h.call("log_meal", {
      timezone: "UTC",
      items: [
        { name: "banana", grams: 118 },
        { name: "rolled oats", grams: 40, catalogue_id: OATS },
      ],
    });
    expect(r.isError).toBe(false);

    // diary_days: one row, the shape of DayRow
    expect(h.mock.tables.diary_days).toHaveLength(1);
    const day = h.mock.tables.diary_days[0];
    expect(day).toEqual({
      id: expect.stringMatching(UUID),
      owner_id: h.user.id,
      local_date: "2026-12-08",
      timezone: "UTC",
      completed_at: null,
      created_at: "2026-12-08T12:30:00.000Z",
      updated_at: "2026-12-08T12:30:00.000Z",
    });

    // diary_entries: exact rows
    expect(h.mock.tables.diary_entries).toHaveLength(2);
    const [banana, oats] = h.mock.tables.diary_entries as Record<string, any>[];
    const batch = banana.servings_snapshot.agent.batch;
    expect(batch).toMatch(UUID);
    expect(banana).toEqual({
      id: expect.stringMatching(UUID),
      owner_id: h.user.id,
      diary_day_id: day.id,
      client_entry_id: expect.stringMatching(/^agent:grant-A:[0-9a-f-]{36}$/),
      food_ref_type: "catalogue",
      food_ref_id: null,
      food_name: CATALOG_MAP[BANANA].name,
      food_qualifier: CATALOG_MAP[BANANA].qualifier ?? null,
      food_source: "usda",
      fdc_id: CATALOG_MAP[BANANA].fdcId,
      catalogue_version: null,
      per_100g_snapshot: finiteOnly(CATALOG_MAP[BANANA].per100g as never),
      servings_snapshot: { mike: { foodId: BANANA }, servings: CATALOG_MAP[BANANA].servings, agent: { client: "Claude", grantId: "grant-A", batch } },
      grams: 118,
      meal: "lunch", // 12:30 local, the app's mealMoment rule
      added_at: "2026-12-08T12:30:00.000Z",
      updated_at: "2026-12-08T12:30:00.000Z",
      edit_version: 1,
      deleted_at: null,
    });
    expect(oats.servings_snapshot.mike.foodId).toBe(OATS);
    expect(oats.grams).toBe(40);

    // idempotency keys are unique and namespaced by grant
    expect(new Set([banana.client_entry_id, oats.client_entry_id]).size).toBe(2);

    // the app's own codec accepts it unchanged, and recovers the app's local foodId from the packed snapshot
    const { id: _id, ...wire } = banana;
    const back = entryFromRow(banana as never, "2026-12-08", null);
    expect(unpackFoodId(back.servingsSnapshot)).toBe(BANANA);
    expect(back.refType).toBe("catalogue");
    expect(back.deletedAt).toBeNull();
    // same key set as the app's own writer produces (plus the client-chosen id)
    const reference = entryToRow(back, h.user.id, day.id as string, null, back.updatedAt);
    expect(Object.keys(wire).sort()).toEqual(Object.keys(reference).sort());
  });

  it("reports what was logged, day totals and 28-nutrient coverage computed by the app's own maths", async () => {
    const h = await harness();
    const r = await h.call("log_meal", { timezone: "UTC", meal: "breakfast", items: [{ name: "oats", grams: 40, catalogue_id: OATS }] });
    const f = CATALOG_MAP[OATS];
    expect(r.data.items[0]).toMatchObject({ source: "catalogue", match: "catalogue_id", confidence: "given", grams: 40, kcal: Math.round((f.per100g.energy! * 40) / 100) });
    expect(r.data.meal).toBe("breakfast");
    expect(r.data.day_totals.kcal).toBe(r.data.items[0].kcal);

    const totals = Object.fromEntries(Object.entries(f.per100g).map(([k, v]) => [k, { sum: (v as number) * 0.4 }]));
    const expectedLit = mealCoverage(totals as never).lit;
    expect(r.data.micronutrient_coverage).toMatchObject({ nutrients_reaching_10_percent_of_a_day: expectedLit, out_of: 28 });
    expect(RING_NUTRIENT_ORDER).toHaveLength(28);
    expect(LIT_PERCENT).toBe(10);
    expect(expectedLit).toBeGreaterThan(0);
  });

  it("defaults the meal from the person's LOCAL time using the app's mealMoment thresholds", async () => {
    const cases: [string, string, string][] = [
      ["2026-12-08T12:30:00Z", "Asia/Tokyo", "snacks"], // 21:30
      ["2026-12-08T12:30:00Z", "America/Los_Angeles", "breakfast"], // 04:30
      ["2026-12-08T12:30:00Z", "Europe/London", "lunch"], // 12:30
      ["2026-12-08T18:00:00Z", "Europe/London", "dinner"], // 18:00
      ["2026-12-08T15:00:00Z", "Europe/London", "snacks"], // 15:00 afternoon snack
    ];
    for (const [now, timezone, slot] of cases) {
      const h = await harness({ now });
      const r = await h.call("log_meal", { timezone, items: [{ name: "banana", grams: 100 }] });
      expect(r.data.meal, `${timezone} @ ${now}`).toBe(slot);
    }
    // and the rule really is the app's: spot-check against mealMoment itself
    expect(mealMoment(new Date(2001, 0, 15, 9, 0)).slot).toBe("breakfast");
    expect(mealMoment(new Date(2001, 0, 15, 19, 0)).slot).toBe("dinner");
  });

  it("uses the person's local date, not the server's", async () => {
    const h = await harness({ now: "2026-12-08T23:30:00Z" });
    await h.call("log_meal", { timezone: "Pacific/Auckland", items: [{ name: "banana", grams: 100 }] });
    expect(h.mock.tables.diary_days[0].local_date).toBe("2026-12-09"); // already tomorrow in Auckland
    expect(h.mock.tables.diary_days[0].timezone).toBe("Pacific/Auckland");
  });

  it("reuses an existing diary day instead of creating a second one", async () => {
    const h = await harness();
    await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] });
    await h.call("log_meal", { timezone: "UTC", items: [{ name: "apple", grams: 100 }] });
    expect(h.mock.tables.diary_days).toHaveLength(1);
    expect(new Set(h.mock.tables.diary_entries.map((e) => e.diary_day_id)).size).toBe(1);
    expect(h.mock.tables.diary_entries).toHaveLength(2);
  });

  it("falls back to the timezone already on the diary when none is given", async () => {
    const h = await harness({ now: "2026-12-08T12:30:00Z" });
    h.mock.tables.diary_days.push({ id: crypto.randomUUID(), owner_id: h.user.id, local_date: "2026-12-07", timezone: "Asia/Tokyo", completed_at: null, updated_at: "2026-12-07T00:00:00Z" });
    const r = await h.call("log_meal", { items: [{ name: "banana", grams: 100 }] });
    expect(r.data.meal).toBe("snacks");
    expect(h.mock.tables.diary_days.find((d) => d.local_date === "2026-12-08")?.timezone).toBe("Asia/Tokyo");
  });
});

describe("catalogue matching and the estimate fallback", () => {
  it("matches a plain name to the catalogue and reports the confidence", async () => {
    const h = await harness();
    const r = await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] });
    expect(r.data.items[0]).toMatchObject({ source: "catalogue", match: "name_match", confidence: "high", matched: expect.stringContaining("Banana") });
  });

  it("saves only explicitly requested items, even with a catalogue match, and keeps them after undo", async () => {
    const h = await harness();
    const args = { timezone: "UTC", request_id: "mixed-save", items: [
      { name: "banana", grams: 100, save_as_custom_food: true },
      { name: "Test mix", grams: 100, use_estimate: true, estimate: { kcal: 100, protein_g: 2, carbs_g: 14, fat_g: 4 } },
    ] };
    const result = await h.call("log_meal", args);
    expect(result.isError).toBe(false);
    expect(h.mock.tables.custom_foods.map((f) => f.name)).toEqual(["banana"]);
    expect(result.data.items.map((i: any) => i.saved_as_custom_food)).toEqual([true, false]);
    expect((await h.call("log_meal", args)).data.already_logged).toBe(true);
    expect((await h.call("undo_last")).data.custom_foods_removed).toBe(0);
    expect(h.mock.tables.custom_foods[0].deleted_at).toBeNull();
  });

  it("an explicit request creates one permanent custom food with all nutrients", async () => {
    const h = await harness();
    const r = await h.call("log_meal", {
      timezone: "UTC",
      meal: "dinner",
      items: [{ name: "grandma's lasagna", save_as_custom_food: true, grams: 300, estimate: { kcal: 540, protein_g: 30, carbs_g: 60, fat_g: 20, fiber_g: 4, micros: { calcium: 300, vitaminC: 6 } } }],
    });
    expect(r.isError).toBe(false);
    expect(r.data.items[0]).toMatchObject({ source: "agent_estimate", grams: 300, kcal: 540, protein_g: 30, carbs_g: 60, fat_g: 20 });

    const [food] = h.mock.tables.custom_foods as Record<string, any>[];
    expect(food).toEqual({
      id: expect.stringMatching(UUID),
      owner_id: h.user.id,
      client_entry_id: expect.stringMatching(/^agent:grant-A:/),
      name: "grandma's lasagna",
      per_serving: { energy: 540, protein: 30, carbohydrates: 60, totalFat: 20, fiber: 4, calcium: 300, vitaminC: 6 },
      serving_grams: 300,
      serving_label: "300 g",
      energy: 540,
      protein: 30,
      fiber: 4,
      calcium: 300,
      iron: null,
      magnesium: null,
      vitamin_c: 6,
      vitamin_d: null,
      vitamin_b12: null,
      folate_dfe: null,
      created_at: expect.any(String),
      updated_at: expect.any(String),
      edit_version: 1,
      deleted_at: null,
    });

    const [entry] = h.mock.tables.diary_entries as Record<string, any>[];
    expect(entry).toMatchObject({
      food_ref_type: "custom",
      food_ref_id: food.id,
      food_name: "grandma's lasagna",
      food_qualifier: "agent estimate",
      food_source: "label",
      fdc_id: null,
      catalogue_version: null,
      grams: 300,
      meal: "dinner",
    });
    // The diary retains the original portion scaled to 100 g even if the saved food changes.
    expect(entry.per_100g_snapshot).toEqual({ energy: 180, protein: 10, carbohydrates: 20, totalFat: 6.667, fiber: 1.333, calcium: 100, vitaminC: 2 });
    expect(entry.servings_snapshot).toEqual({
      mike: { foodId: `snap-${entry.client_entry_id}` },
      servings: [{ label: "300 g", grams: 300 }],
      agent: { client: "Claude", grantId: "grant-A", batch: expect.stringMatching(UUID), estimate: true, savedAsCustomFood: true },
    });
    // the packed food id is the app's own snapshot-food id, so the app rebuilds the food from the entry's FULL snapshot
    // (carbs, fat, micros) even on databases with only the legacy custom food columns.
    expect(unpackFoodId(entry.servings_snapshot)!.startsWith(SNAPSHOT_FOOD_PREFIX)).toBe(true);
    expect(adapterSource).toContain(`const SNAP_PREFIX = "${SNAPSHOT_FOOD_PREFIX}";`); // pinned to the app's own constant
  });

  it("prefers the catalogue over an estimate when the match is confident", async () => {
    const h = await harness();
    const r = await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100, estimate: { kcal: 1, protein_g: 0, carbs_g: 0, fat_g: 0 } }] });
    expect(r.data.items[0].source).toBe("catalogue");
    expect(h.mock.tables.custom_foods).toHaveLength(0);
  });

  it("refuses an invented catalogue_id and writes nothing", async () => {
    const h = await harness();
    const r = await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }, { name: "mystery", grams: 50, catalogue_id: "usda-0000000" }] });
    expect(r.isError).toBe(true);
    expect(r.data.error).toBe("unresolved_items");
    expect(h.mock.tables.diary_entries).toHaveLength(0);
    expect(h.mock.tables.diary_days).toHaveLength(0);
  });

  it("refuses an unmatched food with no estimate, and says what to do", async () => {
    const h = await harness();
    const r = await h.call("log_meal", { timezone: "UTC", items: [{ name: "blorp zibble", grams: 100 }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/search_foods/);
    expect(h.mock.tables.diary_entries).toHaveLength(0);
  });

  it("validates input: item count, grams range, timezone, date", async () => {
    const h = await harness();
    const many = Array.from({ length: 21 }, () => ({ name: "banana", grams: 10 }));
    expect((await h.call("log_meal", { items: many })).isError).toBe(true);
    expect((await h.call("log_meal", { items: [] })).isError).toBe(true);
    expect((await h.call("log_meal", { items: [{ name: "banana", grams: 0 }] })).isError).toBe(true);
    expect((await h.call("log_meal", { items: [{ name: "banana", grams: 3001 }] })).isError).toBe(true);
    expect((await h.call("log_meal", { meal: "brunch", items: [{ name: "banana", grams: 10 }] })).isError).toBe(true);
    expect((await h.call("log_meal", { timezone: "Mars/Olympus", items: [{ name: "banana", grams: 10 }] })).data.error).toBe("invalid_timezone");
    expect((await h.call("log_meal", { timezone: "UTC", date: "2026-02-30", items: [{ name: "banana", grams: 10 }] })).data.error).toBe("invalid_date");
    expect((await h.call("log_meal", { timezone: "UTC", date: "2027-01-15", items: [{ name: "banana", grams: 10 }] })).data.error).toBe("invalid_date");
    expect((await h.call("log_meal", { timezone: "UTC", date: "2024-01-01", items: [{ name: "banana", grams: 10 }] })).data.error).toBe("invalid_date");
    expect(h.mock.tables.diary_entries).toHaveLength(0);
  });

  it("logs to a past date when asked", async () => {
    const h = await harness();
    const r = await h.call("log_meal", { timezone: "UTC", date: "2026-12-06", meal: "dinner", items: [{ name: "banana", grams: 100 }] });
    expect(r.data.date).toBe("2026-12-06");
    expect(h.mock.tables.diary_days[0].local_date).toBe("2026-12-06");
  });
});
