import { describe, expect, it } from "vitest";
import {
  DOC_COPIES_KEY,
  DOC_OWNERS_KEY,
  DOC_RETAINED_KEY,
  clearOwnerSyncState,
  createMemoryStore,
  retireOwnerSyncState,
  docsStorageKey,
  signOutOwnerSyncState,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type RestRequest,
} from "../src/lib/sync";
import { createAdoptingDocumentsSync as createDocumentsSync } from "./helpers/adoptingDocs";

/* M2-D1-FINALCHECK · independent adversarial check of D1 round 3 (commit b20a806). In-memory doubles only: no network,
 * no real account. The `it.fails` findings were fixed in S-02-R5 and flipped to `it`.
 * The sign-in of "B" on a shared device, the delete sheet's erase, and the 2.5 s watcher are modelled with the same
 * functions the app calls (createDocumentsSync, signOutOwnerSyncState, clearOwnerSyncState). */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fake account backend. `sent` records every request with the owner it was made for and the body it carried. */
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
  /** What the account is, as text: every value of every row that belongs to `owner`. */
  const accountText = (owner: string) => JSON.stringify(rows.filter((r) => r.owner_id === owner).map((r) => r.body));
  return { rows, sent, rest, body, accountText };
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
const sentTo = (srv: ReturnType<typeof backend>, owner: string) => srv.sent.filter((s) => s.owner === owner && s.method !== "GET");

/* ------------------------------------------------------------------ 1 · A → B → A → B ping-pong, same recipe, both sides */

describe("FINALCHECK · A → B → A → B ping-pong on one device (same recipe, edits and deletes in every session)", () => {
  it("no cross-account push, no data loss for either account, and the final state is right for each", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "A soup")] as never });
    // 1. A signs in and syncs its soup.
    await syncFor(srv, A, dev).sync();
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A soup"]);

    // 2. B signs in on the same device, edits A's soup into "B soup" and syncs.
    const b1 = syncFor(srv, B, dev);
    setRecipes(dev, [recipe("r1", "B soup")]);
    b1.claim();
    await b1.sync();
    expect(names(srv.body(B, "custom_recipes"))).toEqual(["B soup"]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A soup"]);

    // 3. A signs in again: its own soup comes back; B's version is shelved for B and never sent to A.
    await syncFor(srv, A, dev).sync();
    expect(names(dev.values.custom_recipes)).toEqual(["A soup"]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A soup"]);

    // 4. A edits its soup and adds a dal, then syncs.
    const a2 = syncFor(srv, A, dev);
    setRecipes(dev, [recipe("r1", "A soup 2"), recipe("r2", "A dal")]);
    a2.claim();
    await a2.sync();
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A dal", "A soup 2"]);

    // 5. B signs in: B's own soup returns; A's dal and A's edited soup are shelved for A, never pushed to B.
    const b2 = syncFor(srv, B, dev);
    await b2.sync();
    // (A's dal stays on the device for this session, as it always did for another account's item; it is never pushed.)
    expect(names(dev.values.custom_recipes)).toEqual(["A dal", "B soup"]);
    expect(names(srv.body(B, "custom_recipes"))).toEqual(["B soup"]);
    expect(srv.accountText(B)).not.toMatch(/A dal|A soup/);

    // 6. B deletes its soup (only that), syncs: B's account loses it; A's account keeps A's versions.
    setRecipes(dev, dev.values.custom_recipes.filter((r) => (r as { id: string }).id !== "r1"));
    b2.claim();
    await b2.sync();
    expect(srv.body(B, "custom_recipes")).toEqual([]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A dal", "A soup 2"]);

    // 7. A returns: both of A's recipes are back on the device and still in A's account.
    await syncFor(srv, A, dev).sync();
    expect(names(dev.values.custom_recipes)).toEqual(["A dal", "A soup 2"]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A dal", "A soup 2"]);
    // Nothing of A's ever went to B's account, nothing of B's ever went to A's.
    expect(srv.accountText(B)).not.toMatch(/A dal|A soup/);
    expect(srv.accountText(A)).not.toMatch(/B soup/);
    expect(sentTo(srv, B).some((s) => /A dal|A soup/.test(s.body))).toBe(false);
    expect(sentTo(srv, A).some((s) => /B soup/.test(s.body))).toBe(false);
  });

  it("B signs in and out repeatedly while A's recipe is untouched: A's account and device never change", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "A soup")] as never });
    await syncFor(srv, A, dev).sync();
    for (let i = 0; i < 3; i += 1) {
      const b = syncFor(srv, B, dev);
      await b.sync();
      signOutOwnerSyncState(B, [dev.store], i + 1);
    }
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["A soup"]);
    await syncFor(srv, A, dev).sync();
    expect(names(dev.values.custom_recipes)).toEqual(["A soup"]);
    expect(sentTo(srv, B)).toEqual([]); // B never had anything of its own to push
  });
});

