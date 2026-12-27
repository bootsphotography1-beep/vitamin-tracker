import { makeFoodOrder } from "../src/lib/diaryFoodOrder";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DISABLED_VIEW,
  DOC_OWNERS_KEY,
  createMemoryStore,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type RestRequest,
  type SyncViewState,
} from "../src/lib/sync";
import { createAdoptingDocumentsSync as createDocumentsSync } from "./helpers/adoptingDocs";
import { createDocumentsSync as createPlainDocumentsSync } from "../src/lib/sync";
import { describeSync, describeSyncCompact, describeSyncData } from "../src/components/SyncStatus";

/* M2-D1 · round 2. Item-level merge (no resurrection), per-account provenance on a shared device, truthful copy.
 * In-memory doubles only: no network, no accounts. */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** One account's rows. `moveOnce` lets a test make the account move between the read and the write. */
function server() {
  const rows: Row[] = [];
  const control = { beforePatch: null as null | (() => void) };
  const rest: RestRequest = async (method, _table, query, body) => {
    const q = Object.fromEntries(query.entries());
    if (method === "GET") return rows.filter((r) => `eq.${r.owner_id}` === q.owner_id).map((r) => ({ ...r }));
    if (method === "POST") {
      if (rows.some((r) => r.owner_id === body.owner_id && r.doc_key === body.doc_key)) return [];
      rows.push({ ...body });
      return [{ ...body }];
    }
    control.beforePatch?.();
    const match = rows.find((r) => `eq.${r.owner_id}` === q.owner_id && `eq.${r.doc_key}` === q.doc_key && `eq.${r.edit_version}` === q.edit_version);
    if (!match) return [];
    Object.assign(match, body);
    return [{ ...match }];
  };
  const body = (owner: string, key: string) => rows.find((r) => r.owner_id === owner && r.doc_key === key)?.body;
  return { rows, rest, control, body };
}

function device(initial: Partial<DocValues> = {}) {
  const values: DocValues = { nutrition_profile: {}, diet_preferences: { diet: "none", exclusions: [] }, custom_recipes: [], saved_portions: [], ...initial };
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = { read: () => copy(values), write: (key: DocKey, value: unknown) => void (values[key] = copy(value) as never) };
  return { values, local, store: createMemoryStore() };
}
const recipe = (id: string, name = id) => ({ id, name, servings: 1, createdAt: 1, ingredients: [] });
const ids = (list: unknown) => (list as Array<{ id: string }>).map((r) => r.id).sort();
const syncFor = (srv: ReturnType<typeof server>, owner: string, dev: ReturnType<typeof device>) =>
  createDocumentsSync({ ownerId: owner, rest: srv.rest, local: dev.local, store: dev.store, now: () => 1_700_000_000_000 });

