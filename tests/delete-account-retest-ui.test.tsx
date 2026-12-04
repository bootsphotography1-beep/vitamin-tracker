import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD } from "../src/components/DeleteAccountSheet";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SyncProvider } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import {
  LAST_SYNCED_KEY,
  ROW_OWNERS_KEY,
  ownerSyncKeys,
  shadowStorageKey,
} from "../src/lib/sync/adapter";
import { DOC_COPIES_KEY, DOC_OWNERS_KEY, DOC_RETAINED_KEY, docsStorageKey } from "../src/lib/sync/documents";
import { STORAGE_KEY } from "../src/lib/storage";

/* M2-D2-RETEST · the delete sheet wired to the REAL auth and sync providers (no fakes), with only the network faked:
 * the function answers 200 "deleted" for the account's own delete, and everything else is offline (503), as in
 * tests/delete-account-signout-erase.test.tsx. Checks what is left in localStorage after an erase and after a
 * keep-the-diary delete, and what a late sync write does on the finished screen. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "https://sync-test.invalid";
const ANON = "anon-public-key-for-tests";
const ENTRY = { id: "e1", name: "Oats", grams: 60, meal: "breakfast" };

let host: HTMLDivElement | null = null;
let root: Root | null = null;
const onClose = vi.fn();
const reload = vi.fn();
let deleteCalls = 0;

const q = <T extends HTMLElement>(testId: string) => host!.querySelector<T>(`[data-testid="${testId}"]`);
const step = () => q("delete-account-sheet")?.getAttribute("data-step") ?? null;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
async function click(testId: string) {
  await act(async () => {
    q(testId)?.click();
  });
}
async function type(value: string) {
  const input = q<HTMLInputElement>("delete-confirm-input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Everything this device holds for the account: the diary, sync state, row owners, documents state, and an unrelated key. */
function seedDevice(): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: "access-test", refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: OWNER, email: "test@example.invalid" } }),
  );
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: 1, diary: [ENTRY], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }),
  );
  window.localStorage.setItem("mike:notes:v1", "[]");
  window.localStorage.setItem("unrelated:key", "keep");
  window.localStorage.setItem(
    shadowStorageKey(OWNER),
    JSON.stringify({ version: 1, entries: { e1: { localId: "e1", clientEntryId: "e1", foodId: "oats", editVersion: 1, deletedAt: null } }, customs: {}, byLocalId: {}, localOnly: {} }),
  );
  // Every per-account key except the outbox, which is seeded only by the quarantine test below (a readable but
  // empty outbox value is not a real state, and an unreadable one is quarantined by sync on purpose).
  for (const key of ownerSyncKeys(OWNER)) if (!key.startsWith("mike:sync:outbox")) window.localStorage.setItem(key, "{}");
  window.localStorage.setItem(docsStorageKey(OWNER), JSON.stringify({ version: 1, baselines: {} }));
  window.localStorage.setItem(ROW_OWNERS_KEY, JSON.stringify({ "entry:e1": OWNER }));
  window.localStorage.setItem(LAST_SYNCED_KEY, JSON.stringify({ version: 1, ownerId: OWNER, savedAt: Date.now(), shadow: { entries: {} }, pending: { entries: [], customs: [] } }));
  // D1's device-level documents state (ids, hashes, content copies, retained baseline).
  window.localStorage.setItem(DOC_OWNERS_KEY, JSON.stringify({ "recipe:r1": { o: OWNER, h: "abc" } }));
  window.localStorage.setItem(DOC_COPIES_KEY, JSON.stringify({ v: 1, copies: { "recipe:r1": { o: OWNER, v: { name: "Soup" } } }, shelf: {} }));
  window.localStorage.setItem(DOC_RETAINED_KEY, JSON.stringify({ v: 1, owner: OWNER, hashes: { "recipe:r1": "abc" } }));
}

const syncKeys = (): string[] => {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key?.startsWith("mike:sync:")) keys.push(key);
  }
  return keys;
};

async function mountApp(): Promise<void> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const opener = document.createElement("button");
  document.body.appendChild(opener);
  await act(async () => {
    root!.render(
      createElement(
        AuthProvider,
        null,
        createElement(
          AppStateProvider,
          null,
          createElement(
            SyncProvider,
            { config: { url: BASE_URL, anonKey: ANON }, autoSync: false, fetchImpl: async () => new Response("{}", { status: 503 }) },
            createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }),
          ),
        ),
      ),
    );
  });
  // Let sync's start-up settle before the delete, as a real session would.
  await flush();
}

