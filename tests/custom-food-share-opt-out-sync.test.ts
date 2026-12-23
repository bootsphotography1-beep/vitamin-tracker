import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getFoodResolver } from "../src/lib/foods";
import { enqueueCustomFoodVerification, getVerificationStatus } from "../src/lib/foodVerification/outbox";
import { setFoodVerifyEnabledForTests } from "../src/lib/foodVerification/config";
import type { CustomFood } from "../src/lib/storage";
import {
  createSyncClient,
  customFoodFromRow,
  customFoodToRow,
  customFromSync,
  customToSync,
  sameCustomContent,
  type CustomFoodRow,
  type SyncCustomFood,
} from "../src/lib/sync";
import { applyRemoteBatch, emptyShadow, observeLocal, type AdapterContext, type LocalSnapshot } from "../src/lib/sync/adapter";

/* "Don't add to public database" was kept on the phone that set it (SyncCustomFood.extra is never sent), so a second signed-in
 * device got the food without it and submitted it. It now travels in custom_foods.share_opt_out (20261223010000), and a device
 * that does not know the choice stays private. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const T0 = Date.parse("2026-12-23T12:00:00.000Z");
const ctx = (at = T0): AdapterContext => ({ lookupFor: getFoodResolver, now: at });
const snap = (...customFoods: CustomFood[]): LocalSnapshot => ({ diary: [], customFoods });
const soup = (extra: Partial<CustomFood> = {}): CustomFood => ({
  id: "cf-soup", name: "Nan's soup", servingGrams: 300, servingLabel: "300 g", servingAmount: 300, servingUnitId: "g",
  perServing: { energy: 210, protein: 9, carbohydrates: 24, totalFat: 8 }, createdAt: T0, ...extra,
});

/** The account's row, on a server with or without the column. */
function onServer(food: SyncCustomFood, column = true): CustomFoodRow {
  const row = customFoodToRow(food, OWNER, food.updatedAt);
  if (!column) delete row.share_opt_out;
  else row.share_opt_out ??= null;
  return row;
}

function secondDevice(row: CustomFoodRow) {
  const shadow = emptyShadow();
  const result = applyRemoteBatch(shadow, snap(), { customFoods: [customFoodFromRow(row)], days: [], entries: [] }, ctx());
  return { shadow, local: result.local, food: result.local.customFoods[0] };
}
const submits = (food: CustomFood) => enqueueCustomFoodVerification(food, { autoFlush: false }) === "pending";

beforeEach(() => {
  localStorage.clear();
  setFoodVerifyEnabledForTests(true); // off by default, which would make every "stays private" check pass for nothing
});
afterEach(() => setFoodVerifyEnabledForTests(null));

describe("the opt-out reaches a second device", () => {
  it("is sent with the food, and the second device keeps it private", () => {
    const [sent] = observeLocal(emptyShadow(), null, snap(soup({ shareOptOut: true })), ctx()).customFoods;
    const row = onServer(sent);
    expect(row.share_opt_out).toBe(true);
    const { food } = secondDevice(row);
    expect(food.shareOptOut).toBe(true);
    expect(submits(food)).toBe(false);
    expect(getVerificationStatus(food.id)).toBeNull();
  });

  it("a food left shareable stays shareable", () => {
    const [sent] = observeLocal(emptyShadow(), null, snap(soup()), ctx()).customFoods;
    const { food } = secondDevice(onServer(sent));
    expect(food.shareOptOut).toBeUndefined();
    expect(food.shareUnknown).toBeUndefined();
    expect(submits(food)).toBe(true);
  });

  it("stays private on the second device when that device edits the food and sends it back", () => {
    const [sent] = observeLocal(emptyShadow(), null, snap(soup({ shareOptOut: true })), ctx()).customFoods;
    const { shadow, local, food } = secondDevice(onServer(sent));
    const [edited] = observeLocal(shadow, local, snap({ ...food, name: "Soup" }), ctx(T0 + 1)).customFoods;
    expect(customFoodToRow(edited, OWNER, edited.updatedAt).share_opt_out).toBe(true);
  });

  it("quick macro entries arrive private too", () => {
    const [sent] = observeLocal(emptyShadow(), null, snap(soup({ quickMacro: true })), ctx()).customFoods;
    const { food } = secondDevice(onServer(sent));
    expect(submits(food)).toBe(false);
  });
});

describe("when the account does not know the choice", () => {
  it.each([["a server without the column", false], ["a row nobody answered for", true]])("%s: the second device stays private and claims nothing", (_, column) => {
    const sent = customToSync(soup(), { editVersion: 1, updatedAt: new Date(T0).toISOString(), deletedAt: null });
    delete sent.shareOptOut;
    const { shadow, local, food } = secondDevice(onServer(sent, column));
    expect(food.shareUnknown).toBe(true);
    expect(submits(food)).toBe(false);
    expect(submits({ ...food, gtinUpc: "012345678905" })).toBe(false);
    // Editing it there must not answer for the person.
    const [edited] = observeLocal(shadow, local, snap({ ...food, name: "Soup" }), ctx(T0 + 1)).customFoods;
    expect("share_opt_out" in customFoodToRow(edited, OWNER, edited.updatedAt)).toBe(false);
  });

  it("the answer clears the unknown once it arrives", () => {
    const base = { updatedAt: new Date(T0).toISOString(), deletedAt: null };
    const { shadow, local } = secondDevice(onServer(customToSync(soup({ shareUnknown: true }), { editVersion: 1, ...base })));
    const answer = onServer(customToSync(soup({ shareOptOut: true }), { editVersion: 2, ...base }));
    const food = applyRemoteBatch(shadow, local, { customFoods: [customFoodFromRow(answer)], days: [], entries: [] }, ctx()).local.customFoods[0];
    expect(food).toMatchObject({ shareOptOut: true });
    expect(food.shareUnknown).toBeUndefined();
  });
});

