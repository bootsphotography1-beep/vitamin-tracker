import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD } from "../src/components/DeleteAccountSheet";
import { AppStateProvider } from "../src/state/AppStateContext";
import { STORAGE_KEY } from "../src/lib/storage";
import { DELETE_ACCOUNT_MESSAGES, type DeleteAccountOutcome } from "../src/lib/supabaseAuth";

/* M2-D2-R2 · the Sign in with Apple step of the delete sheet: re-authenticate, send the fresh code, cancel = nothing
 * deleted, web = honest copy, success hint depends on whether the server revoked. The auth context is a fake. */

const auth = vi.hoisted(() => ({
  hasAppleIdentity: true,
  canReauthWithApple: true,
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

const OK: DeleteAccountOutcome = { ok: true, status: "deleted", message: DELETE_ACCOUNT_MESSAGES.deleted };
const REVOKED: DeleteAccountOutcome = { ...OK, appleRevoked: true };
const NOT_REVOKED: DeleteAccountOutcome = { ...OK, appleRevoked: false, appleReason: "not_configured" };

let host: HTMLDivElement;
let root: Root;
const onClose = vi.fn();
const reload = vi.fn();

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <AppStateProvider>
        <DeleteAccountSheet onClose={onClose} reload={reload} />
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
async function toSubmit() {
  await click("delete-continue");
  await type(DELETE_CONFIRM_WORD);
  await click("delete-submit");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }));
  Object.assign(auth, { hasAppleIdentity: true, canReauthWithApple: true, configured: true });
  auth.deleteAccount.mockReset();
  auth.reauthenticateWithApple.mockReset();
  onClose.mockReset();
  reload.mockReset();
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DeleteAccountSheet · Sign in with Apple re-authentication", () => {
  it("an Apple account on iPhone is sent to a confirm-with-Apple step first; nothing is deleted yet", async () => {
    await mount();
    await toSubmit();
    expect(step()).toBe("apple");
    expect(q("delete-account-sheet")!.textContent).toMatch(/Confirm with Apple/);
    expect(q("delete-account-sheet")!.textContent).toMatch(/Nothing is deleted until you do/);
    expect(auth.deleteAccount).not.toHaveBeenCalled();
    expect(auth.reauthenticateWithApple).not.toHaveBeenCalled();
  });

  it("confirming with Apple sends the fresh code with the delete request, then shows the revoked note", async () => {
    auth.reauthenticateWithApple.mockResolvedValue({ ok: true, authorizationCode: "fresh-code" });
    auth.deleteAccount.mockResolvedValue(REVOKED);
    await mount();
    await toSubmit();
    await click("delete-apple-confirm");
    expect(auth.deleteAccount).toHaveBeenCalledTimes(1);
    expect(auth.deleteAccount).toHaveBeenCalledWith({ eraseLocal: true, appleAuthorizationCode: "fresh-code" });
    expect(step()).toBe("done");
    expect(q("delete-apple-revoked")).not.toBeNull();
    expect(q("delete-apple-hint")).toBeNull();
  });

  it("when the server could not revoke, the done screen shows the Settings removal hint (and the account is deleted)", async () => {
    auth.reauthenticateWithApple.mockResolvedValue({ ok: true, authorizationCode: "fresh-code" });
    auth.deleteAccount.mockResolvedValue(NOT_REVOKED);
    await mount();
    await toSubmit();
    await click("delete-apple-confirm");
    expect(step()).toBe("done");
    expect(q("delete-apple-revoked")).toBeNull();
    expect(q("delete-apple-hint")!.textContent).toMatch(/Settings › your name › Sign in with Apple/);
    expect(q("delete-apple-hint")!.textContent).toMatch(/Stop Using Apple ID/);
  });

  it("cancelling Apple stops the deletion: nothing is deleted and the person can go back", async () => {
    auth.reauthenticateWithApple.mockResolvedValue({ ok: false, canceled: true });
    await mount();
    await toSubmit();
    await click("delete-apple-confirm");
    expect(auth.deleteAccount).not.toHaveBeenCalled();
    expect(step()).toBe("apple");
    expect(q("delete-apple-notice")!.textContent).toMatch(/canceled.*nothing was deleted/i);
    await click("delete-apple-back");
    expect(step()).toBe("final");
  });

  it("an Apple failure stops too and says nothing was deleted", async () => {
    auth.reauthenticateWithApple.mockResolvedValue({ ok: false, canceled: false, unavailable: false, message: "Apple didn’t confirm. Try again." });
    await mount();
    await toSubmit();
    await click("delete-apple-confirm");
    expect(auth.deleteAccount).not.toHaveBeenCalled();
    expect(q("delete-apple-notice")!.textContent).toMatch(/Apple didn’t confirm.*Nothing was deleted/);
  });

  it("a thrown re-authentication is treated like a failure, never as consent", async () => {
    auth.reauthenticateWithApple.mockRejectedValue(new Error("native crash"));
    await mount();
    await toSubmit();
    await click("delete-apple-confirm");
    expect(auth.deleteAccount).not.toHaveBeenCalled();
    expect(step()).toBe("apple");
  });

  it("after a failed delete the retry reuses the still-fresh code and does not ask Apple again", async () => {
    auth.reauthenticateWithApple.mockResolvedValue({ ok: true, authorizationCode: "fresh-code" });
    auth.deleteAccount
      .mockResolvedValueOnce({ ok: false, status: "network", message: DELETE_ACCOUNT_MESSAGES.network })
      .mockResolvedValueOnce(REVOKED);
    await mount();
    await toSubmit();
    await click("delete-apple-confirm");
    expect(step()).toBe("error");
    await click("delete-retry");
    expect(auth.reauthenticateWithApple).toHaveBeenCalledTimes(1);
    expect(auth.deleteAccount).toHaveBeenLastCalledWith({ eraseLocal: true, appleAuthorizationCode: "fresh-code" });
    expect(step()).toBe("done");
  });

  it("a held code older than four minutes is not reused: Apple is asked again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      auth.reauthenticateWithApple.mockResolvedValue({ ok: true, authorizationCode: "fresh-code" });
      auth.deleteAccount.mockResolvedValueOnce({ ok: false, status: "network", message: DELETE_ACCOUNT_MESSAGES.network });
      await mount();
      await toSubmit();
      await click("delete-apple-confirm");
      expect(step()).toBe("error");
      vi.setSystemTime(Date.now() + 5 * 60 * 1000);
      await click("delete-retry");
      expect(step()).toBe("apple");
    } finally {
      vi.useRealTimers();
    }
  });

  it("on the web (no in-place Apple sign-in) the delete runs with no code and the copy is honest up front", async () => {
    auth.canReauthWithApple = false;
    auth.deleteAccount.mockResolvedValue(NOT_REVOKED);
    await mount();
    await click("delete-continue");
    expect(q("delete-apple-web-note")!.textContent).toMatch(/can’t be disconnected from the web/);
    await type(DELETE_CONFIRM_WORD);
    await click("delete-submit");
    expect(auth.reauthenticateWithApple).not.toHaveBeenCalled();
    expect(auth.deleteAccount).toHaveBeenCalledWith({ eraseLocal: true });
    expect(step()).toBe("done");
    expect(q("delete-apple-hint")).not.toBeNull();
  });

  it("an email account never sees the Apple step or the Apple hint", async () => {
    auth.hasAppleIdentity = false;
    auth.deleteAccount.mockResolvedValue(OK);
    await mount();
    await toSubmit();
    expect(auth.reauthenticateWithApple).not.toHaveBeenCalled();
    expect(step()).toBe("done");
    expect(q("delete-apple-hint")).toBeNull();
    expect(q("delete-account-sheet")!.textContent).not.toMatch(/Apple/);
  });

  it("the Apple step has no WCAG A/AA violations", async () => {
    await mount();
    await toSubmit();
    const results = await axe.run(q("delete-account-sheet")!, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("DeleteAccountSheet · on-device accounts", () => {
  it("never mention our servers; deleting removes the account from this device only", async () => {
    auth.configured = false;
    auth.hasAppleIdentity = false;
    auth.deleteAccount.mockResolvedValue(OK);
    await mount();
    const text = q("delete-account-sheet")!.textContent ?? "";
    expect(text).toMatch(/deletes your account here/);
    expect(text).toMatch(/never stored on our servers/);
    expect(text).not.toMatch(/synced to our servers/);
    await toSubmit();
    expect(q("delete-done")!.textContent).toMatch(/deleted here/);
    expect(q("delete-done")!.textContent).not.toMatch(/synced/);
    expect(q("delete-apple-hint")).toBeNull();
  });
});
