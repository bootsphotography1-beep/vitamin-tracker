import { describe, expect, it } from "vitest";
import { CATALOG_MAP, filterFoods, CATALOG_FOODS, resolveEnergyTarget, cleanProfile } from "../src/app";
import { harness } from "./support/harness";
import { SupabaseMock } from "./support/supabase-mock";

describe("tool listing and agent instructions", () => {
  it("exposes exactly the documented tools, the prompt, and server instructions that tell agents what to do", async () => {
    const h = await harness();
    const tools = (await h.client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "delete_entry", "edit_active_exercise", "edit_active_set", "get_active_workout", "get_day", "get_exercise_history", "get_nutrition_history", "get_personal_records", "get_portion_references", "get_profile", "get_targets", "get_workout",
      "get_workout_details", "list_routines", "list_workouts", "log_meal", "log_workout", "quick_log", "search_foods", "undo_last",
    ]);
    const prompts = (await h.client.listPrompts()).prompts.map((p) => p.name);
    expect(prompts).toContain("log_food_photo");
    const instructions = h.client.getInstructions() ?? "";
    for (const must of ["search_foods", "log_meal", "ONE log_meal call", "never invent", "grams", "request_id"]) expect(instructions.toLowerCase()).toContain(must.toLowerCase());
    const prompt = await h.client.getPrompt({ name: "log_food_photo", arguments: { meal: "lunch" } });
    const text = (prompt.messages[0].content as { text: string }).text;
    expect(text).toMatch(/log_meal once/i);
    expect(text).toMatch(/request_id/);
    expect(text).toMatch(/do not search for each food first/i);
  });

  it("every tool describes itself and its arguments for an agent", async () => {
    const h = await harness();
    for (const t of (await h.client.listTools()).tools) {
      expect(t.description?.length ?? 0, t.name).toBeGreaterThan(40);
      for (const [name, schema] of Object.entries((t.inputSchema.properties ?? {}) as Record<string, { description?: string }>)) {
        expect(schema.description, `${t.name}.${name}`).toBeTruthy();
      }
    }
  });
});

describe("search_foods", () => {
  it("returns the app's own ranking with id, name, per-100 g macros and servings in grams", async () => {
    const h = await harness();
    const r = await h.call("search_foods", { query: "oat", limit: 3 });
    const expected = filterFoods([...CATALOG_FOODS], "oat", "all").slice(0, 3);
    expect(r.data.foods.map((f: { id: string }) => f.id)).toEqual(expected.map((f) => f.id));
    const oats = r.data.foods[0];
    expect(oats).toMatchObject({ id: "usda-173904", name: "Rolled oats, dry", per_100g: { kcal: 379, protein_g: 13.2 } });
    expect(oats.servings_g).toContainEqual({ label: "Serving (40 g)", grams: 40 });
    expect(h.mock.requests).toHaveLength(0); // read-only catalogue lookup never needs the database
  });

  it("defaults to 5 and caps at 20 results", async () => {
    const h = await harness();
    expect((await h.call("search_foods", { query: "chicken" })).data.count).toBe(5);
    expect((await h.call("search_foods", { query: "chicken", limit: 21 })).isError).toBe(true);
    expect((await h.call("search_foods", { query: "" })).isError).toBe(true);
  });
});

describe("scope enforcement", () => {
  it("a read-only grant can read but never write", async () => {
    const h = await harness({ scopes: ["diary:read"] });
    expect((await h.call("search_foods", { query: "banana" })).isError).toBe(false);
    expect((await h.call("get_day", { timezone: "UTC" })).isError).toBe(false);
    expect((await h.call("get_targets")).isError).toBe(false);
    for (const [name, args] of [
      ["log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] }],
      ["delete_entry", { entry_id: "00000000-0000-4000-8000-000000000009" }],
      ["undo_last", {}],
    ] as const) {
      const r = await h.call(name, args as never);
      expect(r.isError, name).toBe(true);
      expect(r.data, name).toMatchObject({ error: "insufficient_scope", required_scope: "diary:write" });
    }
    expect(h.mock.tables.diary_entries).toHaveLength(0);
    expect(h.mock.requests.filter((q) => q.method !== "GET")).toHaveLength(0);
    expect(h.budget.calls).toBe(0); // a denied write does not even spend rate-limit budget
  });

  it("a write-only grant can log but not read the diary back", async () => {
    const h = await harness({ scopes: ["diary:write"] });
    expect((await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] })).isError).toBe(false);
    for (const [name, args] of [["get_day", {}], ["get_targets", {}], ["search_foods", { query: "banana" }]] as const) {
      expect((await h.call(name, args as never)).data, name).toMatchObject({ error: "insufficient_scope", required_scope: "diary:read" });
    }
  });
});

