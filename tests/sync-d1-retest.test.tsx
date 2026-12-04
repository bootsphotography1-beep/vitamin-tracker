import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DOC_OWNERS_KEY,
  createDocumentsSync,
  createMemoryStore,
  signOutOwnerSyncState,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type RestRequest,
} from "../src/lib/sync";

/* M2-D1-RETEST · independent adversarial verification of D1 round 2 (commit 002f08b).
 * Verification only: no src/ edits. In-memory doubles only (no network, no accounts).
 * Open defects are written as `it.fails` with a `FINDING` comment: the test passes while the defect exists and turns
 * red when it is fixed (then flip `it.fails` → `it`). */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Sent {
  owner: string | null;
  method: string;
  table: string;
  query: string;
  body: string;
}

/** One shared fake account store that also records EVERY request (owner, method, query, body) so privacy checks can
 *  look at what would have left the device, per account. */
function backend() {
  const rows: Row[] = [];
  const sent: Sent[] = [];
  const control = { beforePatch: null as null | (() => void) };
  const rest: RestRequest = async (method, table, query, body) => {
    const q = Object.fromEntries(query.entries());
    const owner = q.owner_id ? q.owner_id.replace(/^eq\./, "") : ((body as Row | undefined)?.owner_id ?? null);
    sent.push({ owner, method, table, query: query.toString(), body: JSON.stringify(body ?? null) });
    if (method === "GET") return rows.filter((r) => r.owner_id === owner).map((r) => ({ ...r }));
    if (method === "POST") {
      if (rows.some((r) => r.owner_id === body.owner_id && r.doc_key === body.doc_key)) return [];
      rows.push({ ...body });
      return [{ ...body }];
    }
    control.beforePatch?.();
    const match = rows.find(
      (r) => `eq.${r.owner_id}` === q.owner_id && `eq.${r.doc_key}` === q.doc_key && `eq.${r.edit_version}` === q.edit_version,
    );
    if (!match) return [];
    Object.assign(match, body);
    return [{ ...match }];
  };
  const body = (owner: string, key: string) => rows.find((r) => r.owner_id === owner && r.doc_key === key)?.body?.value;
  const sentFor = (owner: string) => sent.filter((s) => s.owner === owner);
  return { rows, sent, rest, control, body, sentFor };
}

function device(initial: Partial<DocValues> = {}) {
  const values: DocValues = {
    nutrition_profile: {},
    diet_preferences: { diet: "none", exclusions: [] },
    custom_recipes: [],
    saved_portions: [],
    ...initial,
  };
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = {
    read: () => copy(values),
    write: (key: DocKey, value: unknown) => void (values[key] = copy(value) as never),
  };
  return { values, local, store: createMemoryStore() };
}

const recipe = (id: string, name = id) => ({ id, name, servings: 1, createdAt: 1, ingredients: [] });
const ids = (list: unknown) => (list as Array<{ id: string }>).map((r) => r.id).sort();
const names = (list: unknown) => (list as Array<{ id: string; name: string }>).map((r) => r.name).sort();
/** The account's documents sync after its person answered Add to "Add this iPhone's diary to your account?" (R5-D1LEGACY): the
 *  device's unowned items are the account's. `guestSyncFor` is the same sync with NO answer: guest data stays guest. */
const guestSyncFor = (srv: ReturnType<typeof backend>, owner: string, dev: ReturnType<typeof device>) =>
  createDocumentsSync({ ownerId: owner, rest: srv.rest, local: dev.local, store: dev.store, now: () => 1_700_000_000_000 });
const syncFor = (srv: ReturnType<typeof backend>, owner: string, dev: ReturnType<typeof device>) => {
  const sync = guestSyncFor(srv, owner, dev);
  sync.adoptGuest();
  return sync;
};

/* ------------------------------------------------------------------ 1 · account switching A → B → A */