async function deleteWith(eraseDevice: boolean): Promise<void> {
  await flush();
  expect(step()).toBe("confirm");
  if (!eraseDevice) await click("delete-erase-device"); // the box starts ticked
  await click("delete-continue");
  await type(DELETE_CONFIRM_WORD);
  await click("delete-submit");
  await flush();
  expect(step()).toBe("done");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("VITE_SUPABASE_URL", BASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
  deleteCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("/functions/v1/delete-account")) {
        deleteCalls += 1;
        return new Response(JSON.stringify({ ok: true, status: "deleted" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 503 });
    }),
  );
  window.localStorage.clear();
  onClose.mockReset();
  reload.mockReset();
  seedDevice();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.querySelectorAll("button").forEach((b) => b.remove());
  root = null;
  host = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("RETEST · delete with 'also erase this device' (default, ticked)", () => {
  it("leaves no mike:sync:* key on the device, including D1's documents keys", async () => {
    await mountApp();
    await deleteWith(true);
    expect(deleteCalls).toBe(1);
    expect(syncKeys()).toEqual([]);
    for (const key of [LAST_SYNCED_KEY, ROW_OWNERS_KEY, DOC_OWNERS_KEY, DOC_COPIES_KEY, DOC_RETAINED_KEY, docsStorageKey(OWNER), ...ownerSyncKeys(OWNER)]) {
      expect(window.localStorage.getItem(key), key).toBeNull();
    }
  });

  it("the diary is erased too: no entry of the account is left in storage", async () => {
    await mountApp();
    await deleteWith(true);
    const stored = window.localStorage.getItem(STORAGE_KEY) ?? "";
    expect(stored).not.toContain("Oats");
    expect(stored).not.toContain('"e1"');
    expect(window.localStorage.getItem("mike:notes:v1")).toBeNull();
    expect(window.localStorage.getItem("unrelated:key")).toBe("keep");
  });

  it("the erase is followed by a reload, and the account's session is gone", async () => {
    await mountApp();
    await deleteWith(true);
    await click("delete-finish");
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(AUTH_SESSION_KEY)).toBeNull();
  });
});

describe("RETEST · delete with the box unticked (keep the diary)", () => {
  it("keeps the local diary, but the account's sync state is gone", async () => {
    await mountApp();
    await deleteWith(false);
    const stored = window.localStorage.getItem(STORAGE_KEY) ?? "";
    expect(stored).toContain("Oats");
    expect(window.localStorage.getItem("unrelated:key")).toBe("keep");
    for (const key of [LAST_SYNCED_KEY, docsStorageKey(OWNER), ...ownerSyncKeys(OWNER)]) {
      expect(window.localStorage.getItem(key), key).toBeNull();
    }
    // D2-R3: the row-owner registry STAYS, so the kept diary rows stay stamped to the deleted account (never adopted).
    expect(window.localStorage.getItem(ROW_OWNERS_KEY)).toContain(OWNER);
    // The device-level guest marker (and the cross-tab lease) are deliberately kept by sync; nothing of the account is.
    // D2-R3: apart from those, only the ownership registries remain (they keep the kept data stamped to the deleted account).
    const keep = new Set(["mike:sync:guest-marker:v1", ROW_OWNERS_KEY, DOC_OWNERS_KEY, DOC_COPIES_KEY]);
    expect(syncKeys().filter((key) => !key.includes(":lease:") && !keep.has(key))).toEqual([]);
  });

  it("D2-R3: the documents registry and copies are KEPT (stamped to the deleted account, so no one adopts them); only its retained baseline goes", async () => {
    await mountApp();
    await deleteWith(false);
    expect(window.localStorage.getItem(DOC_OWNERS_KEY)).toContain(OWNER);
    expect(window.localStorage.getItem(DOC_RETAINED_KEY)).toBeNull();
  });

  it("the sheet does not reload the page when the box is unticked", async () => {
    await mountApp();
    await deleteWith(false);
    await click("delete-finish");
    await flush();
    expect(reload).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("RETEST · a late sync snapshot on the finished screen", () => {
  it("Escape from the done screen forgets a snapshot written after the erase", async () => {
    await mountApp();
    await deleteWith(true);
    window.localStorage.setItem(LAST_SYNCED_KEY, JSON.stringify({ version: 1, ownerId: OWNER, savedAt: Date.now(), shadow: { entries: { e1: {} } }, pending: { entries: [], customs: [] } }));
    await act(async () => {
      q("delete-account-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await flush();
    expect(window.localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("Escape is ignored while the deletion is still running (no request is repeated, nothing is closed)", async () => {
    // Hold the server's answer so the sheet stays in its working step while Escape is pressed.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).includes("/functions/v1/delete-account")) {
          deleteCalls += 1;
          await held;
          return new Response(JSON.stringify({ ok: true, status: "deleted" }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response("{}", { status: 503 });
      }),
    );
    await mountApp();
    await flush();
    await click("delete-continue");
    await type(DELETE_CONFIRM_WORD);
    await click("delete-submit");
    expect(step()).toBe("working");
    await act(async () => {
      q("delete-account-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(0);
    expect(step()).toBe("working");
    await act(async () => release());
    await flush();
    expect(step()).toBe("done");
    expect(deleteCalls).toBe(1);
    expect(onClose).toHaveBeenCalledTimes(0);
  });

  // FINDING (low) · RETEST: "keep the diary" should leave no sync state of the deleted account. A quarantined copy of
  // the account's unreadable outbox (`mike:sync:outbox:v1:<owner>:corrupt:<hash>`, written by sync on purpose so the
  // damaged payload is not lost) is not in ownerSyncKeys, so the keep-diary delete leaves it behind. It is removed
  // when the erase box is ticked. Expected: no mike:sync:* key of the account after a keep-diary delete.
  // Actual: the quarantined copy remains. (Severity low: it is inert, but it holds the account's pending changes.)
  it("FINDING (low, fixed in D2-R3) · a keep-the-diary delete leaves no quarantined copy of the account's outbox", async () => {
    window.localStorage.setItem(`mike:sync:outbox:v1:${OWNER}`, "not-json{");
    await mountApp();
    await deleteWith(false);
    expect(syncKeys().filter((key) => key.includes(OWNER))).toEqual([]);
  });
});
