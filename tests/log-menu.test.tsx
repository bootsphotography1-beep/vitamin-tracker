import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { LoggingDock } from "./helpers/LoggingDock";
import { NAV_ADD_LABEL } from "../src/components/navItems";
import { QUICK_LOG_ENABLED, setQuickLogEnabled } from "../src/lib/mikeFeatures";
import { recentPortions } from "../src/components/LogMenu";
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

function renderDock(opts: { premium?: boolean } = {}): { plus: HTMLElement; state: () => AppState; scanRequested: () => boolean } {
  let app: AppState | undefined;
  let requestedScan = false;
  function Harness() {
    app = useAppState().state;
    requestedScan ||= !!app.search.autoScan;
    return createElement(LoggingDock);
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
  return { plus, state: () => app!, scanRequested: () => requestedScan };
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
const labels = () => [...document.querySelectorAll(".qa-row > span")].map((el) => el.textContent);

describe("the log menu behind the +", () => {
  it("offers Mike's real logging actions in sentence case, Quick Log only behind its flag, Log Supplements always", async () => {
    setQuickLogEnabled(false);
    const { plus } = renderDock();
    expect(menu()).toBeNull();
    tap(plus);
    await settle();
    expect(menu()?.getAttribute("data-state")).toBe("open");
    expect(labels()).toEqual(["Search foods", "Scan barcode", "Create food", "Create meal", "Quick calories", "Log Supplements"]);
    expect(menu()?.getAttribute("data-variant")).toBe("C1");
    expect(menu()?.getAttribute("role")).toBe("dialog");
  });

  it("adds Quick Log while its flag is on, for Premium (grandfathered) members too", async () => {
    setQuickLogEnabled(true);
    const { plus } = renderDock({ premium: true });
    tap(plus);
    await settle();
    expect(labels()).toEqual(["Search foods", "Scan barcode", "Create food", "Create meal", "Quick calories", "Quick Log", "Log Supplements"]);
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
    expect(labels()).toEqual(["Search foods", "Scan barcode", "Create food", "Create meal", "Quick calories", "Quick Log", "Log Supplements"]);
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
    const { plus, state, scanRequested } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-scan']")!);
    expect(state().search.open).toBe(true);
    expect(scanRequested()).toBe(true);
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

  it("a tap on the scrim closes the panel and leaves nothing open", async () => {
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
    const layer = menu()!;
    act(() => {
      layer.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    await settle(400);
    expect(plus.getAttribute("aria-expanded")).toBe("false");
  });

  it("a second tap during dismissal pulls it back out instead of queueing", async () => {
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

  it("ignores taps on items during dismissal", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    const search = document.querySelector("[data-testid='log-menu-search']")!;
    tap(document.querySelector("[data-testid='log-menu-scrim']")!);
    tap(search);
    expect(state().search.open).toBe(false);
  });

  it("shows only the last two distinct eligible portions, newest first", () => {
    const history = ["a", "b", "a", "c", "c", "removed"].map((foodId, addedAt) => ({
      id: String(addedAt), date: "2026-12-31", meal: "lunch", foodId, name: foodId, grams: addedAt + 10, addedAt,
    }));
    const recent = recentPortions(history.reverse(), id => id !== "removed");
    expect(recent.map(e => [e.foodId, e.grams])).toEqual([["c", 14], ["a", 12]]);
  });

  it("cycles the development switch across the three short sheets", async () => {
    const { plus } = renderDock();
    for (const variant of ["C1", "C2", "C3"]) {
      tap(plus);
      const button = menu()!.querySelector(".qa-preview")!;
      expect(button.textContent).toBe(variant);
      tap(button);
      await settle(420);
    }
    tap(plus);
    expect(menu()?.getAttribute("data-variant")).toBe("C1");
  });

  it.each(["C1", "C2", "C3"])("%s switches the dock meal and expands the same sheet", variant => {
    history.replaceState(null, "", "/?quickAdd=" + variant);
    try {
      const { plus, state } = renderDock();
      tap(plus);
      const panel = document.querySelector(".qa-panel")!;
      expect(menu()?.getAttribute("data-variant")).toBe(variant);
      expect(panel.querySelector(".qa-grab")).toBeTruthy();
      const select = panel.querySelector("select");
      if (variant === "C2") {
        expect(select).toBeNull();
        expect(labels().at(-1)).toBe("Search foods");
        const next = panel.querySelector(".qa-title + button")!;
        const destination = next.getAttribute("aria-label");
        tap(next);
        expect(menu()?.getAttribute("aria-label")).toBe(destination);
      } else {
        expect(labels()[0]).toBe("Search foods");
        act(() => { select!.value = "lunch"; select!.dispatchEvent(new Event("change", { bubbles: true })); });
      }
      const title = menu()?.getAttribute("aria-label");
      tap(panel.querySelector(".qa-search")!);
      expect(document.querySelector(".ins-meal-trigger")?.textContent).toContain(title);
      expect(state().search.open).toBe(true);
      expect(document.querySelector(".mike-add-sheet")).toBe(panel);
    } finally {
      history.replaceState(null, "", "/");
    }
  });
});