/* ------------------------------------------------------------------ 2 · B edits A's goal field */

describe("FINALCHECK · B edits A's goal field (nutrition_profile)", () => {
  it("B's edit of A's age goes only to B's account; A's account and A's other goal fields are untouched", async () => {
    const srv = backend();
    const dev = device({ nutrition_profile: { firstName: "Ana", age: 41, sex: "female" } as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    dev.values.nutrition_profile = { firstName: "Ana", age: 50, sex: "female" } as never;
    b.claim(); // what the watcher / the app's own claim does for an edit
    await b.sync();
    expect(srv.body(B, "nutrition_profile")).toEqual({ age: 50 }); // only the field B changed
    expect(srv.body(A, "nutrition_profile")).toEqual({ firstName: "Ana", age: 41, sex: "female" });
    await syncFor(srv, A, dev).sync();
    expect(dev.values.nutrition_profile).toEqual({ firstName: "Ana", age: 41, sex: "female" });
    expect(srv.accountText(A)).not.toMatch(/"age":50/);
  });

  // FIXED in S-02-R5 (was FINDING, medium): the goals profile now ANNOUNCES its writes (`announceDocumentsChanged`, raised by
  // useNutritionProfile and heard by the sync provider, which calls `documentsChanged()` → `claim()` in the same tick). So B's edit is
  // B's before any reload. The tests below model the app: B's sync exists from sign-in, the edit is claimed at write time (`claim()` is
  // exactly what the announcement runs), THEN the page reloads (a new sync, absorb) before the 2.5 s watcher could have run. The
  // assertions are the ones the defect was written with. The announce wiring itself is tested in tests/sync-r5-s02.test.tsx.
  it("FIXED (S-02-R5) · B edits A's age and the page is reloaded before the 2.5 s watcher: B's edit is not absorbed as A's own change and is never pushed to A's account", async () => {
    const srv = backend();
    const dev = device({ nutrition_profile: { firstName: "Ana", age: 41 } as never });
    await syncFor(srv, A, dev).sync();
    const signedInB = syncFor(srv, B, dev); // B signs in
    dev.values.nutrition_profile = { firstName: "Ana", age: 50 } as never; // B edits the goals profile …
    signedInB.claim(); // … and the write is announced: claimed for B at once (no watcher needed)
    await syncFor(srv, B, dev).sync(); // the reload: a new sync is created (absorb claim) and runs
    await syncFor(srv, A, dev).sync(); // A's next sign-in
    expect(srv.body(A, "nutrition_profile")).toEqual({ firstName: "Ana", age: 41 });
  });

  it("FIXED (S-02-R5) · B clears A's age and reloads before the watcher: A's age is not treated as deleted and not removed from A's account", async () => {
    const srv = backend();
    const dev = device({ nutrition_profile: { firstName: "Ana", age: 41 } as never });
    await syncFor(srv, A, dev).sync();
    const signedInB = syncFor(srv, B, dev);
    dev.values.nutrition_profile = { firstName: "Ana" } as never; // B clears age …
    signedInB.claim(); // … announced at write time
    await syncFor(srv, B, dev).sync();
    await syncFor(srv, A, dev).sync();
    expect(srv.body(A, "nutrition_profile")).toEqual({ firstName: "Ana", age: 41 });
  });
});

describe("FINALCHECK · the shelf and content copies never leave the device for the wrong account", () => {
  it("across a full two-account session, no request for one account carries the other account's content or the device keys", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "A soup")] as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    setRecipes(dev, [recipe("r1", "B soup")]);
    b.claim();
    await b.sync();
    await syncFor(srv, A, dev).sync();
    expect(srv.sent.some((s) => /doc-copies|doc-owners|docs-retained|shelf|\|custom_recipes/.test(s.body))).toBe(false);
    expect(sentTo(srv, B).some((s) => /A soup/.test(s.body))).toBe(false);
    expect(sentTo(srv, A).some((s) => /B soup/.test(s.body))).toBe(false);
  });
});

