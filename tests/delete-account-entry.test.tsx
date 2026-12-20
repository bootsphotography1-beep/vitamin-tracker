import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountScreen } from "../src/components/AccountScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { DesktopYouPage } from "../src/components/desktop/DesktopYou";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";

/* M2-D2 · where "Delete account" lives: Account screen (phone) and the You page Account card (web),
 * signed-in users only. */

const deleteSpy = vi.hoisted(() => vi.fn(async () => ({ ok: false, status: "network", message: "x" })));

const authFake = vi.hoisted(() => ({
  value: { status: "guest" as "guest" | "authenticated", user: null as { id: string; email: string } | null },
}));

vi.mock("../src/state/SyncContext", () => ({
  useSyncStatus: () => ({
    phase: "disabled",
    lastSyncedAt: null,
    moreToPull: false,
    pendingCount: 0,
    blockedCount: 0,
    error: null,
    roundTripConfirmed: false,
    migration: "none",
    syncNow: () => Promise.resolve(),
    retry: () => Promise.resolve(),
  }),
}));

vi.mock("../src/state/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      ...authFake.value,
      configured: true,
      busy: false,
      error: null,
      clearError: () => {},
      signOut: async () => ({ ok: true }),
      deleteAccount: (...args: unknown[]) => deleteSpy(...args),
    }),
  };
});

let host: HTMLDivElement;
let root: Root;

function ViewProbe() {
  const { state } = useAppState();
  return <output data-testid="view">{state.view}</output>;
}

async function render(ui: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<AppStateProvider>{ui}<ViewProbe /></AppStateProvider>);
  });
}

const SIGNED_IN = { status: "authenticated" as const, user: { id: "11111111-1111-4111-8111-111111111111", email: "person@example.com" } };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  deleteSpy.mockClear();
  authFake.value = { status: "guest", user: null };
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Delete account entry points", () => {
  it("Account screen: Delete account deletes at once with a 5 second Undo, and Undo keeps the account", async () => {
    vi.useFakeTimers();
    authFake.value = SIGNED_IN;
    await render(<UndoToastProvider><AccountScreen reload={() => {}} /></UndoToastProvider>);
    const entry = host.querySelector<HTMLButtonElement>('[data-testid="account-delete"]');
    expect(entry?.querySelector(".mo-row-title")?.textContent).toBe("Delete account");
    await act(async () => entry!.click());
    // No confirmation sheet: the page dims and the Undo toast counts down.
    expect(document.querySelector('[data-testid="delete-account-sheet"]')).toBeNull();
    expect(host.querySelector('[data-testid="account-screen"]')?.getAttribute("data-dimmed")).toBe("true");
    expect(document.body.textContent).toContain("Account deleted");
    const undoButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "Undo");
    expect(undoButton).toBeDefined();
    await act(async () => undoButton!.click());
    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="account-screen"]')?.getAttribute("data-dimmed")).toBeNull();
    vi.useRealTimers();
  });

  it("Account screen: without Undo available, Delete account is not offered", async () => {
    authFake.value = SIGNED_IN;
    await render(<AccountScreen />);
    expect(host.querySelector('[data-testid="account-delete"]')).toBeNull();
    // Export and backup stays one tap away.
    expect(host.querySelector('[data-testid="account-open-export"]')).not.toBeNull();
  });

  it("Account screen: no delete button for a guest", async () => {
    await render(<AccountScreen />);
    expect(host.querySelector('[data-testid="account-delete"]')).toBeNull();
    expect(host.textContent).not.toMatch(/Delete account/);
  });

  it("You page: the Account card shows it for a signed-in user, opens the same sheet, and its export link goes to the Account view", async () => {
    authFake.value = SIGNED_IN;
    await render(<DesktopYouPage />);
    const entry = host.querySelector<HTMLButtonElement>('[data-testid="you-delete-account"]');
    expect(entry?.textContent).toBe("Delete account");
    await act(async () => entry!.click());
    expect(host.querySelector('[data-testid="delete-account-sheet"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="delete-export-first"]')!.click());
    expect(host.querySelector('[data-testid="delete-account-sheet"]')).toBeNull();
    expect(host.querySelector('[data-testid="view"]')?.textContent).toBe("account");
  });

  it("You page: no delete button for a guest", async () => {
    await render(<DesktopYouPage />);
    expect(host.querySelector('[data-testid="you-delete-account"]')).toBeNull();
  });
});