describe("rate limit and failures", () => {
  it("stops writes once the grant's budget is spent, and writes nothing", async () => {
    const h = await harness({ limit: 2 });
    expect((await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] })).isError).toBe(false);
    expect((await h.call("log_meal", { timezone: "UTC", items: [{ name: "apple", grams: 100 }] })).isError).toBe(false);
    const third = await h.call("log_meal", { timezone: "UTC", items: [{ name: "tofu", grams: 100 }] });
    expect(third.isError).toBe(true);
    expect(third.data).toMatchObject({ error: "rate_limited", scope: "writes", retry_after: 90 });
    expect(h.mock.tables.diary_entries).toHaveLength(2);
    // reads are not rate limited
    expect((await h.call("get_day", { timezone: "UTC" })).isError).toBe(false);
  });

  it("a revoked or expired Supabase session tells the agent to reconnect, without leaking details", async () => {
    const h = await harness();
    h.mock.accessTokens.clear();
    const r = await h.call("get_day", { timezone: "UTC" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toBe("reconnect_required");
    expect(JSON.stringify(r)).not.toMatch(/jwt|PGRST|Bearer/i);
  });
});

describe("get_day and get_targets", () => {
  it("lists entries, totals, targets and the 5 biggest micronutrient gaps", async () => {
    const h = await harness();
    await h.call("log_meal", { timezone: "UTC", meal: "breakfast", items: [{ name: "oats", grams: 60, catalogue_id: "usda-173904" }, { name: "banana", grams: 118 }] });
    const r = await h.call("get_day", { timezone: "UTC" });
    expect(r.data.entries).toHaveLength(2);
    expect(r.data.entries[0]).toMatchObject({ name: "Rolled oats, dry", grams: 60, meal: "breakfast", by_agent: true });
    expect(r.data.entries[0].kcal).toBe(Math.round(CATALOG_MAP["usda-173904"].per100g.energy! * 0.6));
    expect(r.data.totals.kcal).toBe(r.data.entries[0].kcal + r.data.entries[1].kcal);
    expect(r.data.targets).toMatchObject({ source: "general", kcal: 2000 });
    expect(r.data.biggest_gaps).toHaveLength(5);
    const pct = r.data.biggest_gaps.map((g: { percent_of_day: number }) => g.percent_of_day);
    expect([...pct].sort((a, b) => a - b)).toEqual(pct);
  });

  it("returns an honest empty day", async () => {
    const h = await harness();
    const r = await h.call("get_day", { timezone: "UTC", date: "2026-12-01" });
    expect(r.data).toMatchObject({ entries: [], biggest_gaps: [], note: expect.stringContaining("Nothing") });
    expect(h.mock.tables.diary_days).toHaveLength(0); // reading never creates a day
  });

  it("get_targets falls back to FDA Daily Values and says so when no profile is synced", async () => {
    const h = await harness();
    const r = await h.call("get_targets");
    expect(r.data.source).toBe("general");
    expect(r.data.note).toMatch(/general FDA Daily Values/);
    expect(r.data.micronutrients).toHaveLength(28);
    expect(r.data.micronutrients.find((m: { id: string }) => m.id === "vitaminC")).toMatchObject({ target: 90, basis: "FDA Daily Value" });
  });

  it("get_targets uses the synced nutrition_profile document with the app's own estimate and DRI tables", async () => {
    const h = await harness();
    const value = { sex: "female", age: 34, heightCm: 168, weightKg: 64, activity: "moderate" };
    h.mock.tables.account_documents.push({ owner_id: h.user.id, doc_key: "nutrition_profile", body: { v: 1, value }, edit_version: 1 });
    const r = await h.call("get_targets");
    const expected = resolveEnergyTarget(cleanProfile(value));
    expect(r.data.source).toBe("profile");
    expect(r.data.kcal).toEqual({ target: expected.energy, basis: "personalized" });
    expect(r.data.micronutrients.find((m: { id: string }) => m.id === "vitaminC")).toMatchObject({ target: 75, basis: "DRI" }); // adult female RDA
    expect(r.data.micronutrients.find((m: { id: string }) => m.id === "iron")).toMatchObject({ basis: "DRI" });
  });

  it("ignores another person's profile (RLS), falling back to general values", async () => {
    const h = await harness();
    h.mock.tables.account_documents.push({ owner_id: crypto.randomUUID(), doc_key: "nutrition_profile", body: { v: 1, value: { sex: "male", age: 40, heightCm: 180, weightKg: 80, activity: "light" } }, edit_version: 1 });
    expect((await h.call("get_targets")).data.source).toBe("general");
  });
});