describe("RETEST · A → B → A on one device", () => {
  it("edits in every session: no A item is ever sent in B's requests, no B item in A's, and A's items are intact on return", async () => {
    const srv = backend();
    const dev = device({
      custom_recipes: [recipe("ra", "Ana's soup")],
      nutrition_profile: { firstName: "Ana", age: 41 } as never,
    });
    await syncFor(srv, A, dev).sync();
    dev.values.custom_recipes = [...(dev.values.custom_recipes as never[]), recipe("a2", "Ana's dal")] as never;
    await syncFor(srv, A, dev).sync();

    // B signs in on the same device and edits both documents.
    const sessionB = syncFor(srv, B, dev);
    dev.values.custom_recipes = [...(dev.values.custom_recipes as never[]), recipe("rb", "Ben's curry")] as never;
    dev.values.nutrition_profile = { ...(dev.values.nutrition_profile as object), weightKg: 80 } as never;
    await sessionB.sync();

    // A comes back and edits too.
    dev.values.custom_recipes = (dev.values.custom_recipes as Array<{ id: string; name: string }>).map((r) =>
      r.id === "ra" ? { ...r, name: "Ana's soup v2" } : r,
    ) as never;
    await syncFor(srv, A, dev).sync();

    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["a2", "ra"]);
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Ana's dal", "Ana's soup v2"]);
    expect(srv.body(A, "nutrition_profile")).toEqual({ firstName: "Ana", age: 41 });
    expect(ids(srv.body(B, "custom_recipes"))).toEqual(["rb"]);
    expect(srv.body(B, "nutrition_profile")).toEqual({ weightKg: 80 });
    // No request for one account ever carried the other account's content.
    expect(srv.sentFor(A).some((s) => /Ben|curry|weightKg/.test(s.body))).toBe(false);
    expect(srv.sentFor(B).some((s) => /Ana|soup|dal|firstName|41/.test(s.body))).toBe(false);
    // The device keeps everything; B's items are still there after A's run.
    expect(ids(dev.values.custom_recipes)).toEqual(["a2", "ra", "rb"]);
    expect(dev.values.nutrition_profile).toEqual({ firstName: "Ana", age: 41, weightKg: 80 });
  });

  it("B edits one of A's recipes while signed in: B's version goes only to B's account and A's account keeps its own copy", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("ra", "Ana's soup")] });
    await syncFor(srv, A, dev).sync();
    const sessionB = syncFor(srv, B, dev);
    dev.values.custom_recipes = [recipe("ra", "Ana's soup — Ben's edit")] as never;
    sessionB.claim();
    await sessionB.sync();
    expect(srv.body(B, "custom_recipes")).toEqual([recipe("ra", "Ana's soup — Ben's edit")]);
    expect(srv.body(A, "custom_recipes")).toEqual([recipe("ra", "Ana's soup")]);
  });

  it("FIXED in D1-R3 (was high, cross-account data loss): B deletes A's recipe while signed in → the deletion is pushed to A's account on A's next sign-in", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("ra", "Ana's soup"), recipe("a2", "Ana's dal")] });
    await syncFor(srv, A, dev).sync();
    // B (another person on the shared device) deletes Ana's soup while B is signed in.
    const sessionB = syncFor(srv, B, dev);
    dev.values.custom_recipes = [recipe("a2", "Ana's dal")] as never;
    sessionB.claim();
    await sessionB.sync();
    // A signs in again: A's own account must still hold A's recipe.
    await syncFor(srv, A, dev).sync();
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["a2", "ra"]);
  });
});

/* ------------------------------------------------------------------ 2 · three devices, one recipe */

