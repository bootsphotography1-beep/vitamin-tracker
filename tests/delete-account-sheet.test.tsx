import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD, eraseDeviceData } from "../src/components/DeleteAccountSheet";
import { AppStateProvider } from "../src/state/AppStateContext";
import { LAST_SYNCED_KEY, ROW_OWNERS_KEY, ownerSyncKeys } from "../src/lib/sync/adapter";
import { STORAGE_KEY } from "../src/lib/storage";
import { DELETE_ACCOUNT_MESSAGES, type DeleteAccountOutcome } from "../src/lib/supabaseAuth";

/* M2-D2 · the confirmation sheet. The auth context is replaced by a fake whose deleteAccount is scripted. */

const OWNER = "11111111-1111-4111-8111-111111111111";

const authFake = vi.hoisted(() => ({
  deleteAccount: vi.fn(),
}));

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
const NETWORK: DeleteAccountOutcome = { ok: false, status: "network", message: DELETE_ACCOUNT_MESSAGES.network };

let host: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;
const onClose = vi.fn();
const onExport = vi.fn();
const reload = vi.fn();

async function mount(props: { withExport?: boolean } = {}) {
  opener = document.createElement("button");
  opener.textContent = "Delete account";
  document.body.appendChild(opener);
  opener.focus();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <AppStateProvider>
        <DeleteAccountSheet onClose={onClose} onExport={props.withExport === false ? undefined : onExport} reload={reload} />
      </AppStateProvider>,
    );
  });
}

const q = <T extends HTMLElement>(testId: string) => host.querySelector<T>(`[data-testid="${testId}"]`);

async function click(testId: string) {
  await act(async () => {
    q(testId)?.click();
  });
}