describe("D1-R2 · item-level merge: a delete is not undone by a stale copy", () => {
  it("a delete wins over an UNTOUCHED stale copy, on every device, for recipes and saved portions", async () => {
    const srv = server();
    const phone = device({ custom_recipes: [recipe("x"), recipe("y")], saved_portions: [{ id: "p1" }, { id: "p2" }] as never });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(ids(laptop.values.custom_recipes)).toEqual(["x", "y"]);

    phone.values.custom_recipes = [recipe("y")] as never;
    phone.values.saved_portions = [{ id: "p2" }] as never;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync(); // laptop did nothing: pure pull

    expect(ids(laptop.values.custom_recipes)).toEqual(["y"]);
    expect(ids(laptop.values.saved_portions)).toEqual(["p2"]);
    expect(srv.body(A, "custom_recipes").value.map((r: { id: string }) => r.id)).toEqual(["y"]);
  });

  it("an EDIT beats a stale delete (the device that edited keeps its recipe; the delete does not eat it)", async () => {
    const srv = server();
    const phone = device({ custom_recipes: [recipe("x"), recipe("y")] });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.custom_recipes = [recipe("y")] as never; // phone deletes x
    await syncFor(srv, A, phone).sync();
    laptop.values.custom_recipes = [recipe("x", "Soup, now with leeks"), recipe("y")] as never; // laptop edits x
    await syncFor(srv, A, laptop).sync();
    expect(laptop.values.custom_recipes).toContainEqual(recipe("x", "Soup, now with leeks"));
    expect(srv.body(A, "custom_recipes").value).toContainEqual(recipe("x", "Soup, now with leeks"));
    await syncFor(srv, A, phone).sync();
    expect(ids(phone.values.custom_recipes)).toEqual(["x", "y"]);
  });

  it("a recipe added on each device meanwhile: both survive on both", async () => {
    const srv = server();
    const phone = device({ custom_recipes: [recipe("y")] });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.custom_recipes = [recipe("y"), recipe("p")] as never;
    laptop.values.custom_recipes = [recipe("y"), recipe("l")] as never;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();
    expect(ids(phone.values.custom_recipes)).toEqual(["l", "p", "y"]);
    expect(ids(laptop.values.custom_recipes)).toEqual(["l", "p", "y"]);
  });

  it("goals merge per field: a removal and an edit of DIFFERENT fields both survive; a clash on one field goes to the newer device", async () => {
    const srv = server();
    const phone = device({ nutrition_profile: { age: 30, heightCm: 170, firstName: "Ana" } as never });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.nutrition_profile = { age: 30, firstName: "Ana" } as never; // removed height
    laptop.values.nutrition_profile = { age: 31, heightCm: 170, firstName: "Anna" } as never; // edited age + name
    phone.values.nutrition_profile = { age: 30, firstName: "Ana B" } as never; // phone also edits the name (a clash)
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(laptop.values.nutrition_profile).toEqual({ age: 31, firstName: "Anna" }); // height gone, age mine, name: the later syncer wins
    await syncFor(srv, A, phone).sync();
    expect(phone.values.nutrition_profile).toEqual({ age: 31, firstName: "Anna" });
  });

  it("when the account moves between the read and the write, the merge is not lost (it goes out next run)", async () => {
    const srv = server();
    const phone = device({ custom_recipes: [recipe("y")] });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.custom_recipes = [recipe("y"), recipe("p")] as never;
    laptop.values.custom_recipes = [recipe("y"), recipe("l")] as never;
    await syncFor(srv, A, phone).sync();
    // The phone's write lands between the laptop's read and its write.
    srv.control.beforePatch = () => {
      srv.control.beforePatch = null;
      const row = srv.rows.find((r) => r.doc_key === "custom_recipes")!;
      row.body = { v: 1, value: [recipe("y"), recipe("p"), recipe("q")] };
      row.edit_version += 1;
    };
    await syncFor(srv, A, laptop).sync(); // patch refused (account moved)
    await syncFor(srv, A, laptop).sync(); // resolves
    expect(ids(srv.body(A, "custom_recipes").value)).toEqual(["l", "p", "q", "y"]);
    expect(ids(laptop.values.custom_recipes)).toEqual(["l", "p", "q", "y"]);
  });
});

