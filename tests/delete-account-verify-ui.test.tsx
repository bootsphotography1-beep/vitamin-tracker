import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD } from "../src/components/DeleteAccountSheet";
import { AppStateProvider } from "../src/state/AppStateContext";
import { LAST_SYNCED_KEY, ROW_OWNERS_KEY, ownerSyncKeys, signOutOwnerSyncState } from "../src/lib/sync/adapter";
import { STORAGE_KEY } from "../src/lib/storage";
import { DELETE_ACCOUNT_MESSAGES, type DeleteAccountOutcome } from "../src/lib/supabaseAuth";

/* D2-TEST · independent checks of the sheet, run in happy-dom with the auth context replaced by a fake.
 * Complements tests/delete-account-sheet.test.tsx (the author's suite). FINDING comments mark defects. */

const OWNER = "11111111-1111-4111-8111-111111111111";

const authFake = vi.hoisted(() => ({
  deleteAccount: vi.fn(),
  configured: true,
}));

vi.mock("../src/state/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      status: "authenticated",
      user: { id: "11111111-1111-4111-8111-111111111111", email: "person@example.com" },
      configured: authFake.configured,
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
const reload = vi.fn();

async function mount() {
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
        <DeleteAccountSheet onClose={onClose} onExport={() => {}} reload={reload} />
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

/** A device with a diary, the account's sync state and an unrelated key. */
function seedDevice() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [{ id: "e1" }], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }));
  localStorage.setItem("mike:notes:v1", "[]");
  localStorage.setItem(ROW_OWNERS_KEY, "{}");
  for (const key of ownerSyncKeys(OWNER)) localStorage.setItem(key, "{}");
  localStorage.setItem("unrelated:key", "keep");
}