describe("undo_last and delete_entry touch only this grant's entries", () => {
  async function setup() {
    const mock = new SupabaseMock();
    const a = await harness({ mock, grantId: "grant-A" });
    const b = await harness({ mock, user: a.user, grantId: "grant-B" });
    // an entry the person logged themselves in the app
    await a.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] }); // will be treated as A's
    const dayId = mock.tables.diary_days[0].id;
    mock.tables.diary_entries.push({
      id: "11111111-1111-4111-8111-111111111111",
      owner_id: a.user.id, diary_day_id: dayId, client_entry_id: "app-entry-1", food_ref_type: "catalogue", food_ref_id: null,
      food_name: "Apple, with skin", food_qualifier: null, food_source: "usda", fdc_id: 171688, catalogue_version: null,
      per_100g_snapshot: { energy: 52 }, servings_snapshot: { mike: { foodId: "usda-171688" } }, grams: 150, meal: "snacks",
      added_at: "2026-12-08T09:00:00.000Z", updated_at: "2026-12-08T09:00:00.000Z", edit_version: 1, deleted_at: null,
    });
    return { mock, a, b };
  }

  it("undo_last removes only the most recent batch of THIS grant", async () => {
    const { mock, a, b } = await setup();
    a.setNow("2026-12-08T13:00:00Z");
    await a.call("log_meal", { timezone: "UTC", items: [{ name: "tofu", grams: 100 }, { name: "avocado", grams: 80 }] });
    b.setNow("2026-12-08T14:00:00Z"); // B logged LATER than A
    await b.call("log_meal", { timezone: "UTC", items: [{ name: "egg", grams: 50 }] });

    const r = await a.call("undo_last");
    expect(r.data.count).toBe(2); // A's tofu + avocado batch only
    const live = mock.tables.diary_entries.filter((e) => e.deleted_at == null).map((e) => e.food_name);
    expect(live).toContain("Apple, with skin"); // the app's own entry
    expect(live.some((n) => /egg/i.test(String(n)))).toBe(true); // grant B's entry
    expect(live.some((n) => /^Banana/.test(String(n)))).toBe(true); // A's EARLIER batch survives
    expect(live.some((n) => /tofu|avocado/i.test(String(n)))).toBe(false);

    // soft delete, in the app's CAS shape: only deleted_at / updated_at / edit_version change
    const gone = mock.tables.diary_entries.find((e) => /Tofu/.test(String(e.food_name))) as Record<string, any>;
    expect(gone.deleted_at).toBe("2026-12-08T13:00:00.000Z");
    expect(gone.edit_version).toBe(2);
  });

  it("delete_entry refuses entries from the app or from another grant, and deleting twice is harmless", async () => {
    const { mock, a, b } = await setup();
    const bLog = await b.call("log_meal", { timezone: "UTC", items: [{ name: "egg", grams: 50 }] });
    const bId = bLog.data.items[0].entry_id as string;
    const beforeIds = mock.tables.diary_entries.map((e) => `${e.id}:${e.edit_version}:${e.deleted_at}`);
    for (const id of ["11111111-1111-4111-8111-111111111111", bId, "22222222-2222-4222-8222-222222222222"]) {
      const r = await a.call("delete_entry", { entry_id: id });
      expect(r.data.error, id).toBe("not_found");
    }
    expect(mock.tables.diary_entries.map((e) => `${e.id}:${e.edit_version}:${e.deleted_at}`)).toEqual(beforeIds);

    const mine = (await a.call("get_day", { timezone: "UTC" })).data.entries.find((e: { by_agent: boolean }) => e.by_agent);
    expect((await a.call("delete_entry", { entry_id: mine.id })).isError).toBe(false);
    const again = await a.call("delete_entry", { entry_id: mine.id });
    expect(again.isError).toBe(false);
    expect(again.data).toMatchObject({ already_deleted: true }); // a retry is the same success, not not_found
    expect((await a.call("delete_entry", { entry_id: "not-a-uuid" })).isError).toBe(true);
  });

  it("undo_last with nothing to undo says so", async () => {
    const h = await harness();
    expect((await h.call("undo_last")).data.error).toBe("nothing_to_undo");
  });

  it("another person's entries are unreachable (RLS) even with their id", async () => {
    const mock = new SupabaseMock();
    const sam = await harness({ mock, grantId: "grant-A" });
    const bob = await harness({ mock, user: mock.addUser("bob@example.test"), grantId: "grant-A" }); // same grant id on purpose
    const logged = await sam.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] });
    const r = await bob.call("delete_entry", { entry_id: logged.data.items[0].entry_id });
    expect(r.data.error).toBe("not_found");
    expect(mock.tables.diary_entries[0].deleted_at).toBeNull();
  });
});

