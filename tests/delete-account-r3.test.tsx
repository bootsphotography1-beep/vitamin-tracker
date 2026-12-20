import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD, forgetDeletedAccountSyncState } from "../src/components/DeleteAccountSheet";
import { AppStateProvider } from "../src/state/AppStateContext";
import {
  DOC_COPIES_KEY,
  DOC_OWNERS_KEY,
  DOC_RETAINED_KEY,
  LAST_SYNCED_KEY,
  ROW_OWNERS_KEY,
  createMemoryStore,
  createRowOwners,
  outboxStorageKey,
  ownerSyncKeys,
  retireOwnerSyncState,
  clearOwnerSyncState,
} from "../src/lib/sync";
import { APPLE_REASON_MESSAGES, APPLE_REVOKE_URL, revokeAppleTokens } from "../supabase/functions/delete-account/apple";
import { DELETE_ACCOUNT_MESSAGES, type DeleteAccountOutcome } from "../src/lib/supabaseAuth";

/* M2-D2-R3 · keep-device delete keeps ownership (no other account adopts it), focus return order, quarantined outbox
 * copy, Apple revoke fails closed. The sheet runs against a scripted auth fake (the real stack is in delete-account-retest-ui). */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const authFake = vi.hoisted(() => ({ deleteAccount: vi.fn() }));
vi.mock("../src/state/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      status: "authenticated",
      user: { id: "11111111-1111-4111-8111-111111111111", email: "person@example.com" },
      configured: true,
      busy: false,
      error: null,
      deleteAccount: authFake.deleteAccount,
    }),
  };
});

const OK: DeleteAccountOutcome = { ok: true, status: "deleted", message: DELETE_ACCOUNT_MESSAGES.deleted };

let host: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;
const onClose = vi.fn();
const q = <T extends HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);

