import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";

/* The Connect Apple Health card at the end of Trends (owner request 2026-12-12):
 * shown only while Health is not connected, below Glucose, and it runs the same
 * permission request Today's tile used. */

const requestAccess = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("../src/lib/appleHealth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/appleHealth")>();
  return { ...actual, requestAppleHealthAccess: requestAccess };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  host.className = "phone-shell";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

const mountTrends = () => mount(createElement(
  AuthProvider,
  null,
  createElement(AppStateProvider, null, createElement(ReminderProvider, null, createElement(NutrientsScreen))),
));

beforeEach(() => {
  window.localStorage.clear();
  requestAccess.mockClear();
});

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

const connectCard = (host: Element) => host.querySelector<HTMLButtonElement>('[data-testid="charts-connect-health"]');

describe("Trends: Connect Apple Health card", () => {
  it("renders at the end, below Glucose, when not connected", () => {
    const host = mountTrends();
    const card = connectCard(host)!;
    expect(card).not.toBeNull();
    expect((card.textContent ?? "").trim()).toBe("Connect Apple Health");
    const glucose = host.querySelector('[data-testid="charts-card-glucose"]')!;
    expect(glucose.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.nextElementSibling).toBeNull();
  });

  it("is hidden when Apple Health is connected", () => {
    window.localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    const host = mountTrends();
    expect(connectCard(host)).toBeNull();
  });

  it("tap requests Health access once, then the card goes away", async () => {
    const host = mountTrends();
    await act(async () => {
      connectCard(host)!.click();
      await Promise.resolve();
    });
    expect(requestAccess).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(connectCard(host)).toBeNull();
  });
});
