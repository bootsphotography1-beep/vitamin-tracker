import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { ROW_OWNERS_KEY, SESSION_OWNER_KEY } from "../src/lib/sync";
import type { ConflictRecord } from "../src/lib/sync";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";
import { describeKeptRecord, keptNote } from "../src/components/SyncStatus";
import { initialAppState, reducer } from "../src/state/AppStateContext";

/* M2-R6-SYNC · the pieces the controller-level suites cannot see.
 *   1. The app stamps a NEW row to the signed-in account in the step that writes it (AppStateContext → stampCreatedRows). That is
 *      what replaced the retired device-session record (R5D1LT-1): nothing assigns an unowned row to an account by inference.
 *   2. The kept-copy wording for a value that a winning edit replaced (R5-TEST-2).
 * The conflict rule itself (edit_version decides, the server's row wins a tie, no clock) is covered where it was found:
 * tests/sync-r5-verify.test.tsx (R5-TEST-1/-2), sync-r5-s02.test.tsx, sync-core.test.ts, sync-wiring-*.test.tsx. */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const DAY = "2026-12-01";

const entry = (id: string, over: Partial<DiaryEntry> = {}): DiaryEntry => ({ id, date: DAY, foodId: "usda-171477", grams: 100, name: "Chicken", meal: "lunch", addedAt: 1, ...over });
const food = (id: string): CustomFood => ({ id, name: "Soup", brand: "Home", servingGrams: 150, servingLabel: "1 bowl", perServing: { energy: 100 }, createdAt: 1 }) as CustomFood;

function signIn(userId: string, accessToken = "hosted-token"): void {
  window.localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ accessToken, refreshToken: "refresh", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "t@example.invalid" } }));
}
const registry = (): { users: string[]; rows: Record<string, number> } | null => {
  const raw = window.localStorage.getItem(ROW_OWNERS_KEY);
  return raw ? JSON.parse(raw) : null;
};
const ownerOf = (key: string): string | null => {
  const doc = registry();
  const index = doc?.rows[key];
  return doc && typeof index === "number" ? doc.users[index] ?? null : null;
};

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  window.localStorage.clear();
});

describe("R6-SYNC · a row made while signed in is stamped to its account when it is written", () => {
  it("a new diary entry is the signed-in account's from the moment it is saved (before any sync could run)", () => {
    signIn(A);
    const next = reducer(initialAppState(), { type: "saveEntry", entry: entry("e1") });
    expect(next.diary.map((e) => e.id)).toEqual(["e1"]);
    expect(ownerOf("entry:e1")).toBe(A);
  });

  it("Quick Log entries, a new custom food and a quick-macro entry (+ its food) are stamped too", () => {
    signIn(A);
    let state = reducer(initialAppState(), { type: "saveEntries", entries: [entry("q1"), entry("q2")] });
    state = reducer(state, { type: "saveCustomFood", food: food("c1") });
    state = reducer(state, { type: "saveQuickMacroEntry", entry: entry("m1", { foodId: "c2" }), food: food("c2") } as never);
    expect(["entry:q1", "entry:q2", "custom:c1", "entry:m1", "custom:c2"].map(ownerOf)).toEqual([A, A, A, A, A]);
    expect(state.diary).toHaveLength(3);
  });

  it("editing a row that already exists (a guest row) does NOT stamp it: an edit is not a creation", () => {
    const start = { ...initialAppState(), diary: [entry("guest-1")] };
    signIn(A);
    const next = reducer(start, { type: "saveEntry", entry: entry("guest-1", { grams: 250 }) });
    expect(next.diary[0].grams).toBe(250);
    expect(ownerOf("entry:guest-1")).toBeNull();
  });

  it("a guest (no session) and an on-device account stamp nothing and write no sync key", () => {
    reducer(initialAppState(), { type: "saveEntry", entry: entry("g1") });
    expect(window.localStorage.getItem(ROW_OWNERS_KEY)).toBeNull();
    signIn("local-user", "local-token");
    reducer(initialAppState(), { type: "saveEntry", entry: entry("g2") });
    signIn("not-a-uuid");
    reducer(initialAppState(), { type: "saveEntry", entry: entry("g3") });
    expect(window.localStorage.getItem(ROW_OWNERS_KEY)).toBeNull();
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? "");
    expect(keys.filter((k) => k.startsWith("mike:sync:"))).toEqual([]);
  });

  it("a row already stamped to another account is never re-assigned, and no device-session record is written", () => {
    signIn(B);
    reducer(initialAppState(), { type: "saveEntry", entry: entry("shared") });
    expect(ownerOf("entry:shared")).toBe(B);
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    signIn(A);
    reducer({ ...initialAppState(), diary: [] }, { type: "saveEntry", entry: entry("shared") }); // the same id saved again as "new" by A
    expect(ownerOf("entry:shared")).toBe(B);
    expect(window.localStorage.getItem(SESSION_OWNER_KEY)).toBeNull();
  });

  it("the stamp holds an account id and a row id only (no token, no content)", () => {
    signIn(A);
    reducer(initialAppState(), { type: "saveEntry", entry: entry("e1", { name: "Secret lunch" }) });
    const raw = window.localStorage.getItem(ROW_OWNERS_KEY) ?? "";
    expect(raw).not.toMatch(/hosted-token|refresh|Secret|Chicken/);
    expect(JSON.parse(raw)).toEqual({ version: 1, users: [A], rows: { "entry:e1": 0 } });
  });
});

describe("R6-SYNC · kept copies say whose value was kept", () => {
  const lost: ConflictRecord = { kind: "entry", id: "e1", name: "Oats", date: DAY, meal: "breakfast", grams: 40, madeAt: "2026-12-03T10:00:00.000Z", localVersion: 2, remoteVersion: 2 };
  const replaced: ConflictRecord = { ...lost, grams: 120, localVersion: 3, remoteVersion: 2, replaced: true };

  it("a change another device beat keeps the existing sentence", () => {
    expect(keptNote([lost])).toBe("Another device changed this first, so your version from this device is kept here, not sent.");
    expect(keptNote([lost, lost])).toBe("Another device changed these first, so your version from this device is kept here, not sent.");
  });

  it("a value that this device's winning edit replaced is described as another device's version, kept as a copy", () => {
    expect(keptNote([replaced])).toBe("Your edit replaced a version from another device. It is kept here as a copy.");
    expect(keptNote([replaced, { ...replaced, id: "e2" }])).toBe("Your edit replaced versions from another device. They are kept here as copies.");
    expect(keptNote([lost, replaced])).toMatch(/some of these first.*replaced a version from another device/);
  });

  it("a replaced removal reads 'removed on the other device', a lost one 'removed here'", () => {
    expect(describeKeptRecord({ ...replaced, deleted: true }).what).toMatch(/\(removed on the other device\)$/);
    expect(describeKeptRecord({ ...lost, deleted: true }).what).toMatch(/\(removed here\)$/);
  });
});
