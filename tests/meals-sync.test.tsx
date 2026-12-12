import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDocumentsSync, createMemoryStore, DOC_KEYS, type DocKey, type DocValues, type DocumentsLocal, type RestRequest } from "../src/lib/sync";
import {
  addMeal,
  archiveMeal,
  defaultMealConfig,
  mealName,
  mergeMealConfigs,
  moveMealBy,
  normalizeMealConfig,
  renameMeal,
  visibleMeals,
  type MealConfig,
  type MealRecord,
} from "../src/lib/diaryMeals";

/* The "diary_meals" account document: a list merged per meal id, the newer updatedAt winning a clash, an archived meal never
 * dropped, two devices converging. In-memory doubles only: no network, no accounts. */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const X1 = "aaaaaaaa-0000-4000-8000-000000000001";
const X2 = "aaaaaaaa-0000-4000-8000-000000000002";
const T = (n: number) => new Date(Date.UTC(2026, 11, 12, 12, 0, n)).toISOString();

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function server() {
  const rows: Row[] = [];
  const rest: RestRequest = async (method, _table, query, body) => {
    const q = Object.fromEntries(query.entries());
    if (method === "GET") return rows.filter((r) => `eq.${r.owner_id}` === q.owner_id).map((r) => ({ ...r }));
    if (method === "POST") {
      if (rows.some((r) => r.owner_id === body.owner_id && r.doc_key === body.doc_key)) return [];
      rows.push({ ...body });
      return [{ ...body }];
    }
    const match = rows.find((r) => `eq.${r.owner_id}` === q.owner_id && `eq.${r.doc_key}` === q.doc_key && `eq.${r.edit_version}` === q.edit_version);
    if (!match) return [];
    Object.assign(match, body);
    return [{ ...match }];
  };
  const meals = (owner: string): MealRecord[] | undefined => rows.find((r) => r.owner_id === owner && r.doc_key === "diary_meals")?.body.value;
  return { rows, rest, meals };
}

/** A device whose meals live in `config` (what getMealConfig / saveMealConfig hold). */
function device(config: MealConfig = defaultMealConfig()) {
  const state = { config, writes: 0 };
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = {
    read: () =>
      ({ nutrition_profile: {}, diet_preferences: { diet: "none", exclusions: [] }, custom_recipes: [], saved_portions: [], diary_meals: copy(state.config.meals) }) as DocValues,
    write: (key: DocKey, value: unknown) => {
      if (key !== "diary_meals") return;
      state.writes += 1;
      state.config = normalizeMealConfig({ v: 1, meals: copy(value) });
    },
  };
  return { state, local, store: createMemoryStore() };
}
const syncFor = (srv: ReturnType<typeof server>, owner: string, dev: ReturnType<typeof device>) =>
  createDocumentsSync({ ownerId: owner, rest: srv.rest, local: dev.local, store: dev.store, now: () => 1_700_000_000_000 });

function ok<R extends { ok: boolean }>(r: R): Extract<R, { ok: true }> {
  expect(r.ok).toBe(true);
  return r as Extract<R, { ok: true }>;
}
const names = (c: MealConfig) => visibleMeals(c).map((m) => mealName(c, m.id));

