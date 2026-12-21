import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { BottomNav } from "../src/components/AppShell";
import { NAV_ADD_LABEL } from "../src/components/navItems";
import { QUICK_LOG_ENABLED, setQuickLogEnabled } from "../src/lib/mikeFeatures";
import { blobOffset } from "../src/components/LogMenu";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { getSupplementSheetState, resetSupplementSheet } from "../src/lib/supplements/sheetStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  setQuickLogEnabled(QUICK_LOG_ENABLED);
  resetSupplementSheet();
  localStorage.clear();
});

function renderDock(opts: { premium?: boolean } = {}): { plus: HTMLElement; state: () => AppState } {
  let app: AppState | undefined;
  function Harness() {
    app = useAppState().state;
    return createElement(BottomNav);
  }
  host = document.createElement("div");
  host.className = "phone-bottom";
  document.body.appendChild(host);
  root = createRoot(host);
  const dock = createElement(AppStateProvider, null, createElement(Harness));
  if (opts.premium !== undefined) {
    if (opts.premium) {
      // A grandfathered founding member (local account, founding claim on the account).
      writeStoredSession({
        accessToken: "local-founder",
        refreshToken: "local-refresh",
        expiresAt: Date.now() + 3600_000,
        user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "founder@example.com", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
      });
      // Founding Premium now comes from the Supabase mike_pro row, not account metadata.
      localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
    }
    act(() => root!.render(createElement(AuthProvider, null, createElement(PremiumProvider, null, dock))));
  } else {
    act(() => root!.render(dock));
  }
  const plus = host.querySelector(`[aria-label='${NAV_ADD_LABEL}']`) as HTMLElement;
  return { plus, state: () => app! };
}

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function tap(el: Element) {
  act(() => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

const menu = () => document.querySelector("[data-testid='log-menu']");
const labels = () => [...document.querySelectorAll(".mlm-item .mlm-label")].map((el) => el.textContent);

describe("the log menu behind the +", () => {
  it("offers Mike's real logging actions in sentence case, Quick Log only behind its flag, Log Supplements always", async () => {
    setQuickLogEnabled(false);
    const { plus } = renderDock();
    expect(menu()).toBeNull();
    tap(plus);
    await settle();
    expect(menu()?.getAttribute("data-state")).toBe("open");
    expect(labels()).toEqual(["Search food", "Scan barcode", "Custom food", "Log Supplements"]);
    expect(document.querySelectorAll("[role='menuitem']")).toHaveLength(4);
    // The goo layer draws the + copy plus one blob per action.
    expect(document.querySelectorAll(".mlm-blob")).toHaveLength(5);
    expect(document.querySelector("#mlm-goo-filter feColorMatrix")).not.toBeNull();
  });

  it("adds Quick Log while its flag is on, for Premium (grandfathered) members too", async () => {
    setQuickLogEnabled(true);
    const { plus } = renderDock({ premium: true });
    tap(plus);
    await settle();
    expect(labels()).toEqual(["Search food", "Scan barcode", "Custom food", "Quick Log", "Log Supplements"]);
  });

  it("puts Log Supplements one bubble above Quick Log, in the same blob, label and stagger as the others", async () => {
    setQuickLogEnabled(true);
    const { plus } = renderDock({ premium: true });
    tap(plus);
    await settle();
    const quick = document.querySelector<HTMLElement>("[data-testid='log-menu-quick-log']")!;
    const supp = document.querySelector<HTMLElement>("[data-testid='log-menu-supplement']")!;
    expect(supp.className).toBe(quick.className);
    expect(supp.querySelector(".mlm-label")?.textContent).toBe("Log Supplements");
    expect(supp.querySelector(".mlm-icon svg")).not.toBeNull();
    // Index 0 rests nearest the +; Quick Log is index 3, Log Supplements index 4, one step above it.
    expect(quick.style.getPropertyValue("--mlm-lift")).toBe(`${-blobOffset(3)}px`);
    expect(supp.style.getPropertyValue("--mlm-lift")).toBe(`${-blobOffset(4)}px`);
    // It unrolls right after Quick Log on the way out, and melts back first on the way in.
    expect(parseInt(supp.style.getPropertyValue("--mlm-in"))).toBeGreaterThan(parseInt(quick.style.getPropertyValue("--mlm-in")));
    expect(parseInt(supp.style.getPropertyValue("--mlm-out"))).toBeLessThan(parseInt(quick.style.getPropertyValue("--mlm-out")));
    // Its goo blob is drawn on the same filtered layer.
    const blobs = document.querySelectorAll<SVGCircleElement>(".mlm-blob:not(.mlm-blob-fab)");
    expect(blobs).toHaveLength(5);
    expect(blobs[4].style.getPropertyValue("--mlm-lift")).toBe(`${-blobOffset(4)}px`);
  });

  it("Log Supplements opens the supplement sheet for a free account and retires the menu under it", async () => {
    setQuickLogEnabled(true);
    const { plus, state } = renderDock({ premium: false });
    tap(plus);
    await settle();
    expect(getSupplementSheetState().open).toBe(false);
    tap(document.querySelector("[data-testid='log-menu-supplement']")!);
    expect(getSupplementSheetState().open).toBe(true);
    expect(getSupplementSheetState().request?.source).toBe("menu");
    expect(plus.getAttribute("aria-expanded")).toBe("false");
    // Like Quick Log, the menu hands off instead of melting back over the sheet: it goes inert at once.
    expect(menu()?.hasAttribute("inert")).toBe(true);
    expect(menu()?.getAttribute("aria-hidden")).toBe("true");
    await settle(250);
    expect(menu()).toBeNull();
    // No paywall, no Quick Log, nothing else opened.
    expect(state().quickLog.open).toBe(false);
    expect(state().search.open).toBe(false);
    expect(document.querySelector(".pw-upgrade")).toBeNull();
  });

  it("shows Quick Log to a free account, but a tap while the paywall is off opens nothing and shows the calm founding note", async () => {
    setQuickLogEnabled(true);
    const { plus, state } = renderDock({ premium: false });
    tap(plus);
    await settle();
    expect(labels()).toEqual(["Search food", "Scan barcode", "Custom food", "Quick Log", "Log Supplements"]);
    tap(document.querySelector("[data-testid='log-menu-quick-log']")!);
    await settle();
    expect(state().quickLog.open).toBe(false);
    expect(state().toast?.message).toBe("Quick Log is included for founding members. You can still add food by search or barcode.");
    expect(document.querySelector(".pw-upgrade")).toBeNull();
  });

  it("lets a Premium (grandfathered) member open Quick Log from the + menu", async () => {
    setQuickLogEnabled(true);
    const { plus, state } = renderDock({ premium: true });
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-quick-log']")!);
    await settle();
    expect(state().quickLog.open).toBe(true);
  });

  it("Scan barcode opens search straight into the scanner", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-scan']")!);
    expect(state().search.open).toBe(true);
    expect(state().search.autoScan).toBe(true);
    expect(plus.getAttribute("aria-expanded")).toBe("false");
  });

  it("Custom food opens the custom food form", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-custom']")!);
    expect(state().customOpen).toBe(true);
    expect(state().search.open).toBe(false);
  });

  it("a tap on the scrim melts it back and leaves nothing open", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-scrim']")!);
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    expect(state().search.open).toBe(false);
    await settle(600);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus);
  });

  it("Escape closes it", async () => {
    const { plus } = renderDock();
    tap(plus);
    await settle();
    const layer = document.querySelector("[role='menu']")!;
    act(() => {
      layer.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(plus.getAttribute("aria-expanded")).toBe("false");
  });

  it("a second tap mid-melt pulls it back out instead of queueing", async () => {
    const { plus } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-close']")!);
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    tap(document.querySelector("[data-testid='log-menu-close']")!);
    expect(menu()?.getAttribute("data-state")).toBe("open");
    await settle(600);
    expect(menu()?.getAttribute("data-state")).toBe("open");
  });

  it("ignores taps on items while it melts back", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    const search = document.querySelector("[data-testid='log-menu-search']")!;
    tap(document.querySelector("[data-testid='log-menu-scrim']")!);
    tap(search);
    expect(state().search.open).toBe(false);
  });

  it("stacks the blobs above the + at a steady step", () => {
    expect(blobOffset(0)).toBeGreaterThan(64);
    expect(blobOffset(1) - blobOffset(0)).toBe(blobOffset(2) - blobOffset(1));
  });
});