/** What the sync layer writes on sign-out: a last-synced snapshot that holds the account's own diary rows. */
function snapshotWrite() {
  signOutOwnerSyncState(OWNER, [localStorage], Date.now());
  // Make the snapshot carry real rows, as a sync that had pulled them would.
  const raw = localStorage.getItem(LAST_SYNCED_KEY);
  if (raw === null) localStorage.setItem(LAST_SYNCED_KEY, JSON.stringify({ version: 1, ownerId: OWNER, savedAt: Date.now(), shadow: { entries: { e1: { id: "e1" } } }, pending: { entries: [], customs: [] } }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  authFake.deleteAccount.mockReset();
  authFake.configured = true;
  onClose.mockReset();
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

/* ------------------------------------------------------------------ keyboard and busy state */

describe("DeleteAccountSheet · keyboard while deleting", () => {
  it("Escape and the native cancel event are ignored while the deletion is running", async () => {
    let resolveDelete: (value: DeleteAccountOutcome) => void = () => {};
    authFake.deleteAccount.mockReturnValue(new Promise<DeleteAccountOutcome>((resolve) => (resolveDelete = resolve)));
    await mount();
    await arm();
    await click("delete-submit");
    expect(q("delete-progress")).not.toBeNull();

    const dialog = q<HTMLDialogElement>("delete-account-sheet")!;
    const cancel = new Event("cancel", { cancelable: true });
    await act(async () => {
      dialog.dispatchEvent(cancel);
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.getAttribute("aria-busy")).toBe("true");

    await act(async () => resolveDelete(NETWORK));
  });

  it("a second press of the delete button while the first request is in flight sends one request", async () => {
    let resolveDelete: (value: DeleteAccountOutcome) => void = () => {};
    authFake.deleteAccount.mockReturnValue(new Promise<DeleteAccountOutcome>((resolve) => (resolveDelete = resolve)));
    await mount();
    await arm();
    await click("delete-submit");
    await click("delete-submit");
    expect(authFake.deleteAccount).toHaveBeenCalledTimes(1);
    await act(async () => resolveDelete(NETWORK));
  });

  it("Enter in the typed field submits only when the word matches", async () => {
    authFake.deleteAccount.mockResolvedValue(NETWORK);
    await mount();
    await click("delete-continue");
    await type("DELET");
    const input = q<HTMLInputElement>("delete-confirm-input")!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(authFake.deleteAccount).not.toHaveBeenCalled();
    await type("delete ");
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(authFake.deleteAccount).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------------------------------------------ the 60 ms re-clear */

describe("DeleteAccountSheet · the last-synced snapshot after a successful erase", () => {
  // D2-R2: the 60 ms timer is gone. The deterministic fix is asking the auth layer to erase sync state with the
  // deletion (`eraseLocal`), so the sign-out never writes the snapshot (covered end to end by
  // tests/delete-account-signout-erase.test.tsx); the sheet also forgets it again whenever it is closed.
  it("control: the sheet asks the auth layer to erase this account's sync state with the deletion, with no timer", async () => {
    vi.useFakeTimers();
    seedDevice();
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await arm();
    await click("delete-submit");
    expect(authFake.deleteAccount).toHaveBeenCalledWith(expect.objectContaining({ eraseLocal: true }));
    expect(vi.getTimerCount()).toBe(0);
  });

  // FINDING (medium, timing race): the erase relies on a 60 ms timer to undo the sync layer's sign-out write.
  // The sync layer writes in a React effect that runs after the signed-out render commits. If that commit (or its
  // effect) lands after the timer, the account's diary rows survive in localStorage even though "erase this device"
  // was ON. Nothing in the sheet clears it again unless the person clicks Done (which also reloads). Closing with
  // Escape leaves it behind. Expected: the snapshot is gone once the sheet has erased the device.
  // Actual: the late write survives.
  it("FINDING (medium) · a snapshot written after the 60 ms re-clear does not survive the erase", async () => {
    vi.useFakeTimers();
    seedDevice();
    authFake.deleteAccount.mockResolvedValue(OK);
    await mount();
    await arm();
    await click("delete-submit");
    await act(async () => {
      vi.advanceTimersByTime(60); // the sheet's own re-clear fires
    });
    await act(async () => {
      snapshotWrite(); // the sign-out effect commits late
    });
    // Escape closes the sheet on the done step without Done: no second forget and no reload.
    await act(async () => {
      q<HTMLDialogElement>("delete-account-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
    expect(localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
  });
});

/* ------------------------------------------------------------------ copy */

describe("DeleteAccountSheet · copy", () => {
  // FINDING (low, copy truthfulness): the lead copy always says the data is "synced to our servers". An on-device
  // account (no hosted Supabase configured) has nothing on any server, so the sheet overstates what happens.
  // Expected: the copy for an on-device account says the account and its data are removed from this device.
  // Actual: the same server copy is shown whether or not sync is configured.
  it("FINDING (low) · an on-device account is not told its data lives on our servers", async () => {
    authFake.configured = false;
    await mount();
    const lead = q("delete-account-sheet")!.textContent ?? "";
    expect(lead).not.toMatch(/synced to our servers/);
  });

  it("the first step says the deletion cannot be undone and names what is removed", async () => {
    await mount();
    const text = q("delete-account-sheet")!.textContent ?? "";
    expect(text).toMatch(/permanently deletes your account/);
    expect(text).toMatch(/can’t be undone/);
    expect(text).toMatch(/logged foods, custom foods, preferences and saved settings/);
  });

  it("the device-erase hint changes with the choice so the person knows what happens to the diary", async () => {
    await mount();
    expect(q("delete-account-sheet")!.textContent).toMatch(/diary, custom foods and settings saved here are erased too/);
    await click("delete-erase-device");
    expect(q("delete-account-sheet")!.textContent).toMatch(/Your diary saved here is kept/);
  });
});

/* ------------------------------------------------------------------ axe, every state */

async function runAxe(element: Element) {
  // Colour contrast needs real layout and computed colours, which happy-dom does not provide; it is checked in the browser
  // by the author's Playwright run and is not repeated here.
  const results = await axe.run(element, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  return results.violations.map((v) => `${v.id}: ${v.help}`);
}

describe("DeleteAccountSheet · axe in every state", () => {
  it("confirm, final, error, working and done have no WCAG A/AA violations", async () => {
    const failures: Record<string, string[]> = {};
    let finish: (value: DeleteAccountOutcome) => void = () => {};
    authFake.deleteAccount
      .mockResolvedValueOnce(NETWORK)
      .mockReturnValueOnce(new Promise<DeleteAccountOutcome>((resolve) => (finish = resolve)));
    await mount();
    failures.confirm = await runAxe(q("delete-account-sheet")!);
    await click("delete-continue");
    failures.final = await runAxe(q("delete-account-sheet")!);
    await type(DELETE_CONFIRM_WORD);
    await click("delete-submit");
    failures.error = await runAxe(q("delete-account-sheet")!);
    await click("delete-retry");
    failures.working = await runAxe(q("delete-account-sheet")!);
    await act(async () => finish(OK));
    expect(q("delete-account-sheet")!.getAttribute("data-step")).toBe("done");
    failures.done = await runAxe(q("delete-account-sheet")!);
    expect(failures).toEqual({ confirm: [], final: [], error: [], working: [], done: [] });
  });
});

/* ------------------------------------------------------------------ reduced motion */

describe("DeleteAccountSheet · reduced motion", () => {
  it("the progress bar's sliding animation is switched off under prefers-reduced-motion", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/delete-account.css"), "utf8");
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(block).toMatch(/\.mike-delete-bar\s*\{[^}]*animation:\s*none/);
  });
});