describe("RETEST · three devices editing / deleting the same recipe", () => {
  function three() {
    const srv = backend();
    const p = device({ custom_recipes: [recipe("x", "Soup"), recipe("y", "Oat bowl")] });
    const l = device();
    const t = device();
    return { srv, p, l, t };
  }

  it("phone deletes X, laptop edits X, tablet deletes X (all concurrently): the laptop's edit survives on all three", async () => {
    const { srv, p, l, t } = three();
    await syncFor(srv, A, p).sync();
    await syncFor(srv, A, l).sync();
    await syncFor(srv, A, t).sync();

    p.values.custom_recipes = [recipe("y", "Oat bowl")] as never;
    l.values.custom_recipes = [recipe("x", "Soup, leeks"), recipe("y", "Oat bowl")] as never;
    t.values.custom_recipes = [recipe("y", "Oat bowl")] as never;

    await syncFor(srv, A, p).sync();
    await syncFor(srv, A, l).sync();
    await syncFor(srv, A, t).sync();
    await syncFor(srv, A, p).sync();

    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Oat bowl", "Soup, leeks"]);
    expect(names(p.values.custom_recipes)).toEqual(["Oat bowl", "Soup, leeks"]);
    expect(names(t.values.custom_recipes)).toEqual(["Oat bowl", "Soup, leeks"]);
    expect(names(l.values.custom_recipes)).toEqual(["Oat bowl", "Soup, leeks"]);
  });

  it("phone and tablet both delete X, laptop idle: X is gone everywhere and stays gone after another round", async () => {
    const { srv, p, l, t } = three();
    await syncFor(srv, A, p).sync();
    await syncFor(srv, A, l).sync();
    await syncFor(srv, A, t).sync();

    p.values.custom_recipes = [recipe("y", "Oat bowl")] as never;
    t.values.custom_recipes = [recipe("y", "Oat bowl")] as never;
    await syncFor(srv, A, t).sync();
    await syncFor(srv, A, p).sync();
    await syncFor(srv, A, l).sync(); // laptop: pure pull
    await syncFor(srv, A, t).sync();
    await syncFor(srv, A, l).sync();

    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
    expect(ids(l.values.custom_recipes)).toEqual(["y"]);
    expect(ids(t.values.custom_recipes)).toEqual(["y"]);
  });

  it("concurrent EDITS of the same recipe (no delete): every device converges on one value (last syncer wins, documented)", async () => {
    const { srv, p, l, t } = three();
    await syncFor(srv, A, p).sync();
    await syncFor(srv, A, l).sync();
    await syncFor(srv, A, t).sync();

    p.values.custom_recipes = [recipe("x", "Soup, phone"), recipe("y", "Oat bowl")] as never;
    l.values.custom_recipes = [recipe("x", "Soup, laptop"), recipe("y", "Oat bowl")] as never;
    await syncFor(srv, A, p).sync();
    await syncFor(srv, A, l).sync(); // the later syncer's edit wins the clash
    await syncFor(srv, A, t).sync();
    await syncFor(srv, A, p).sync();

    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Oat bowl", "Soup, laptop"]);
    expect(names(p.values.custom_recipes)).toEqual(["Oat bowl", "Soup, laptop"]);
    expect(names(t.values.custom_recipes)).toEqual(["Oat bowl", "Soup, laptop"]);
  });
});

/* ------------------------------------------------------------------ 3 · delete vs edit races */

describe("RETEST · delete vs edit on one recipe, both orders", () => {
  it("phone deletes X and pushes first, laptop then edits X: the edit survives", async () => {
    const srv = backend();
    const phone = device({ custom_recipes: [recipe("x", "Soup"), recipe("y", "Oat")] });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.custom_recipes = [recipe("y", "Oat")] as never;
    await syncFor(srv, A, phone).sync();
    laptop.values.custom_recipes = [recipe("x", "Soup, edited"), recipe("y", "Oat")] as never;
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Oat", "Soup, edited"]);
    expect(names(phone.values.custom_recipes)).toEqual(["Oat", "Soup, edited"]);
  });

  it("laptop edits X and pushes first, phone then deletes X: the edit survives", async () => {
    const srv = backend();
    const phone = device({ custom_recipes: [recipe("x", "Soup"), recipe("y", "Oat")] });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    laptop.values.custom_recipes = [recipe("x", "Soup, edited"), recipe("y", "Oat")] as never;
    await syncFor(srv, A, laptop).sync();
    phone.values.custom_recipes = [recipe("y", "Oat")] as never;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(names(srv.body(A, "custom_recipes"))).toEqual(["Oat", "Soup, edited"]);
    expect(names(laptop.values.custom_recipes)).toEqual(["Oat", "Soup, edited"]);
  });

  it("edit then delete on the same device before any sync (net: deleted) → gone on the other device", async () => {
    const srv = backend();
    const phone = device({ custom_recipes: [recipe("x", "Soup"), recipe("y", "Oat")] });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.custom_recipes = [recipe("x", "Soup, typo"), recipe("y", "Oat")] as never;
    phone.values.custom_recipes = [recipe("y", "Oat")] as never;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    expect(ids(laptop.values.custom_recipes)).toEqual(["y"]);
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
  });
});

/* ------------------------------------------------------------------ 4 · goals and preferences, per field */