describe("D1-R2 · provenance: the previous account's documents never reach the next one", () => {
  const ana = () => device({ custom_recipes: [recipe("ra", "Ana's soup")], nutrition_profile: { firstName: "Ana", age: 41 } as never, saved_portions: [{ id: "pa", name: "Ana's bagel" }] as never });

  it("A signs out, B (empty account) signs in on the same device: nothing of A's is uploaded, and it stays on the device", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    const result = await syncFor(srv, B, shared).sync();
    expect(result.pushed).toEqual([]);
    expect(JSON.stringify(srv.rows.filter((r) => r.owner_id === B))).toBe("[]");
    expect(shared.values.custom_recipes).toEqual([recipe("ra", "Ana's soup")]); // still on the device
    expect(shared.values.nutrition_profile).toEqual({ firstName: "Ana", age: 41 });
  });

  it("B's own items go up, A's do not — even inside the same document (per item, per goals field)", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    const b = syncFor(srv, B, shared);
    shared.values.custom_recipes = [...(shared.values.custom_recipes as never[]), recipe("rb", "Ben's curry")] as never;
    shared.values.nutrition_profile = { ...(shared.values.nutrition_profile as object), weightKg: 80 } as never; // B sets a new field
    await b.sync();
    expect(srv.body(B, "custom_recipes").value.map((r: { id: string }) => r.id)).toEqual(["rb"]);
    expect(srv.body(B, "nutrition_profile").value).toEqual({ weightKg: 80 });
    expect(JSON.stringify(srv.rows.filter((r) => r.owner_id === B))).not.toMatch(/Ana/);
    expect(ids(shared.values.custom_recipes)).toEqual(["ra", "rb"]); // the device holds both
    expect(b.getState().pending).toBe(0); // A's items are not B's pending work
  });

  it("A comes back: A's account is not touched by B's items and A's items are not deleted because B's session hid them", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    const aVersion = srv.rows.find((r) => r.owner_id === A && r.doc_key === "custom_recipes")!.edit_version;
    shared.values.custom_recipes = [...(shared.values.custom_recipes as never[]), recipe("rb", "Ben's curry")] as never;
    await syncFor(srv, B, shared).sync();
    await syncFor(srv, A, shared).sync();
    expect(JSON.stringify(srv.rows.filter((r) => r.owner_id === A))).not.toMatch(/Ben/);
    expect(srv.body(A, "custom_recipes").value.map((r: { id: string }) => r.id)).toEqual(["ra"]);
    expect(srv.rows.find((r) => r.owner_id === A && r.doc_key === "custom_recipes")!.edit_version).toBe(aVersion);
    expect(JSON.stringify(srv.rows.filter((r) => r.owner_id === B))).not.toMatch(/Ana/);
  });

  it("B pulling its own goals replaces A's value of the same field on the device, and A's account is never changed by it", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    srv.rows.push({ owner_id: B, doc_key: "nutrition_profile", edit_version: 1, body: { v: 1, value: { age: 29 } } });
    await syncFor(srv, B, shared).sync();
    expect(shared.values.nutrition_profile).toEqual({ firstName: "Ana", age: 29 }); // age is B's now; firstName is still A's
    await syncFor(srv, A, shared).sync();
    // A pulls its own age back; B's 29 never goes to A.
    expect(shared.values.nutrition_profile).toEqual({ firstName: "Ana", age: 41 });
    expect(srv.body(A, "nutrition_profile").value).toEqual({ firstName: "Ana", age: 41 });
  });

  it("guest-created items (no owner) are adopted by the first account that signs in (the documented union); an unstamped device is not 'foreign'", async () => {
    const srv = server();
    const guest = device({ custom_recipes: [recipe("g1", "Guest soup")] });
    expect((await syncFor(srv, B, guest).sync()).pushed).toEqual(["custom_recipes"]);
    expect(srv.body(B, "custom_recipes").value.map((r: { id: string }) => r.id)).toEqual(["g1"]);
    // …and now it is B's: a third account does not get it.
    await syncFor(srv, A, guest).sync();
    expect(srv.rows.filter((r) => r.owner_id === A)).toEqual([]);
  });

  it("an item an account edits while signed in becomes that account's (claim), so it syncs even though another account made it", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    const b = syncFor(srv, B, shared); // B's session starts here
    shared.values.custom_recipes = [recipe("ra", "Ana's soup — Ben's version")] as never;
    b.claim(); // the controller calls this when it notices the edit
    await b.sync();
    expect(srv.body(B, "custom_recipes").value[0].name).toBe("Ana's soup — Ben's version");
  });

  it("an edit another account made while NO account was signed in is not attributed to the next account", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    shared.values.custom_recipes = [recipe("ra", "Ana's soup (edited signed out)")] as never;
    // R6-SYNC: B signs in afterwards and has NOT said Add (the other suites' helper answers Add for the account; this one must not):
    // an item stamped to Ana whose content drifted while nobody was signed in is released to guest, never B's, never pushed.
    await createPlainDocumentsSync({ ownerId: B, rest: srv.rest, local: shared.local, store: shared.store, now: () => 1_700_000_000_000 }).sync();
    expect(srv.rows.filter((r) => r.owner_id === B)).toEqual([]);
  });

  it("the registry holds only ids, hashes and account ids — never recipe text or a token", async () => {
    const srv = server();
    const shared = ana();
    await syncFor(srv, A, shared).sync();
    const raw = shared.store.getItem(DOC_OWNERS_KEY) ?? "";
    expect(raw).toContain(A);
    expect(raw).not.toMatch(/Ana|soup|bagel|token/i);
  });
});

