import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DesktopYouContext,
  DesktopYouPage,
  YOU_SECTIONS,
  APPEARANCE_KEY,
  formatStorageSize,
  readDiaryStorageBytes,
} from "../src/components/desktop/DesktopYou";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { STORAGE_KEY } from "../src/lib/storage";

const authFake = vi.hoisted(() => ({
  value: { status: "guest" as "guest" | "authenticated", user: null as { id: string; email: string } | null },
}));

// Sync view the You page reads. Guests are phase "disabled" (the app's real default with no sync provider).
const syncFake = vi.hoisted(() => ({
  view: {
    phase: "disabled",
    lastSyncedAt: null,
    moreToPull: false,
    pendingCount: 0,
    blockedCount: 0,
    error: null,
    roundTripConfirmed: false,
    migration: "none",
  } as Record<string, unknown>,
  syncNow: () => Promise.resolve(),
  retry: () => Promise.resolve(),
}));

vi.mock("../src/state/SyncContext", () => ({
  useSyncStatus: () => ({ ...syncFake.view, syncNow: syncFake.syncNow, retry: syncFake.retry }),
}));

vi.mock("../src/state/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      ...authFake.value,
      configured: false,
      busy: false,
      error: null,
      clearError: () => {},
      signUpWithEmail: async () => ({ ok: false }),
      signInWithEmail: async () => ({ ok: false }),
      signOut: async () => ({ ok: true }),
      resendVerificationEmail: async () => ({ ok: false }),
      verifyEmailOtp: async () => ({ ok: false }),
      oauthUrl: () => null,
      signInWithOAuth: async () => ({ ok: false, canceled: true }),
    }),
  };
});

let host: HTMLDivElement;
let root: Root;

const GUEST_SYNC = { ...syncFake.view };

/** Mirrors the active view into the DOM so tests can see what the reducer did. */
function ViewProbe() {
  const { state } = useAppState();
  return <output data-testid="view">{state.view}</output>;
}

async function renderInApp(ui: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<AppStateProvider>{ui}<ViewProbe /></AppStateProvider>);
  });
}

function button(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((el) => el.textContent?.trim().startsWith(label));
}