describe("RETEST · goals and preferences merge per field", () => {
  it("phone removes the height field; laptop edits that same height field → the laptop's edit survives", async () => {
    const srv = backend();
    const phone = device({ nutrition_profile: { age: 30, heightCm: 170 } as never });
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.nutrition_profile = { age: 30 } as never;
    await syncFor(srv, A, phone).sync();
    laptop.values.nutrition_profile = { age: 30, heightCm: 172 } as never;
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();
    expect(srv.body(A, "nutrition_profile")).toEqual({ age: 30, heightCm: 172 });
    expect(phone.values.nutrition_profile).toEqual({ age: 30, heightCm: 172 });
  });

  it("phone sets diet to vegan, laptop adds an exclusion: both fields survive on both devices", async () => {
    const srv = backend();
    const phone = device();
    const laptop = device();
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    phone.values.diet_preferences = { diet: "vegan", exclusions: [] } as never;
    laptop.values.diet_preferences = { diet: "none", exclusions: ["peanut"] } as never;
    await syncFor(srv, A, phone).sync();
    await syncFor(srv, A, laptop).sync();
    await syncFor(srv, A, phone).sync();
    expect(phone.values.diet_preferences).toEqual({ diet: "vegan", exclusions: ["peanut"] });
    expect(laptop.values.diet_preferences).toEqual({ diet: "vegan", exclusions: ["peanut"] });
  });
});

/* ------------------------------------------------------------------ 5 · the provenance registry holds no content */

describe("RETEST · the device registry", () => {
  it("holds only item ids, account ids and content hashes; no recipe text, ingredient names or token reaches it or any request", async () => {
    const srv = backend();
    const secret = {
      id: "recipe-abc123",
      name: "Ana's secret soup",
      servings: 2,
      createdAt: 1,
      ingredients: [{ id: "ing-0", name: "Nutella", grams: 40 }],
    };
    const dev = device({ custom_recipes: [secret] as never, nutrition_profile: { firstName: "Ana" } as never });
    await syncFor(srv, A, dev).sync();
    const raw = dev.store.getItem(DOC_OWNERS_KEY) ?? "";
    expect(raw).toContain(A);
    expect(raw).not.toMatch(/Ana|soup|Nutella|secret|token|Bearer|eyJ/i);
    const registry = JSON.parse(raw) as { items: Record<string, { o: string; h: string }> };
    for (const entry of Object.values(registry.items)) {
      expect(Object.keys(entry).sort()).toEqual(["h", "o"]);
    }
    // The registry never leaves the device.
    expect(srv.sent.some((s) => s.body.includes(DOC_OWNERS_KEY) || s.body.includes("doc-owners"))).toBe(false);
    // Only the documents table is touched.
    expect(new Set(srv.sent.map((s) => s.table))).toEqual(new Set(["account_documents"]));
  });
});

/* ------------------------------------------------------------------ 6 · guest-made items */

