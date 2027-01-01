import { describe, expect, it, vi } from "vitest";
import { harness, type Harness } from "./support/harness";
import { SupabaseMock } from "./support/supabase-mock";

const RID = "lunch-2026-12-08-a";
const BANANA = { name: "banana", grams: 118 };
const LASAGNA = { save_as_custom_food: true, name: "grandma's lasagna", grams: 300, estimate: { kcal: 540, protein_g: 30, carbs_g: 60, fat_g: 20, fiber_g: 4 } };
const ITEMS = [BANANA, LASAGNA];

const ids = (data: { items: { entry_id: string }[] }) => data.items.map((i) => i.entry_id);
const liveEntries = (h: Harness) => h.mock.tables.diary_entries.filter((e) => e.deleted_at == null);
const customFood = (h: Harness, id: string) => h.mock.tables.custom_foods.find((f) => f.id === id) as Record<string, any>;

/** An entry the app itself wrote, using an agent's estimate food: it keeps that food alive after the agent's own entry is removed. */
function appEntryUsing(h: Harness, customId: string): Record<string, unknown> {
  return {
    id: crypto.randomUUID(),
    owner_id: h.user.id,
    diary_day_id: h.mock.tables.diary_days[0].id,
    client_entry_id: "app-entry-shared",
    food_ref_type: "custom",
    food_ref_id: customId,
    food_name: "grandma's lasagna",
    food_qualifier: null,
    food_source: "label",
    fdc_id: null,
    catalogue_version: null,
    per_100g_snapshot: { energy: 180 },
    servings_snapshot: { mike: { foodId: "snap-app-entry-shared" } },
    grams: 300,
    meal: "dinner",
    added_at: "2026-12-08T10:00:00.000Z",
    updated_at: "2026-12-08T10:00:00.000Z",
    edit_version: 1,
    deleted_at: null,
  };
}