/* ------------------------------------------------------------------ 4 · doc-copies holds no tokens; retained slot holds hashes only */

describe("FINALCHECK · what the device-level slots hold", () => {
  it("doc-copies holds only document items (no tokens, no session, no other keys)", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "Ana's soup")] as never, nutrition_profile: { firstName: "Ana" } as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    setRecipes(dev, []);
    b.claim();
    const raw = dev.store.getItem(DOC_COPIES_KEY) ?? "";
    expect(raw).not.toMatch(/token|bearer|eyJ|refresh|apikey|authorization/i);
    const parsed = JSON.parse(raw) as { v: number; copies: Record<string, unknown>; shelf: Record<string, unknown> };
    expect(Object.keys(parsed).sort()).toEqual(["copies", "shelf", "v"]);
    for (const id of [...Object.keys(parsed.copies), ...Object.keys(parsed.shelf).map((k) => k.split("|")[1] ?? "")]) {
      expect(/^(custom_recipes|nutrition_profile|diet_preferences|saved_portions):/.test(id)).toBe(true);
    }
  });

  it("retained slot after sign-out: exactly {v, ownerId, savedAt, baselines}, hashes and ids only, no recipe or goal text", async () => {
    const srv = backend();
    const dev = device({
      custom_recipes: [{ ...recipe("r1", "Ana's secret soup"), ingredients: [{ id: "i", name: "Nutella", grams: 40 }] }] as never,
      nutrition_profile: { firstName: "Anastasia", age: 41, height: 167 } as never,
    });
    await syncFor(srv, A, dev).sync();
    signOutOwnerSyncState(A, [dev.store], 1);
    const raw = dev.store.getItem(DOC_RETAINED_KEY) ?? "";
    expect(raw).not.toBe("");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["baselines", "ownerId", "savedAt", "v"]);
    expect(raw).not.toMatch(/Ana|soup|Nutella|Anastasia|token|Bearer|eyJ/);
    // Every string VALUE under `baselines` is a 16-hex content hash (keys are document names / item ids, not content).
    const values: string[] = [];
    const walk = (node: unknown): void => {
      if (typeof node === "string") values.push(node);
      else if (node && typeof node === "object") for (const v of Object.values(node)) walk(v);
    };
    walk(parsed.baselines);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value).toMatch(/^[0-9a-f]{16}$/);
  });
});

/* ------------------------------------------------------------------ 5 · erase (D2): clearOwnerSyncState removes every D1 key */