function viewName(): string | null {
  return host.querySelector('[data-testid="view"]')?.textContent ?? null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  authFake.value = { status: "guest", user: null };
  syncFake.view = { ...GUEST_SYNC };
  delete document.documentElement.dataset.theme;
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("DesktopYouPage section list", () => {
  it("lists every settings section and routes each one through navigate", async () => {
    await renderInApp(<DesktopYouPage />);
    const nav = host.querySelector<HTMLElement>('nav[aria-label="You sections"]');
    expect(nav).not.toBeNull();
    const names = [...nav!.querySelectorAll("button")].map((el) => el.textContent?.trim());
    expect(names).toEqual(YOU_SECTIONS.map((section) => section.label));

    await act(async () => button("Account")?.click());
    expect(viewName()).toBe("account");
    expect(button("Account")?.getAttribute("aria-current")).toBe("page");
    expect(button("Preferences")?.hasAttribute("aria-current")).toBe(false);

    await act(async () => button("Help")?.click());
    expect(viewName()).toBe("help");
  });

  it("keeps the existing subview rendered unchanged and shows the summary only on Preferences", async () => {
    await renderInApp(<DesktopYouPage><p>Existing subview</p></DesktopYouPage>);
    await act(async () => button("Account")?.click());
    expect(host.textContent).toContain("Existing subview");
    expect(host.textContent).not.toContain("Appearance");

    await act(async () => button("Preferences")?.click());
    expect(host.textContent).toContain("Existing subview");
    expect(host.textContent).toContain("Appearance");
  });
});

describe("DesktopYouPage summary cards", () => {
  it("says local-only for guests and offers sign in via the existing signin view", async () => {
    await renderInApp(<DesktopYouPage />);
    expect(host.textContent).toContain("Stored in this browser only");
    expect(host.textContent).toContain("Signed out");
    await act(async () => button("Sign in")?.click());
    expect(viewName()).toBe("signin");
  });

  it("tells signed-in accounts the first sync is pending, never that it is synced", async () => {
    authFake.value = { status: "authenticated", user: { id: "u1", email: "person@example.test" } };
    syncFake.view = { ...GUEST_SYNC, phase: "idle", roundTripConfirmed: false };
    await renderInApp(<DesktopYouPage />);
    expect(host.textContent).toContain("Signed in as person@example.test");
    expect(host.textContent).toContain("Signed in — first sync pending");
    expect(host.textContent).toContain("Cloud sync");
    expect(host.textContent).not.toContain("Synced to your account");
    expect(host.textContent).not.toContain("Stored in this browser only");
    expect(host.textContent).not.toContain("Not available yet");
  });

  it("says synced to the account only after a confirmed round trip", async () => {
    authFake.value = { status: "authenticated", user: { id: "u1", email: "person@example.test" } };
    syncFake.view = { ...GUEST_SYNC, phase: "idle", roundTripConfirmed: true, lastSyncedAt: Date.now() };
    await renderInApp(<DesktopYouPage />);
    expect(host.textContent).toContain("Synced to your account");
    expect(host.textContent).not.toContain("first sync pending");
  });

  it("routes export through the existing account screen, which holds the export panel", async () => {
    await renderInApp(<DesktopYouPage />);
    await act(async () => button("Export data")?.click());
    expect(viewName()).toBe("account");
  });

  it("applies and persists the appearance choice on the existing data-theme mechanism", async () => {
    await renderInApp(<DesktopYouPage />);
    const dark = host.querySelector<HTMLInputElement>('input[type="radio"][value="dark"]');
    await act(async () => { dark?.click(); });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe("dark");

    const system = host.querySelector<HTMLInputElement>('input[type="radio"][value="system"]');
    await act(async () => { system?.click(); });
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(APPEARANCE_KEY)).toBeNull();
  });

  it("has no axe violations in the guest summary (colour contrast is checked in e2e)", async () => {
    await renderInApp(<DesktopYouPage />);
    const axe = (await import("axe-core")).default;
    const result = await axe.run(host, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("DesktopYouContext status panel", () => {
  it("reports approximate storage size in bytes, not characters", async () => {
    localStorage.setItem(STORAGE_KEY, "é".repeat(10));
    expect(readDiaryStorageBytes()).toBe(20);
    await renderInApp(<DesktopYouContext />);
    expect(host.textContent).toContain(`≈ ${formatStorageSize(readDiaryStorageBytes())}`);
    expect(host.textContent).toContain("Approximate");
  });

  it("formats sizes for the readout", () => {
    expect(formatStorageSize(null)).toBe("—");
    expect(formatStorageSize(0)).toBe("0 B");
    expect(formatStorageSize(1023)).toBe("1023 B");
    expect(formatStorageSize(1536)).toBe("1.5 KB");
    expect(formatStorageSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("surfaces a storage error from app state as an alert", async () => {
    localStorage.setItem(STORAGE_KEY, "{not json");
    await renderInApp(<DesktopYouContext />);
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Save problem");
    expect(alert?.textContent).toContain("Saved data was unreadable");
  });

  it("states that sync is off and the account is guest-only", async () => {
    await renderInApp(<DesktopYouContext />);
    expect(host.textContent).toContain("Off · sign in to sync");
    expect(host.textContent).toContain("Stored in this browser only");
    expect(host.textContent).toContain("Signed out · guest, local only");
    expect(host.textContent).toContain("Reload this page");
    expect(host.textContent).not.toContain("Synced to your account");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("offers no sync controls to guests", async () => {
    await renderInApp(<DesktopYouPage />);
    expect(button("Sync now")).toBeUndefined();
    expect(button("Retry")).toBeUndefined();
  });
});