describe("log_meal request_id: a retry is a replay, never a second meal", () => {
  it("a replay returns the original meal with already_logged, writes nothing and spends no write budget", async () => {
    const h = await harness({ limit: 1 }); // budget for exactly one write
    const first = await h.call("log_meal", { request_id: RID, timezone: "UTC", meal: "lunch", items: ITEMS });
    expect(first.isError).toBe(false);
    expect(first.data.already_logged).toBe(false);

    const replay = await h.call("log_meal", { request_id: RID, timezone: "UTC", meal: "lunch", items: ITEMS });
    expect(replay.isError).toBe(false); // would be rate_limited if the replay had spent the budget
    expect(replay.data.already_logged).toBe(true);
    expect(h.budget.calls).toBe(1);

    expect(h.mock.tables.diary_entries).toHaveLength(2);
    expect(h.mock.tables.custom_foods).toHaveLength(1);
    expect(h.mock.tables.diary_days).toHaveLength(1);
    expect(ids(replay.data)).toEqual(ids(first.data));
    expect(replay.data.day_totals).toEqual(first.data.day_totals);
    expect(replay.data.meal_totals).toEqual(first.data.meal_totals);
    expect(Object.keys(replay.data).sort()).toEqual(Object.keys(first.data).sort()); // same result shape
  });

  it("a replay keeps the day and meal it was first logged to, even if the defaults would now differ", async () => {
    const h = await harness({ now: "2026-12-08T12:30:00Z" });
    await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [BANANA] }); // lunch, by local time
    h.setNow("2026-12-09T09:00:00Z"); // tomorrow, and breakfast by the clock
    const replay = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [BANANA] });
    expect(replay.data).toMatchObject({ already_logged: true, date: "2026-12-08", meal: "lunch" });
    expect(h.mock.tables.diary_days).toHaveLength(1);
    expect(h.mock.tables.diary_entries).toHaveLength(1);
  });

  it("a new request_id is still rate limited once the write budget is spent", async () => {
    const h = await harness({ limit: 1 });
    await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [BANANA] });
    const fresh = await h.call("log_meal", { request_id: "dinner-2026-12-08-b", timezone: "UTC", items: [BANANA] });
    expect(fresh.isError).toBe(true);
    expect(fresh.data).toMatchObject({ error: "rate_limited" });
    expect(h.mock.tables.diary_entries).toHaveLength(1);
  });

  it("a different request_id logs a new meal", async () => {
    const h = await harness();
    const a = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [BANANA] });
    const b = await h.call("log_meal", { request_id: "dinner-2026-12-08-b", timezone: "UTC", items: [BANANA] });
    expect(b.data.already_logged).toBe(false);
    expect(ids(b.data)[0]).not.toBe(ids(a.data)[0]);
    expect(h.mock.tables.diary_entries).toHaveLength(2);
  });

  it("without a request_id every call is a new meal, as before", async () => {
    const h = await harness();
    const a = await h.call("log_meal", { timezone: "UTC", items: [BANANA] });
    const b = await h.call("log_meal", { timezone: "UTC", items: [BANANA] });
    expect(a.data.already_logged).toBe(false);
    expect(b.data.already_logged).toBe(false);
    expect(h.mock.tables.diary_entries).toHaveLength(2);
  });

  it("saves on older databases without per_serving and keeps full nutrients on the entry", async () => {
    const mock = new SupabaseMock();
    const request = mock.fetch;
    vi.spyOn(mock, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/custom_foods") && String(init?.body).includes('"per_serving"')) {
        return Response.json({ code: "PGRST204" }, { status: 400 });
      }
      return request(url, init);
    });
    const h = await harness({ mock });
    const result = await h.call("log_meal", { timezone: "UTC", items: [LASAGNA] });
    expect(result.isError).toBe(false);
    expect(mock.tables.custom_foods).toHaveLength(1);
    expect(mock.tables.custom_foods[0].per_serving).toBeUndefined();
    expect(mock.tables.diary_entries[0].per_100g_snapshot).toMatchObject({ carbohydrates: 20 });
  });

  it("a retry after a failure that stored the custom food but not the entry reuses that custom food", async () => {
    const h = await harness();
    await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [LASAGNA] });
    const customId = h.mock.tables.custom_foods[0].id as string;
    h.mock.tables.diary_entries.splice(0); // simulate: the entry write never happened

    const retry = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [LASAGNA] });
    expect(retry.isError).toBe(false);
    expect(retry.data.already_logged).toBe(false); // nothing was in the diary, so this is a real write
    expect(h.mock.tables.custom_foods).toHaveLength(1); // reused, not duplicated
    expect(h.mock.tables.diary_entries).toHaveLength(1);
    expect(h.mock.tables.diary_entries[0].food_ref_id).toBe(customId);
  });

  it("when a parallel call wrote the meal first, this call answers with it instead of duplicating it", async () => {
    const h = await harness();
    const first = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: ITEMS });
    // this call's first look at the diary misses the rows the parallel call has just written
    const db = h.ctx.db;
    const lookup = db.listEntriesByClientIds.bind(db);
    let missed = false;
    db.listEntriesByClientIds = async (keys) => {
      if (!missed) {
        missed = true;
        return [];
      }
      return lookup(keys);
    };

    const second = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: ITEMS });
    expect(second.isError).toBe(false);
    expect(second.data.already_logged).toBe(true);
    expect(ids(second.data)).toEqual(ids(first.data));
    expect(h.mock.tables.diary_entries).toHaveLength(2);
    expect(h.mock.tables.custom_foods).toHaveLength(1);
  });

  it("refuses a request_id reused for different foods, and writes nothing", async () => {
    const h = await harness();
    await h.call("log_meal", { request_id: RID, timezone: "UTC", items: ITEMS });
    const r = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [{ name: "banana", grams: 200 }, LASAGNA] });
    expect(r.isError).toBe(true);
    expect(r.data.error).toBe("request_id_reused");
    expect(h.mock.tables.diary_entries).toHaveLength(2);
    expect(h.mock.tables.custom_foods).toHaveLength(1);
  });

  it("refuses a request_id reused for a different number of foods", async () => {
    const h = await harness();
    await h.call("log_meal", { request_id: RID, timezone: "UTC", items: ITEMS });
    const r = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: [BANANA] });
    expect(r.data.error).toBe("request_id_reused");
    expect(h.mock.tables.diary_entries).toHaveLength(2);
  });

  it("a replay of a meal that was since undone is refused, and does not bring it back", async () => {
    const h = await harness();
    await h.call("log_meal", { request_id: RID, timezone: "UTC", items: ITEMS });
    expect((await h.call("undo_last")).data.count).toBe(2);
    const r = await h.call("log_meal", { request_id: RID, timezone: "UTC", items: ITEMS });
    expect(r.isError).toBe(true);
    expect(r.data.error).toBe("request_id_removed");
    expect(liveEntries(h)).toHaveLength(0);
  });

  it("rejects a request_id that is too short, too long or has other characters, and advertises it to agents", async () => {
    const h = await harness();
    for (const request_id of ["short", "x".repeat(65), "has space here", "semi;colon-id"]) {
      const r = await h.call("log_meal", { request_id, timezone: "UTC", items: [BANANA] });
      expect(r.isError, request_id).toBe(true);
    }
    expect(h.mock.tables.diary_entries).toHaveLength(0);
    const logMeal = (await h.client.listTools()).tools.find((t) => t.name === "log_meal");
    const schema = logMeal?.inputSchema.properties?.request_id as { description?: string } | undefined;
    expect(schema?.description).toMatch(/a unique id for this meal; reuse it when you retry the same call/);
  });
});