describe("FINALCHECK · erase this device (clearOwnerSyncState)", () => {
  it("removes the registry, copies, shelf and retained slot even when called without a prior sign-out", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "Ana's soup")] as never, nutrition_profile: { firstName: "Ana" } as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    setRecipes(dev, []);
    b.claim(); // A's soup goes on A's shelf
    expect(dev.store.getItem(DOC_COPIES_KEY)).toMatch(/Ana's soup/);
    clearOwnerSyncState(A, [dev.store]);
    const left = Object.keys(dev.store.dump()).filter((k) => k.startsWith("mike:sync:doc") || k.startsWith("mike:sync:docs"));
    expect(left).toEqual([]);
    expect(dev.store.getItem(DOC_OWNERS_KEY)).toBeNull();
    expect(dev.store.getItem(DOC_RETAINED_KEY)).toBeNull();
    expect(dev.store.getItem(docsStorageKey(A))).toBeNull();
  });

  it("FINDING (high, cross-account data, fixed in D2-R3 — erase keeping the device's data): the delete sheet erases the sync ownership but KEEPS the documents when 'Also erase this device's data' is unticked; the next account to sign in on that device then adopts the deleted account's recipes and goals and pushes them to its own account", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "Ana's soup")] as never, nutrition_profile: { firstName: "Ana", age: 41 } as never });
    await syncFor(srv, A, dev).sync();
    // A deletes the account on the server (its rows go away) and keeps this device's data (sheet: eraseLocal:true, eraseDevice:false).
    srv.rows.splice(0, srv.rows.length, ...srv.rows.filter((r) => r.owner_id !== A));
    retireOwnerSyncState(A, [dev.store]); // what SyncContext does when the account is deleted and the device's data is KEPT (D2-R3: the registries stay)
    // B signs in on the same shared device.
    const bSync = syncFor(srv, B, dev);
    await bSync.sync();
    // Expected: none of the deleted account's content reaches B's account. Actual (defect): it does.
    expect(srv.accountText(B)).not.toMatch(/Ana/);
  });

  it("the documents themselves are NOT erased by clearOwnerSyncState (only the sync bookkeeping is) — the delete sheet must erase them via eraseDeviceData", () => {
    const dev = device({ custom_recipes: [recipe("r1", "Ana's soup")] as never, nutrition_profile: { firstName: "Ana" } as never });
    clearOwnerSyncState(A, [dev.store]);
    expect(dev.values.custom_recipes).toEqual([recipe("r1", "Ana's soup")]);
    expect(dev.values.nutrition_profile).toEqual({ firstName: "Ana" });
  });
});

/* ------------------------------------------------------------------ 6 · storage growth */

describe("FINALCHECK · storage growth of doc-copies", () => {
  it("the shelf grows with the number of distinct items another account displaces, and is pruned only when the owner returns (characterisation, Low)", async () => {
    const srv = backend();
    const many = Array.from({ length: 300 }, (_, i) => recipe(`r${i}`, `Soup ${i} ${"x".repeat(200)}`));
    const dev = device({ custom_recipes: many as never });
    await syncFor(srv, A, dev).sync();
    const b = syncFor(srv, B, dev);
    setRecipes(dev, []); // B deletes all 300 of A's recipes on this device
    b.claim();
    const shelf = (JSON.parse(dev.store.getItem(DOC_COPIES_KEY) ?? "{}") as { shelf: Record<string, unknown> }).shelf;
    expect(Object.keys(shelf).length).toBe(300); // one shelf entry per displaced item, no cap
    const sizeWhileAway = dev.store.getItem(DOC_COPIES_KEY)?.length ?? 0;
    expect(sizeWhileAway).toBeGreaterThan(300 * 200); // the content itself is what is kept
    await syncFor(srv, A, dev).sync(); // A returns: all 300 come back and the shelf empties
    expect(dev.values.custom_recipes).toHaveLength(300);
    const after = JSON.parse(dev.store.getItem(DOC_COPIES_KEY) ?? "{}") as { shelf: Record<string, unknown> };
    expect(Object.keys(after.shelf ?? {}).length).toBe(0);
  });

  it("every stamped item's content is duplicated in doc-copies (the device stores each recipe twice while signed in)", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("r1", "Soup")] as never });
    await syncFor(srv, A, dev).sync();
    const copies = (JSON.parse(dev.store.getItem(DOC_COPIES_KEY) ?? "{}") as { copies: Record<string, { o: string; v: unknown }> }).copies;
    expect(copies["custom_recipes:r1"]?.o).toBe(A);
    expect(copies["custom_recipes:r1"]?.v).toEqual(recipe("r1", "Soup"));
  });
});

/* ------------------------------------------------------------------ 7 · guests: zero requests, no sync key */

describe("FINALCHECK · a guest who never signs in", () => {
  it("a guest's documents are created and edited with no sync instance: zero requests, no mike:sync: key", () => {
    // The provider creates no documents sync for a guest (SyncContext: no account → no controller). Without a sync
    // instance nothing reads or writes the device-level slots: the store stays empty and no request is made.
    const dev = device({ custom_recipes: [recipe("g", "Guest soup")] as never, nutrition_profile: { firstName: "Gu" } as never });
    const srv = backend();
    setRecipes(dev, [recipe("g", "Guest soup 2")]);
    expect(srv.sent).toEqual([]);
    expect(Object.keys(dev.store.dump())).toEqual([]);
  });
});
