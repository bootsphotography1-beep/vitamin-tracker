import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD } from "../src/components/DeleteAccountSheet";
import { AppStateProvider } from "../src/state/AppStateContext";
import { STORAGE_KEY } from "../src/lib/storage";
import { DELETE_ACCOUNT_MESSAGES, type DeleteAccountOutcome } from "../src/lib/supabaseAuth";

/* M2-R5-DB · the delete sheet's done screen for a retry after an earlier delete (status already_deleted). The copy must not
 * claim that this call removed anything. The auth context is a fake; the account is not Apple-linked, so no Apple step. */

const auth = vi.hoisted(() => ({
  hasAppleIdentity: false,
  canReauthWithApple: false,
  configured: true,
  deleteAccount: vi.fn(),
  reauthenticateWithApple: vi.fn(),
}));

vi.mock("../src/state/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      status: "authenticated",
      user: { id: "11111111-1111-4111-8111-111111111111", email: "person@example.com" },
      busy: false,
      error: null,
      ...auth,
    }),
  };
});

const ALREADY: DeleteAccountOutcome = { ok: true, status: "already_deleted", message: DELETE_ACCOUNT_MESSAGES.already_deleted };
const DELETED: DeleteAccountOutcome = { ok: true, status: "deleted", message: DELETE_ACCOUNT_MESSAGES.deleted };

let host: HTMLDivElement;
let root: Root;

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <AppStateProvider>
        <DeleteAccountSheet onClose={vi.fn()} reload={vi.fn()} />
      </AppStateProvider>,
    );
  });
}
const q = <T extends HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);
const step = () => q("delete-account-sheet")!.getAttribute("data-step");
async function click(id: string) {
  await act(async () => void q(id)?.click());
}
async function type(value: string) {
  const input = q<HTMLInputElement>("delete-confirm-input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function runToDone(outcome: DeleteAccountOutcome) {
  auth.deleteAccount.mockResolvedValue(outcome);
  await mount();
  await click("delete-continue");
  await type(DELETE_CONFIRM_WORD);
  await click("delete-submit");
  expect(step()).toBe("done");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }));
  auth.deleteAccount.mockReset();
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DeleteAccountSheet · a retry after an earlier delete (M2-R5-DB)", () => {
  it("already_deleted says nothing new was removed on the servers, and does not say this call deleted the account's data", async () => {
    await runToDone(ALREADY);
    const lead = q("delete-done")!.textContent ?? "";
    expect(lead).toMatch(/already deleted on our servers/);
    expect(lead).toMatch(/nothing new was removed there/);
    expect(lead).not.toMatch(/were deleted/);
  });

  it("a first delete keeps its original copy (control)", async () => {
    await runToDone(DELETED);
    const lead = q("delete-done")!.textContent ?? "";
    expect(lead).toMatch(/Your account and the diary data synced to it were deleted/);
    expect(lead).not.toMatch(/already deleted/);
  });
});
