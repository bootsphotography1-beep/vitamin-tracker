import { describe, expect, it } from "vitest";
import {
  DOC_COPIES_KEY,
  DOC_OWNERS_KEY,
  DOC_RETAINED_KEY,
  clearOwnerSyncState,
  createMemoryStore,
  docsStorageKey,
  signOutOwnerSyncState,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type RestRequest,
} from "../src/lib/sync";
import { createAdoptingDocumentsSync as createDocumentsSync } from "./helpers/adoptingDocs";

/* M2-D1-R3 · who made a document change, and what a signed-out change does. In-memory doubles only. */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function backend() {
  const rows: Row[] = [];
  const sent: Array<{ owner: string | null; method: string; body: string }> = [];
  const rest: RestRequest = async (method, _table, query, body) => {
    const q = Object.fromEntries(query.entries());
    const owner = q.owner_id ? q.owner_id.replace(/^eq\./, "") : ((body as Row | undefined)?.owner_id ?? null);
    sent.push({ owner, method, body: JSON.stringify(body ?? null) });
    if (method === "GET") return rows.filter((r) => r.owner_id === owner).map((r) => ({ ...r }));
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
  const body = (owner: string, key: string) => rows.find((r) => r.owner_id === owner && r.doc_key === key)?.body?.value;
  return { rows, sent, rest, body };
}

function device(initial: Partial<DocValues> = {}) {
  const values: DocValues = { nutrition_profile: {}, diet_preferences: { diet: "none", exclusions: [] }, custom_recipes: [], saved_portions: [], ...initial };
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = { read: () => copy(values), write: (key: DocKey, value: unknown) => void (values[key] = copy(value) as never) };
  return { values, local, store: createMemoryStore() };
}

const recipe = (id: string, name = id) => ({ id, name, servings: 1, createdAt: 1, ingredients: [] });
const ids = (list: unknown) => (list as Array<{ id: string }>).map((r) => r.id).sort();
const names = (list: unknown) => (list as Array<{ name: string }>).map((r) => r.name).sort();
const syncFor = (srv: ReturnType<typeof backend>, owner: string, dev: ReturnType<typeof device>) =>
  createDocumentsSync({ ownerId: owner, rest: srv.rest, local: dev.local, store: dev.store, now: () => 1_700_000_000_000 });
const setRecipes = (dev: ReturnType<typeof device>, list: unknown[]) => void (dev.values.custom_recipes = list as never);

describe("D1-R3 · another account's delete / edit of an item is that account's own change", () => {
  it("B deletes A's recipe that A never synced: it is never lost: A's next sign-in gets it back and it reaches A's account", async () => {
    const srv = backend();
    const dev = device();
    const a1 = syncFor(srv, A, dev);
    setRecipes(dev, [recipe("fresh", "Ana's unsynced stew")]);
    a1.claim(); // A made it while signed in; never pushed
    const b = syncFor(srv, B, dev);
    setRecipes(dev, []);
    b.claim();
    await b.sync();
    expect(srv.sent.filter((s) => s.owner === B && s.method !== "GET")).toEqual([]); // B has nothing of its own to send
    await syncFor(srv, A, dev).sync();
    expect(ids(dev.values.custom_recipes)).toEqual(["fresh"]);
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["fresh"]);
  });

  it("B deletes A's synced recipe on A's behalf of nothing: B's account never receives it, and A's own later delete still works", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("ra"), recipe("a2")] as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    setRecipes(dev, [recipe("a2")]);
    b.claim();
    await b.sync();
    expect(srv.body(B, "custom_recipes")).toBeUndefined();
    const a = syncFor(srv, A, dev);
    await a.sync();
    expect(ids(dev.values.custom_recipes)).toEqual(["a2", "ra"]);
    // A's own deletion afterwards is pushed (nothing is stuck).
    setRecipes(dev, [recipe("a2")]);
    a.claim();
    await a.sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["a2"]);
  });

  it("B edits A's unsynced recipe: A's version is shelved and comes back for A, B's version comes back for B (nobody loses theirs)", async () => {
    const srv = backend();
    const dev = device();
    const a1 = syncFor(srv, A, dev);
    setRecipes(dev, [recipe("r", "Ana's version")]);
    a1.claim();
    const b1 = syncFor(srv, B, dev);
    setRecipes(dev, [recipe("r", "Ben's version")]);
    b1.claim();
    await b1.sync(); // B's edit takes the slot and goes to B's account only
    expect(names(srv.body(B, "custom_recipes"))).toEqual(["Ben's version"]);
    expect(srv.body(A, "custom_recipes")).toBeUndefined();

    await syncFor(srv, A, dev).sync(); // A is back: A's own version returns; Ben's is shelved
    expect(names(dev.values.custom_recipes)).toEqual(["Ana's version"]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Ana's version"]);
    expect(names(srv.body(B, "custom_recipes"))).toEqual(["Ben's version"]); // B's account untouched by A

    await syncFor(srv, B, dev).sync(); // B again: its own version comes back, A's shelved in turn
    expect(names(dev.values.custom_recipes)).toEqual(["Ben's version"]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Ana's version"]);
    expect(srv.sent.some((s) => s.owner === A && /Ben/.test(s.body))).toBe(false);
    expect(srv.sent.some((s) => s.owner === B && /Ana/.test(s.body))).toBe(false);
  });

  it("goals are per field: B clearing A's age is not A's change; A gets the field back", async () => {
    const srv = backend();
    const dev = device({ nutrition_profile: { firstName: "Ana", age: 41 } as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    dev.values.nutrition_profile = { firstName: "Ana" } as never;
    b.claim();
    await b.sync();
    await syncFor(srv, A, dev).sync();
    expect(srv.body(A, "nutrition_profile")).toEqual({ firstName: "Ana", age: 41 });
    expect(dev.values.nutrition_profile).toEqual({ firstName: "Ana", age: 41 });
  });

  it("A's own delete is still A's: pushed, and gone from the shelf logic (no resurrection)", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x"), recipe("y")] as never });
    const a = syncFor(srv, A, dev);
    await a.sync();
    setRecipes(dev, [recipe("y")]);
    a.claim();
    await a.sync();
    await syncFor(srv, A, dev).sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
    expect(ids(dev.values.custom_recipes)).toEqual(["y"]);
  });
});

describe("D1-R3 · changes made while signed out", () => {
  it("a recipe deleted while signed out is pushed on the same account's re-sign-in and does not come back", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x"), recipe("y")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    setRecipes(dev, [recipe("y")]);
    const again = syncFor(srv, A, dev);
    expect(again.hasLocalChange()).toBe(true); // shows as pending before the first request
    await again.sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
    expect(ids(dev.values.custom_recipes)).toEqual(["y"]);
  });

  it("a recipe edited while signed out is pushed on re-sign-in", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x", "Soup")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    setRecipes(dev, [recipe("x", "Soup, leeks")]);
    await syncFor(srv, A, dev).sync();
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Soup, leeks"]);
  });

  it("deleting the only recipe while signed out is honoured (the registry proves the device was not wiped)", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    setRecipes(dev, []);
    await syncFor(srv, A, dev).sync();
    expect(srv.body(A, "custom_recipes")).toEqual([]);
  });

  it("a deletion made while signed in and not yet synced survives the sign-out too", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x"), recipe("y")] as never });
    const a = syncFor(srv, A, dev);
    await a.sync();
    setRecipes(dev, [recipe("y")]);
    a.claim(); // what the controller does when it stops
    signOutOwnerSyncState(A, [dev.store], 1);
    await syncFor(srv, A, dev).sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
  });

  it("a DIFFERENT account discards the retained baseline: it never reads, uses or keeps it", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x"), recipe("y")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    expect(dev.store.getItem(DOC_RETAINED_KEY)).not.toBeNull();
    await syncFor(srv, B, dev).sync();
    expect(dev.store.getItem(DOC_RETAINED_KEY)).toBeNull();
    expect(dev.store.getItem(docsStorageKey(A))).toBeNull(); // nothing of A's baseline was turned into anyone's
    expect(srv.body(B, "custom_recipes")).toBeUndefined();
    // A, back later, has no baseline: the normal union (account's items return); nothing is lost.
    setRecipes(dev, [recipe("y")]);
    await syncFor(srv, A, dev).sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["x", "y"]);
  });

  it("a wiped device (no registry, none of the items left) does not read as 'user deleted everything'", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x"), recipe("y")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    const kept = dev.store.getItem(DOC_RETAINED_KEY) as string;
    const wiped = device(); // site data cleared: only the retained slot survived (e.g. restored from a backup)
    wiped.store.setItem(DOC_RETAINED_KEY, kept);
    await syncFor(srv, A, wiped).sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["x", "y"]);
    expect(ids(wiped.values.custom_recipes)).toEqual(["x", "y"]);
  });

  it("a second sign-out call (the controller and the provider both make one) keeps the retained baseline", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x"), recipe("y")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    signOutOwnerSyncState(A, [dev.store], 2);
    setRecipes(dev, [recipe("y")]);
    await syncFor(srv, A, dev).sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
  });

  it("the retained slot holds only hashes and ids: no recipe text, no token", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [{ ...recipe("x", "Ana's secret soup"), ingredients: [{ id: "i", name: "Nutella", grams: 40 }] }] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    const raw = dev.store.getItem(DOC_RETAINED_KEY) ?? "";
    expect(raw).toContain(A);
    expect(raw).not.toMatch(/Ana|soup|Nutella|token|Bearer|eyJ/i);
  });
});

describe("D1-R3 · erase this device (D2)", () => {
  it("clearOwnerSyncState removes the registry, the content copies + shelf and the retained baseline too", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x", "Ana's soup")] as never });
    const a = syncFor(srv, A, dev);
    await a.sync();
    const b = syncFor(srv, B, dev);
    setRecipes(dev, []);
    b.claim(); // shelves Ana's soup (content copy)
    expect(dev.store.getItem(DOC_COPIES_KEY)).toMatch(/Ana's soup/);
    signOutOwnerSyncState(A, [dev.store], 1);
    clearOwnerSyncState(A, [dev.store]);
    for (const key of [DOC_OWNERS_KEY, DOC_COPIES_KEY, DOC_RETAINED_KEY, docsStorageKey(A)]) expect(dev.store.getItem(key)).toBeNull();
  });

  it("a plain sign-out (signOutOwnerSyncState) keeps the registry so documents stay attributed", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x")] as never });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    expect(dev.store.getItem(DOC_OWNERS_KEY)).not.toBeNull();
    expect(dev.store.getItem(docsStorageKey(A))).toBeNull();
  });
});