describe("RETEST · guest-made items go to an account only on its Add", () => {
  it("a guest's items go to the account that answered Add; a later account never receives them", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("g1", "Guest soup")] });
    await syncFor(srv, A, dev).sync(); // the first account answered Add: it takes the guest's item
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["g1"]);

    // Later, the same device: B signs in and must see none of A's items.
    const sessionB = syncFor(srv, B, dev);
    await sessionB.sync();
    expect(srv.body(B, "custom_recipes")).toBeUndefined();
    expect(srv.sentFor(B).every((s) => s.method === "GET")).toBe(true); // B only reads; nothing of A's is written for B
    expect(ids(dev.values.custom_recipes)).toEqual(["g1"]); // still on the device, A's
  });

  it("an item A made while signed in is never adopted by a later account, even after A's sign-out clears its baseline", async () => {
    const srv = backend();
    const dev = device();
    const sessionA = syncFor(srv, A, dev);
    dev.values.custom_recipes = [recipe("a1", "Ana's")] as never;
    sessionA.claim();
    await sessionA.sync();
    signOutOwnerSyncState(A, [dev.store], Date.now());
    await syncFor(srv, B, dev).sync();
    expect(srv.sentFor(B).some((s) => /Ana/.test(s.body))).toBe(false);
    expect(srv.body(B, "custom_recipes")).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ 7 · known caveats, verified */

describe("RETEST · caveat (a): a delete made while signed out", () => {
  it("FIXED in D1-R3 (was medium, silent undo of a deletion): recipe deleted while signed out comes back on re-sign-in (sign-out clears the documents baseline)", async () => {
    const srv = backend();
    const dev = device({ custom_recipes: [recipe("x", "Soup"), recipe("y", "Oat")] });
    await syncFor(srv, A, dev).sync();
    // Sign out (the real sign-out path clears the account's documents baseline), delete X while signed out.
    signOutOwnerSyncState(A, [dev.store], Date.now());
    dev.values.custom_recipes = [recipe("y", "Oat")] as never;
    // Sign back in as the same account.
    await syncFor(srv, A, dev).sync();
    expect(ids(dev.values.custom_recipes)).toEqual(["y"]);
    expect(ids(srv.body(A, "custom_recipes"))).toEqual(["y"]);
  });
});

describe("RETEST · caveat (b): unstamped items on a device that ran the previous build", () => {
  // FIXED in R5-D1LEGACY (was high, privacy on a shared device; an `it.fails`): items nobody owns are GUEST data and no account
  // takes them without the person's Add. B signs in on the new build with NO answer: nothing of them is sent, not even a field.
  it("FIXED in R5-D1LEGACY (was high, privacy on a shared device): items left by an account signed in under the PREVIOUS build (no registry yet) are NOT adopted by the next account that signs in", async () => {
    const srv = backend();
    // The previous build synced the diary for A on this device; its documents were never synced, so they are unstamped.
    const dev = device({
      custom_recipes: [recipe("legacy", "Ana's old soup")],
      nutrition_profile: { firstName: "Ana", age: 41 } as never,
    });
    dev.store.setItem(`mike:sync:state:v1:${A}`, "{}");
    await guestSyncFor(srv, B, dev).sync(); // B is the first to sign in on the new build, and has not answered Add
    expect(srv.sentFor(B).some((s) => /Ana|legacy|firstName/.test(s.body))).toBe(false);
    expect(srv.body(B, "custom_recipes")).toBeUndefined();
    expect(srv.body(B, "nutrition_profile")).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ 8 · held migration (202612040008) */

describe("RETEST · the held migration: RLS and grants", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202612040008_account_documents.sql"), "utf8");
  const code = sql.replace(/--.*$/gm, ""); // comments removed

  it("RLS is enabled and every policy is owner-only (auth.uid() = owner_id); no public, true or 'for all' policy", () => {
    expect(code).toMatch(/alter table public\.account_documents enable row level security;/);
    expect(code).not.toMatch(/disable row level security/i);
    const policies = [...code.matchAll(/create policy[\s\S]*?;/g)].map((m) => m[0]);
    expect(policies.length).toBe(3);
    for (const p of policies) {
      expect(p).toMatch(/auth\.uid\(\)\s*=\s*owner_id/);
      expect(p).not.toMatch(/using\s*\(\s*true\s*\)/i);
      expect(p).not.toMatch(/\bto\s+public\b/i);
      expect(p).not.toMatch(/for all/i);
    }
  });

  it("no delete policy and no delete grant to anyone; account deletion stays a service_role job", () => {
    expect(code).not.toMatch(/for delete/i);
    expect(code).not.toMatch(/grant[^;]*\bdelete\b/i);
  });

  it("anon has no grant (only a revoke); authenticated gets select/insert/update after its own revoke", () => {
    expect(code).not.toMatch(/grant[^;]*\bto\s+(anon|public)\b/i);
    const revokeAnon = code.indexOf("revoke all on public.account_documents from anon;");
    const revokeAuth = code.indexOf("revoke all on public.account_documents from authenticated;");
    const grant = code.indexOf("grant select, insert, update on public.account_documents to authenticated;");
    expect(revokeAnon).toBeGreaterThan(-1);
    expect(revokeAuth).toBeGreaterThan(-1);
    expect(grant).toBeGreaterThan(revokeAuth);
    expect(revokeAuth).toBeGreaterThan(revokeAnon);
  });

  it("the guard trigger blocks owner / key / created_at changes and backwards edit_version; it runs before update", () => {
    expect(code).toMatch(/new\.owner_id is distinct from old\.owner_id/);
    expect(code).toMatch(/new\.doc_key is distinct from old\.doc_key/);
    expect(code).toMatch(/new\.created_at is distinct from old\.created_at/);
    expect(code).toMatch(/new\.edit_version < old\.edit_version/);
    expect(code).toMatch(/before update on public\.account_documents/);
  });

  it("the guard function is SECURITY INVOKER (no definer rights), so it cannot be escalated through search_path", () => {
    // Nit only (not a finding): the function has no `set search_path`; with invoker rights and NEW/OLD-only logic the
    // risk is low. Kept as a regression guard against someone adding `security definer` without a search_path.
    expect(code).not.toMatch(/security definer/i);
    expect(code).toMatch(/language plpgsql/i);
  });
});