async function type(value: string) {
  const input = q<HTMLInputElement>("delete-confirm-input")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function arm() {
  await click("delete-continue");
  await type(DELETE_CONFIRM_WORD);
}

function seedDevice() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }));
  localStorage.setItem("mike:notes:v1", "[]");
  localStorage.setItem("bloom:weight-log:v1", "[]");
  localStorage.setItem("mike:web-appearance", "dark");
  localStorage.setItem(LAST_SYNCED_KEY, "{}");
  localStorage.setItem(ROW_OWNERS_KEY, "{}");
  for (const key of ownerSyncKeys(OWNER)) localStorage.setItem(key, "{}");
  localStorage.setItem("unrelated:key", "keep");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  authFake.deleteAccount.mockReset();
  onClose.mockReset();
  onExport.mockReset();
  reload.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  opener?.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DeleteAccountSheet · first step", () => {
  it("explains what is deleted, defaults 'erase this device' ON, and offers an export first", async () => {
    await mount();
    const dialog = q<HTMLDialogElement>("delete-account-sheet")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(host.textContent).toMatch(/permanently deletes your account and all the diary data synced to our servers/);
    const erase = q<HTMLInputElement>("delete-erase-device")!;
    expect(erase.checked).toBe(true);
    expect(host.textContent).toContain("Also erase the data saved here");
    await click("delete-export-first");
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(authFake.deleteAccount).not.toHaveBeenCalled();
  });

  it("hides the export link when the parent has no export to offer", async () => {
    await mount({ withExport: false });
    expect(q("delete-export-first")).toBeNull();
  });

  it("exposes accessible names: labelled and described dialog, labelled checkbox, named buttons", async () => {
    await mount();
    const dialog = q<HTMLDialogElement>("delete-account-sheet")!;
    const title = document.getElementById(dialog.getAttribute("aria-labelledby")!);
    const desc = document.getElementById(dialog.getAttribute("aria-describedby")!);
    expect(title?.tagName).toBe("H2");
    expect(title?.textContent).toBe("Delete your account?");
    expect(desc?.textContent).toMatch(/can’t be undone/);
    const erase = q<HTMLInputElement>("delete-erase-device")!;
    expect(host.querySelector(`label[for="${erase.id}"]`)?.textContent).toBe("Also erase the data saved here");
    expect(document.getElementById(erase.getAttribute("aria-describedby")!)?.textContent).toMatch(/erased too/);
    for (const b of host.querySelectorAll("button")) expect((b.textContent ?? "").trim().length).toBeGreaterThan(0);
  });

  it("moves focus to the heading, and Escape closes the sheet", async () => {
    await mount();
    expect(document.activeElement?.tagName).toBe("H2");
    await act(async () => {
      q("delete-account-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(authFake.deleteAccount).not.toHaveBeenCalled();
  });

  it("hands focus back to the control that opened the sheet when it goes away", async () => {
    await mount();
    expect(document.activeElement).not.toBe(opener);
    await act(async () => root.unmount());
    expect(document.activeElement).toBe(opener);
  });
});

describe("DeleteAccountSheet · second confirm", () => {
  it("needs the word DELETE typed: nothing is sent until then", async () => {
    await mount();
    await click("delete-continue");
    expect(document.activeElement).toBe(q("delete-confirm-input"));
    const submit = q<HTMLButtonElement>("delete-submit")!;
    expect(submit.disabled).toBe(true);
    await type("delet");
    expect(q<HTMLButtonElement>("delete-submit")!.disabled).toBe(true);
    await click("delete-submit");
    expect(authFake.deleteAccount).not.toHaveBeenCalled();
    await type("delete");
    expect(q<HTMLButtonElement>("delete-submit")!.disabled).toBe(false);
    const input = q<HTMLInputElement>("delete-confirm-input")!;
    expect(host.querySelector(`label[for="${input.id}"]`)?.textContent).toBe("Type DELETE to confirm");
  });

  it("Back returns to the first step with the choice kept", async () => {
    await mount();
    await click("delete-erase-device");
    await click("delete-continue");
    await click("delete-back");
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("confirm");
    expect(q<HTMLInputElement>("delete-erase-device")!.checked).toBe(false);
  });
});

describe("DeleteAccountSheet · deleting", () => {
  it("success with erase ON: signs out via the auth context, wipes the device, shows the confirmation, reloads on Done", async () => {
    seedDevice();
    let release!: (value: DeleteAccountOutcome) => void;
    authFake.deleteAccount.mockImplementation(() => new Promise<DeleteAccountOutcome>((resolve) => { release = resolve; }));
    await mount();
    await arm();
    await click("delete-submit");
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("working");
    expect(q("delete-progress")?.getAttribute("role")).toBe("status");
    expect(q("delete-account-sheet")!.getAttribute("aria-busy")).toBe("true");
    // Not closable mid-flight.
    await act(async () => {
      q("delete-account-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(localStorage.getItem("mike:notes:v1")).not.toBeNull();

    await act(async () => release(OK));
    expect(authFake.deleteAccount).toHaveBeenCalledTimes(1);
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("done");
    expect(q("delete-done")?.textContent).toMatch(/account and the diary data synced to it were deleted/);
    expect(q("delete-done")?.textContent).toMatch(/erased too/);
    expect(localStorage.getItem("mike:notes:v1")).toBeNull();
    expect(localStorage.getItem("bloom:weight-log:v1")).toBeNull();
    expect(localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
    expect(localStorage.getItem(ROW_OWNERS_KEY)).toBeNull();
    for (const key of ownerSyncKeys(OWNER)) expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem("mike:web-appearance")).toBe("dark");
    expect(localStorage.getItem("unrelated:key")).toBe("keep");
    // The diary key is reset to an empty diary, not left holding the old one.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")?.diary ?? []).toEqual([]);

    expect(reload).not.toHaveBeenCalled();
    await click("delete-finish");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("success with erase OFF: keeps the local diary and settings, drops the deleted account's sync traces, no reload", async () => {
    seedDevice();
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await click("delete-erase-device");
    await arm();
    await click("delete-submit");
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("done");
    expect(q("delete-done")?.textContent).toMatch(/diary saved here was kept/);
    expect(localStorage.getItem("mike:notes:v1")).toBe("[]");
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
    expect(localStorage.getItem(ROW_OWNERS_KEY)).toBe("{}"); // D2-R3: the row-owner registry stays, kept rows stay stamped to the deleted account
    for (const key of ownerSyncKeys(OWNER)) expect(localStorage.getItem(key)).toBeNull();
    await click("delete-finish");
    expect(reload).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("forgets a late-saved snapshot whichever way the finished screen is left (Done or Escape), no timer involved", async () => {
    seedDevice();
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await arm();
    await click("delete-submit");
    expect(authFake.deleteAccount).toHaveBeenCalledWith(expect.objectContaining({ eraseLocal: true }));
    localStorage.setItem(LAST_SYNCED_KEY, "{\"again\":true}");
    await click("delete-finish");
    expect(localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("network error: says nothing was confirmed deleted, keeps every local byte, and a retry completes", async () => {
    seedDevice();
    authFake.deleteAccount.mockResolvedValueOnce(NETWORK).mockResolvedValueOnce(OK);
    await mount();
    await arm();
    await click("delete-submit");
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("error");
    const alert = q("delete-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe(DELETE_ACCOUNT_MESSAGES.network);
    expect(localStorage.getItem("mike:notes:v1")).toBe("[]");
    expect(localStorage.getItem(LAST_SYNCED_KEY)).not.toBeNull();
    expect(document.activeElement?.tagName).toBe("H2");

    await click("delete-retry");
    expect(authFake.deleteAccount).toHaveBeenCalledTimes(2);
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("done");
  });

  it("server and partial failures show their own honest message and offer a retry; an expired sign-in offers only Close", async () => {
    authFake.deleteAccount
      .mockResolvedValueOnce({ ok: false, status: "partial", message: DELETE_ACCOUNT_MESSAGES.partial })
      .mockResolvedValueOnce({ ok: false, status: "server", message: DELETE_ACCOUNT_MESSAGES.server })
      .mockResolvedValueOnce({ ok: false, status: "unauthorized", message: DELETE_ACCOUNT_MESSAGES.unauthorized });
    await mount();
    await arm();
    await click("delete-submit");
    expect(q("delete-error")?.textContent).toBe(DELETE_ACCOUNT_MESSAGES.partial);
    await click("delete-retry");
    expect(q("delete-error")?.textContent).toBe(DELETE_ACCOUNT_MESSAGES.server);
    await click("delete-retry");
    expect(q("delete-error")?.textContent).toBe(DELETE_ACCOUNT_MESSAGES.unauthorized);
    expect(q("delete-retry")).toBeNull();
    await click("delete-cancel");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape closes an error state without deleting anything", async () => {
    authFake.deleteAccount.mockResolvedValue(NETWORK);
    await mount();
    await arm();
    await click("delete-submit");
    await act(async () => {
      q("delete-account-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("eraseDeviceData", () => {
  it("removes mike:/bloom: keys, keeps the appearance choice, the diary key and foreign keys", () => {
    localStorage.setItem("mike:a", "1");
    localStorage.setItem("bloom:b", "1");
    localStorage.setItem("mike:web-appearance", "light");
    localStorage.setItem(STORAGE_KEY, "{}");
    localStorage.setItem("other", "1");
    expect(eraseDeviceData(localStorage)).toBe(2);
    const left = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
    expect(left).toEqual(["bloom:v1", "mike:web-appearance", "other"].sort());
  });
});