describe("D1-R2 · the account row only says what is true", () => {
  const view = (over: Partial<SyncViewState> = {}): SyncViewState => ({ ...DISABLED_VIEW, phase: "idle", roundTripConfirmed: true, lastSyncedAt: new Date(2026, 11, 3, 21, 55).getTime(), ...over });
  const now = new Date(2026, 11, 3, 22, 0).getTime();

  it("documents table missing → the row says the diary is synced and the goals & recipes are on this device only", () => {
    const text = describeSyncCompact(view({ documents: { state: "unavailable", pending: 0 } }), now);
    expect(text).toMatch(/^Diary synced · 9:55\s?PM · goals & recipes saved here only$/);
    expect(text).not.toMatch(/^Synced/);
  });

  it("documents failing → 'not synced yet' (not 'Synced')", () => {
    const text = describeSyncCompact(view({ documents: { state: "error", pending: 1 } }), now);
    expect(text).toMatch(/^Diary synced · 9:55\s?PM · goals & recipes not synced yet$/);
  });

  it("documents merely waiting to go out (pending) or fine → the ordinary 'Synced · time'", () => {
    expect(describeSyncCompact(view({ documents: { state: "pending", pending: 1 }, pendingCount: 1 }), now)).toMatch(/^Synced · 9:55\s?PM$/);
    expect(describeSyncCompact(view(), now)).toMatch(/^Synced · 9:55\s?PM$/);
  });

  it("the panel and the You page say it too; before a round trip, offline and error states are unchanged", () => {
    const caveat = view({ documents: { state: "unavailable", pending: 0 } });
    const d = describeSync(caveat, now);
    expect(d.title).toMatch(/^Diary synced/);
    expect(d.detail).toContain("goals & recipes saved here only");
    expect(describeSyncData(caveat)).toContain("goals & recipes saved here only");
    expect(describeSyncCompact(view({ roundTripConfirmed: false, documents: { state: "unavailable", pending: 0 } }), now)).toBe("First sync pending");
    expect(describeSyncCompact(view({ phase: "offline", documents: { state: "unavailable", pending: 0 } }), now)).toBe("Offline · changes saved here");
  });
});

describe("D1-R2 · the held migration", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202612040008_account_documents.sql"), "utf8");
  it("no anonymous access; grants to authenticated only; still no delete", () => {
    expect(sql).toMatch(/revoke all on public\.account_documents from anon;/);
    expect(sql.indexOf("revoke all on public.account_documents from anon")).toBeLessThan(sql.indexOf("grant select, insert, update on public.account_documents to authenticated"));
    expect(sql).not.toMatch(/grant[^;]*delete/i);
  });
});

it("syncs food order across two devices, merges independent cards and keeps the newer order on conflict", async () => {
  const srv = server();
  const phone = device();
  const laptop = device();
  const connect = (dev: ReturnType<typeof device>) =>
    createPlainDocumentsSync({ ownerId: A, rest: srv.rest, local: dev.local, store: dev.store });
  const first = connect(phone);
  const second = connect(laptop);
  const snacks = { ...makeFoodOrder("2026-12-27", "snacks", ["b", "a"]), updatedAt: "2026-12-27T12:00:00Z" };
  phone.values.diary_food_order = [snacks];
  first.claim();
  expect((await first.sync()).pushed).toContain("diary_food_order");
  expect((await second.sync()).pulled).toContain("diary_food_order");
  expect(laptop.values.diary_food_order).toEqual([snacks]);
  const lunch = makeFoodOrder("2026-12-27", "lunch", ["d", "c"]);
  const latest = { ...snacks, rows: snacks.rows.slice().reverse(), updatedAt: "2026-12-27T12:02:00Z" };
  phone.values.diary_food_order = [latest];
  laptop.values.diary_food_order = [{ ...snacks, updatedAt: "2026-12-27T12:01:00Z" }, lunch];
  first.claim();
  second.claim();
  await first.sync();
  await second.sync();
  await first.sync();
  for (const dev of [phone, laptop]) expect(dev.values.diary_food_order).toEqual(expect.arrayContaining([latest, lunch]));
  expect(srv.body(B, "diary_food_order")).toBeUndefined();
});