describe("diary_meals document", () => {
  it("is a registered document key and fits the account_documents doc_key check", () => {
    expect(DOC_KEYS).toContain("diary_meals");
    const sql = readFileSync(join(__dirname, "../supabase/migrations/202612040008_account_documents.sql"), "utf8");
    const pattern = /doc_key\s+~\s+'([^']+)'/.exec(sql)?.[1];
    expect(pattern).toBe("^[a-z][a-z0-9_]{0,47}$");
    expect(new RegExp(pattern as string).test("diary_meals")).toBe(true);
  });

  it("an untouched device pushes nothing (the four defaults say nothing)", async () => {
    const srv = server();
    const phone = device();
    const result = await syncFor(srv, A, phone).sync();
    expect(result.pushed).not.toContain("diary_meals");
    expect(srv.meals(A)).toBeUndefined();
  });

  it("push: an edited config goes to the account, archived meals included", async () => {
    const srv = server();
    let c = ok(addMeal(defaultMealConfig(), T(1), X1)).config;
    c = ok(renameMeal(c, "breakfast", "Brekkie", T(2))).config;
    c = ok(archiveMeal(c, "snacks", T(3))).config;
    const phone = device(c);
    const result = await syncFor(srv, A, phone).sync();
    expect(result.pushed).toContain("diary_meals");
    const pushed = srv.meals(A)!;
    expect(pushed.map((m) => m.id).sort()).toEqual(["breakfast", "dinner", "lunch", "snacks", X1].sort());
    expect(pushed.find((m) => m.id === "snacks")?.archivedAt).toBe(T(3));
    expect(pushed.find((m) => m.id === "breakfast")?.name).toBe("Brekkie");
  });

  it("pull: a fresh device takes the account's meals, in the account's order", async () => {
    const srv = server();
    let c = ok(addMeal(defaultMealConfig(), T(1), X1)).config;
    c = ok(moveMealBy(c, X1, -1, T(2))).config;
    await syncFor(srv, A, device(c)).sync();

    const laptop = device();
    const result = await syncFor(srv, A, laptop).sync();
    expect(result.pulled).toContain("diary_meals");
    expect(names(laptop.state.config)).toEqual(["Breakfast", "Lunch", "Dinner", "Meal 5", "Snacks"]);
  });

  it("merge per meal: a rename on one device and a hide on another both survive", async () => {
    const srv = server();
    const phone = device();
    const laptop = device();
    let c = ok(addMeal(phone.state.config, T(1), X1)).config;
    phone.state.config = c;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(names(laptop.state.config)).toContain("Meal 5");

    phone.state.config = ok(renameMeal(phone.state.config, "lunch", "Midday", T(10))).config;
    laptop.state.config = ok(archiveMeal(laptop.state.config, X1, T(11))).config;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();

    for (const dev of [phone, laptop]) {
      expect(mealName(dev.state.config, "lunch")).toBe("Midday");
      expect(visibleMeals(dev.state.config).some((m) => m.id === X1)).toBe(false);
      expect(dev.state.config.meals.find((m) => m.id === X1)?.archivedAt).toBe(T(11));
    }
  });

  it("the newer updatedAt wins a clash on the same meal, whichever device syncs first", async () => {
    const srv = server();
    const phone = device();
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    phone.state.config = ok(renameMeal(phone.state.config, "dinner", "Supper", T(20))).config;
    laptop.state.config = ok(renameMeal(laptop.state.config, "dinner", "Tea", T(30))).config;
    // The newer edit (Tea) is pushed first, the older one (Supper) arrives later and must not overwrite it.
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(mealName(phone.state.config, "dinner")).toBe("Tea");
    expect(mealName(laptop.state.config, "dinner")).toBe("Tea");
    expect(srv.meals(A)?.find((m) => m.id === "dinner")?.name).toBe("Tea");
  });

  it("an archived meal is never dropped by a sync, even when the other side has never seen it", async () => {
    const srv = server();
    let c = ok(addMeal(defaultMealConfig(), T(1), X1)).config;
    c = ok(addMeal(c, T(2), X2)).config;
    c = ok(archiveMeal(c, X1, T(3))).config;
    const phone = device(c);
    await syncFor(srv, A, phone).sync();

    const laptop = device(ok(renameMeal(defaultMealConfig(), "lunch", "Midday", T(5))).config);
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();

    for (const dev of [phone, laptop]) {
      expect(dev.state.config.meals.map((m) => m.id).sort()).toEqual(["breakfast", "dinner", "lunch", "snacks", X1, X2].sort());
      expect(dev.state.config.meals.find((m) => m.id === X1)?.archivedAt).toBe(T(3));
    }
    expect(srv.meals(A)!.some((m) => m.id === X1 && m.archivedAt === T(3))).toBe(true);
  });

  it("two devices reordering converge to one order", async () => {
    const srv = server();
    const phone = device();
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    // Same start (the four defaults); each moves a different meal.
    phone.state.config = ok(moveMealBy(phone.state.config, "dinner", -1, T(10))).config; // breakfast, dinner, lunch, snacks
    laptop.state.config = ok(moveMealBy(laptop.state.config, "snacks", -1, T(11))).config; // breakfast, lunch, snacks, dinner
    for (let i = 0; i < 3; i += 1) {
      await syncFor(srv, A, phone).sync();
      await syncFor(srv, A, laptop).sync();
    }
    const order = (c: MealConfig) => c.meals.map((m) => m.id);
    expect(order(phone.state.config)).toEqual(order(laptop.state.config));
    expect(order(phone.state.config).sort()).toEqual(["breakfast", "dinner", "lunch", "snacks"]);
    expect(srv.meals(A)!.map((m) => m.order).sort()).toEqual([0, 1, 2, 3]);
    // Further syncs change nothing.
    const before = JSON.stringify(phone.state.config);
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(JSON.stringify(phone.state.config)).toBe(before);
    expect(JSON.stringify(laptop.state.config)).toBe(before);
  });

  it("matches mergeMealConfigs on a clash (newer updatedAt per meal, orders normalised)", async () => {
    const srv = server();
    const remote = ok(renameMeal(defaultMealConfig(), "lunch", "Midday", T(40))).config;
    await syncFor(srv, A, device(remote)).sync();
    const local = ok(renameMeal(defaultMealConfig(), "lunch", "Noon", T(30))).config;
    const dev = device(local);
    await syncFor(srv, A, dev).sync();
    expect(dev.state.config).toEqual(mergeMealConfigs(local, remote));
    expect(mealName(dev.state.config, "lunch")).toBe("Midday");
  });

  it("another account on the same device sees the meals too (a device setting, not account content)", async () => {
    const srv = server();
    const phone = device(ok(renameMeal(defaultMealConfig(), "lunch", "Midday", T(5))).config);
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, B, phone).sync();
    expect(srv.meals(B)?.find((m) => m.id === "lunch")?.name).toBe("Midday");
    expect(mealName(phone.state.config, "lunch")).toBe("Midday");
  });
});