describe("daily read cap and the structured rate_limited result", () => {
  it("search_foods, get_day and get_targets stop at the cap, with retry_after in seconds and no database call", async () => {
    const h = await harness({ readLimit: 2, readRetryAfterSec: 1234 });
    expect((await h.call("search_foods", { query: "banana" })).isError).toBe(false);
    expect((await h.call("get_targets")).isError).toBe(false);
    const requestsBefore = h.mock.requests.length;
    for (const [name, args] of [["search_foods", { query: "banana" }], ["get_day", { timezone: "UTC" }], ["get_targets", {}]] as const) {
      const r = await h.call(name, args as never);
      expect(r.isError, name).toBe(true);
      expect(r.data, name).toEqual({ error: "rate_limited", scope: "reads", retry_after: 1234, message: expect.stringContaining("tell the person") });
      expect(r.text, name).toMatch(/Stop, tell the person/);
    }
    expect(h.mock.requests.length).toBe(requestsBefore); // a refused read never reaches Supabase
  });

  it("a log_meal with a request_id spends one read for its replay check, so a runaway retry loop stops too", async () => {
    const h = await harness({ readLimit: 1, readRetryAfterSec: 60 });
    expect((await h.call("log_meal", { request_id: "lunch-2026-12-08-a", timezone: "UTC", items: [{ name: "banana", grams: 100 }] })).isError).toBe(false);
    const again = await h.call("log_meal", { request_id: "lunch-2026-12-08-b", timezone: "UTC", items: [{ name: "apple", grams: 100 }] });
    expect(again.data).toMatchObject({ error: "rate_limited", scope: "reads", retry_after: 60 });
    expect(h.mock.tables.diary_entries).toHaveLength(1);
  });

  it("a write refusal is structured too: scope writes, retry_after in seconds", async () => {
    const h = await harness({ limit: 0 });
    const r = await h.call("log_meal", { timezone: "UTC", items: [{ name: "banana", grams: 100 }] });
    expect(r.isError).toBe(true);
    expect(r.data).toEqual({ error: "rate_limited", scope: "writes", retry_after: 90, message: expect.stringContaining("limit 60 per hour") });
  });
});