describe("opt-outs made before this build or before the migration", () => {
  const opted = soup({ shareOptOut: true });
  const before = () => {
    const shadow = emptyShadow();
    const known = customToSync(opted, { editVersion: 1, updatedAt: new Date(T0).toISOString(), deletedAt: null });
    delete known.shareOptOut;
    shadow.customs[opted.id] = known;
    return shadow;
  };

  it("are sent once, at the next start", () => {
    const shadow = before();
    const [sent] = observeLocal(shadow, null, snap(opted), ctx()).customFoods;
    expect(sent).toMatchObject({ shareOptOut: true, editVersion: 2 });
    expect(observeLocal(shadow, null, snap(opted), ctx(T0 + 1)).customFoods).toEqual([]);
  });

  it("foods without an opt-out are not re-sent", () => {
    const shadow = before();
    shadow.customs[opted.id].extra = undefined;
    expect(observeLocal(shadow, null, snap(soup()), ctx()).customFoods).toEqual([]);
  });

  it("are sent again when the column appears later and is empty, but never while it is missing", () => {
    const shadow = before();
    const [sent] = observeLocal(shadow, null, snap(opted), ctx()).customFoods;
    applyRemoteBatch(shadow, snap(opted), { customFoods: [customFoodFromRow(onServer(sent, false))], days: [], entries: [] }, ctx());
    expect(observeLocal(shadow, null, snap(opted), ctx(T0 + 1)).customFoods).toEqual([]);
    const migrated = { ...onServer(sent, false), share_opt_out: null };
    applyRemoteBatch(shadow, snap(opted), { customFoods: [customFoodFromRow(migrated)], days: [], entries: [] }, ctx());
    const [again] = observeLocal(shadow, null, snap(opted), ctx(T0 + 2)).customFoods;
    expect(again).toMatchObject({ shareOptOut: true, editVersion: sent.editVersion + 1 });
  });

  it("survive another device's edit that says shareable", () => {
    const shadow = before();
    const [sent] = observeLocal(shadow, null, snap(opted), ctx()).customFoods;
    const theirs = { ...onServer({ ...sent, name: "Soup", editVersion: 3 }), share_opt_out: false };
    const { local } = applyRemoteBatch(shadow, snap(opted), { customFoods: [customFoodFromRow(theirs)], days: [], entries: [] }, ctx());
    expect(local.customFoods[0]).toMatchObject({ name: "Soup", shareOptOut: true });
    const [fixed] = observeLocal(shadow, null, local, ctx(T0 + 1)).customFoods;
    expect(fixed).toMatchObject({ shareOptOut: true, editVersion: 4 });
  });
});

describe("the wire", () => {
  it("two devices that chose differently are a conflict; one that does not know is not", () => {
    const at = { editVersion: 1, updatedAt: new Date(T0).toISOString(), deletedAt: null };
    const shared = customToSync(soup(), at);
    expect(sameCustomContent(shared, { ...shared, shareOptOut: true })).toBe(false);
    expect(sameCustomContent(shared, { ...shared, shareOptOut: null })).toBe(true);
    expect(customFromSync({ ...shared, shareOptOut: true }).shareOptOut).toBe(true);
  });

  it.each([
    [["share_opt_out"], ["per_serving"]],
    [["per_serving", "share_opt_out"], []],
    [[], ["per_serving", "share_opt_out"]],
  ])("a server missing %j still takes the food, and still gets %j", async (missing, kept) => {
    const sent: Record<string, unknown>[] = [];
    const client = createSyncClient({
      baseUrl: "https://example.test", anonKey: "anon", ownerId: OWNER,
      getCredentials: async () => ({ userId: OWNER, accessToken: "token" }) as never,
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        sent.push(body);
        const column = missing.find((name) => name in body);
        return column
          ? new Response(JSON.stringify({ code: "PGRST204", message: `Could not find the '${column}' column of 'custom_foods' in the schema cache` }), { status: 400 })
          : new Response(JSON.stringify([body]), { status: 201 });
      }) as typeof fetch,
    });
    const row = customFoodToRow(customToSync(soup({ shareOptOut: true }), { editVersion: 1, updatedAt: new Date(T0).toISOString(), deletedAt: null }), OWNER, new Date(T0).toISOString());
    expect(await client.insertCustomFood(row)).toMatchObject({ name: "Nan's soup" });
    const last = sent.at(-1)!;
    expect(["per_serving", "share_opt_out"].filter((name) => name in last)).toEqual(kept);
    // Learned: the next write goes straight through.
    const count = sent.length;
    await client.insertCustomFood(row);
    expect(sent).toHaveLength(count + 1);
  });
});