// Rows from before explicit saves have no savedAsCustomFood marker.
function markLegacy(h: Harness) {
  for (const row of h.mock.tables.diary_entries) {
    delete (row.servings_snapshot as { agent: { savedAsCustomFood?: boolean } }).agent.savedAsCustomFood;
  }
}

describe("undo and delete remove the estimate foods they orphan, and nothing else", () => {
  it("undo_last soft-deletes an estimate food only that meal used, and keeps one another live entry still uses", async () => {
    const h = await harness({ now: "2026-12-08T12:30:00Z" });
    await h.call("log_meal", { timezone: "UTC", items: [LASAGNA] }); // meal A
    const orphanId = h.mock.tables.custom_foods[0].id as string;

    h.setNow("2026-12-08T13:00:00Z");
    await h.call("log_meal", { timezone: "UTC", items: [{ ...LASAGNA, grams: 250 }] }); // meal B
    markLegacy(h);
    const sharedId = h.mock.tables.custom_foods[1].id as string;
    h.mock.tables.diary_entries.push(appEntryUsing(h, sharedId)); // the app also uses meal B's food

    const undoB = await h.call("undo_last");
    expect(undoB.data).toMatchObject({ count: 1, custom_foods_removed: 0 });
    expect(customFood(h, sharedId).deleted_at).toBeNull();
    expect(customFood(h, orphanId).deleted_at).toBeNull(); // meal A is not undone yet

    const undoA = await h.call("undo_last");
    expect(undoA.data).toMatchObject({ count: 1, custom_foods_removed: 1 });
    expect(customFood(h, orphanId)).toMatchObject({ deleted_at: "2026-12-08T13:00:00.000Z", edit_version: 2 });
    expect(customFood(h, sharedId).deleted_at).toBeNull();
    expect(liveEntries(h).map((e) => e.client_entry_id)).toEqual(["app-entry-shared"]);
  });

  it("delete_entry soft-deletes the estimate food it leaves unused and keeps the rest of the meal", async () => {
    const h = await harness();
    const logged = await h.call("log_meal", { timezone: "UTC", items: ITEMS });
    const customId = h.mock.tables.custom_foods[0].id as string;

    markLegacy(h);
    const r = await h.call("delete_entry", { entry_id: logged.data.items[1].entry_id });
    expect(r.data).toMatchObject({ already_deleted: false });
    expect(customFood(h, customId).deleted_at).not.toBeNull();
    expect(liveEntries(h).map((e) => e.food_name)).toEqual([expect.stringMatching(/^Banana/)]); // the rest of the meal survives
  });

  it("delete_entry is idempotent: a second delete succeeds and changes nothing", async () => {
    const h = await harness();
    const logged = await h.call("log_meal", { timezone: "UTC", items: [BANANA] });
    const id = logged.data.items[0].entry_id;
    expect((await h.call("delete_entry", { entry_id: id })).data).toMatchObject({ already_deleted: false });

    const row = () => h.mock.tables.diary_entries[0];
    const before = { deleted_at: row().deleted_at, edit_version: row().edit_version };
    const second = await h.call("delete_entry", { entry_id: id });
    expect(second.isError).toBe(false);
    expect(second.data).toMatchObject({ already_deleted: true, deleted: [{ entry_id: id }] });
    expect({ deleted_at: row().deleted_at, edit_version: row().edit_version }).toEqual(before);
    expect(row().edit_version).toBe(2);
  });

  it("delete_entry still returns not_found for another grant's entry, even one that is already deleted", async () => {
    const mock = new SupabaseMock();
    const a = await harness({ mock, grantId: "grant-A" });
    const b = await harness({ mock, user: a.user, grantId: "grant-B" });
    const logged = await b.call("log_meal", { timezone: "UTC", items: [BANANA] });
    const bId = logged.data.items[0].entry_id as string;
    expect((await b.call("delete_entry", { entry_id: bId })).isError).toBe(false);

    const r = await a.call("delete_entry", { entry_id: bId });
    expect(r.data.error).toBe("not_found");
    expect(mock.tables.diary_entries[0].edit_version).toBe(2); // untouched by A
  });
});