async function mount() {
  opener = document.createElement("button");
  document.body.appendChild(opener);
  opener.focus();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <AppStateProvider>
        <DeleteAccountSheet onClose={onClose} reload={() => {}} />
      </AppStateProvider>,
    );
  });
}
async function click(id: string) {
  await act(async () => void q(id)?.click());
}
async function arm() {
  await click("delete-continue");
  await act(async () => {
    const input = q<HTMLInputElement>("delete-confirm-input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, DELETE_CONFIRM_WORD);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  authFake.deleteAccount.mockReset();
  onClose.mockReset();
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  opener?.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("D2-R3 · the sheet asks for eraseLocal only when the box is ticked", () => {
  it("ticked (default): eraseLocal true", async () => {
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await arm();
    await click("delete-submit");
    expect(authFake.deleteAccount).toHaveBeenCalledWith(expect.objectContaining({ eraseLocal: true }));
  });

  it("unticked: no eraseLocal at all", async () => {
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await click("delete-erase-device");
    await arm();
    await click("delete-submit");
    expect(authFake.deleteAccount).toHaveBeenCalledTimes(1);
    expect(authFake.deleteAccount.mock.calls[0][0]).not.toHaveProperty("eraseLocal");
  });

  it("unticked: the row-owner registry and the documents registry survive the sheet's own tidy-up", async () => {
    localStorage.setItem(ROW_OWNERS_KEY, JSON.stringify({ version: 1, users: [A], rows: { "entry:e1": 0 } }));
    localStorage.setItem(DOC_OWNERS_KEY, JSON.stringify({ v: 1, items: { "custom_recipes:r1": { o: A, h: "x" } } }));
    localStorage.setItem(LAST_SYNCED_KEY, "{}");
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await click("delete-erase-device");
    await arm();
    await click("delete-submit");
    await click("delete-finish");
    expect(localStorage.getItem(ROW_OWNERS_KEY)).toContain("entry:e1");
    expect(localStorage.getItem(DOC_OWNERS_KEY)).toContain("custom_recipes:r1");
    expect(localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
  });
});

describe("D2-R3 · the kept diary rows and items are never another account's", () => {
  it("after retireOwnerSyncState the diary rows stay stamped to the deleted account (another account's sync cannot push them)", () => {
    const store = createMemoryStore();
    createRowOwners(store).stamp(A, ["entry:e1", "custom:c1"]);
    retireOwnerSyncState(A, [store]);
    const owners = createRowOwners(store);
    expect(owners.ownerOf("entry:e1")).toBe(A);
    expect(owners.ownerOf("custom:c1")).toBe(A);
    expect(owners.ownerOf("entry:e1")).not.toBe(B);
  });

  it("clears the engine state (outbox + backups, cursors, shadow, docs baseline, snapshot) and this account's retained baseline, nothing else", () => {
    const store = createMemoryStore();
    for (const key of ownerSyncKeys(A)) store.setItem(key, "{}");
    store.setItem(LAST_SYNCED_KEY, "{}");
    store.setItem(DOC_RETAINED_KEY, JSON.stringify({ v: 1, ownerId: A, savedAt: 1, baselines: {} }));
    store.setItem(DOC_OWNERS_KEY, "{}");
    store.setItem(DOC_COPIES_KEY, "{}");
    store.setItem(ROW_OWNERS_KEY, "{}");
    for (const key of ownerSyncKeys(B)) store.setItem(key, "{}");
    retireOwnerSyncState(A, [store]);
    for (const key of [...ownerSyncKeys(A), LAST_SYNCED_KEY, DOC_RETAINED_KEY]) expect(store.getItem(key), key).toBeNull();
    for (const key of [DOC_OWNERS_KEY, DOC_COPIES_KEY, ROW_OWNERS_KEY, ...ownerSyncKeys(B)]) expect(store.getItem(key), key).toBe("{}");
  });

  it("a baseline retained by ANOTHER account is left alone; clearOwnerSyncState (erase) still wipes the registries", () => {
    const store = createMemoryStore();
    const retainedB = JSON.stringify({ v: 1, ownerId: B, savedAt: 1, baselines: {} });
    store.setItem(DOC_RETAINED_KEY, retainedB);
    store.setItem(DOC_OWNERS_KEY, "{}");
    retireOwnerSyncState(A, [store]);
    expect(store.getItem(DOC_RETAINED_KEY)).toBe(retainedB);
    clearOwnerSyncState(A, [store]);
    expect(store.getItem(DOC_OWNERS_KEY)).toBeNull();
    expect(store.getItem(DOC_RETAINED_KEY)).toBeNull();
  });
});

describe("D2-R3 · quarantined outbox copy", () => {
  it("forgetDeletedAccountSyncState removes the account's :corrupt: copies and no other account's", () => {
    const mine = `${outboxStorageKey(A)}:corrupt:abc123`;
    const theirs = `${outboxStorageKey(B)}:corrupt:def456`;
    localStorage.setItem(mine, "x");
    localStorage.setItem(theirs, "y");
    forgetDeletedAccountSyncState(A);
    expect(localStorage.getItem(mine)).toBeNull();
    expect(localStorage.getItem(theirs)).toBe("y");
  });

  it("only drops the row-owner registry when asked (device erased)", () => {
    localStorage.setItem(ROW_OWNERS_KEY, "{}");
    forgetDeletedAccountSyncState(A);
    expect(localStorage.getItem(ROW_OWNERS_KEY)).toBe("{}");
    forgetDeletedAccountSyncState(A, undefined, { dropRowOwners: true });
    expect(localStorage.getItem(ROW_OWNERS_KEY)).toBeNull();
  });
});

describe("D2-R3 · focus goes back to the opener only after the modal dialog is closed", () => {
  it("dialog.close() runs before opener.focus() on Cancel", async () => {
    await mount();
    const order: string[] = [];
    const dialog = q<HTMLDialogElement>("delete-account-sheet")!;
    const realClose = dialog.close?.bind(dialog);
    dialog.close = () => {
      order.push("close");
      realClose?.();
    };
    const realFocus = opener.focus.bind(opener);
    opener.focus = () => {
      order.push(dialog.open ? "focus-while-open" : "focus");
      realFocus();
    };
    // Closing is the parent's job: unmount as the real parent does on onClose.
    onClose.mockImplementation(() => void 0);
    await click("delete-cancel");
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    root = undefined as unknown as Root;
    expect(order[0]).toBe("close");
    expect(order).not.toContain("focus-while-open");
    expect(order).toContain("focus");
    expect(document.activeElement).toBe(opener);
  });
});

describe("D2-R3 · Apple revoke fails closed for an account with no Apple identity", () => {
  const env = {
    APPLE_TEAM_ID: "TEAM123456",
    APPLE_KEY_ID: "KEY1234567",
    APPLE_CLIENT_ID: "com.example.mike",
    APPLE_PRIVATE_KEY: "unused",
  };

  it("an empty identity list: no Apple call at all, a clear reason and message", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    const result = await revokeAppleTokens({ env, authorizationCode: "code", expectedSubjects: [], fetch });
    expect(result).toEqual({ revoked: false, reason: "no_apple_identity" });
    expect(fetch).not.toHaveBeenCalled();
    expect(APPLE_REASON_MESSAGES.no_apple_identity).toMatch(/isn’t linked to Apple/);
    expect(APPLE_REVOKE_URL).toMatch(/revoke/);
  });

  it("no code still reports no_code (nothing to ignore)", async () => {
    const fetch = vi.fn();
    const result = await revokeAppleTokens({ env, authorizationCode: undefined, expectedSubjects: [], fetch });
    expect(result).toEqual({ revoked: false, reason: "no_code" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
