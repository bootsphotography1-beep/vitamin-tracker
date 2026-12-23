import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { setDayCutoffHour } from "../src/lib/dates";
import { STORAGE_KEY } from "../src/lib/storage";
import { AuthProvider } from "../src/state/AuthContext";

/* A tap on the Home Screen widget opens mike://today. SceneDelegate turns it into the event below; whatever
 * the app was showing, it has to end up on Today, on today's date, with nothing over it. */

const WIDGET_TAP = () => new CustomEvent("mike:deep-link", { detail: { route: "today" } });
/** A Wednesday, so yesterday is in the same week strip. */
const NOON = new Date(2026, 11, 23, 12, 0);

let mounted: { root: Root; host: HTMLElement } | undefined;

function mountApp() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(createElement(AuthProvider, null, createElement(App))); });
  mounted = { root, host };
}

/** Screens off the Today tab load on demand, so let their imports land as well as their timers. */
const flush = async (ms = 800) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const find = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T & HTMLElement>(selector);
async function tap(selector: string) {
  const node = find(selector);
  expect(node, selector).not.toBeNull();
  act(() => { node!.click(); });
  await flush();
}
async function tapWidget() {
  act(() => { window.dispatchEvent(WIDGET_TAP()); });
  await flush();
}
const route = () => find(".phone-shell")!.getAttribute("data-route");
function expectToday(day = "23") {
  expect(route()).toBe("diary");
  expect(find('[data-testid="today-screen"]')).not.toBeNull();
  expect(find(".mike-today-title")!.textContent).toBe("Today");
  expect(find(".mike-today-date")!.textContent).toContain(day);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: 1,
    diary: [],
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  }));
  window.history.replaceState({}, "", "/");
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  delete (window as { webkit?: unknown }).webkit;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a widget tap lands on Today", () => {
  it("on a cold start: the listener is up when the app tells iOS it has painted", async () => {
    // With the day turning over at 3, 1 am on the 23rd still belongs to the 22nd, which is what the widget shows.
    vi.setSystemTime(new Date(2026, 11, 23, 1, 0));
    setDayCutoffHour(3);
    const painted = vi.fn((message: unknown) => {
      // SceneDelegate sends the queued link as soon as this message arrives.
      if (message === null) window.dispatchEvent(WIDGET_TAP());
    });
    (window as { webkit?: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: painted } } };
    mountApp();
    await flush(2000);
    expect(painted).toHaveBeenCalledWith(null);
    expectToday("22");
  });

  it("from Today on a past date", async () => {
    mountApp();
    await flush();
    await tap('[data-date="2026-12-22"]');
    expect(find(".mike-today-title")!.textContent).not.toBe("Today");
    await tapWidget();
    expectToday();
  });

  it("from Trends, keeping a past date from following along", async () => {
    mountApp();
    await flush();
    await tap('[data-date="2026-12-21"]');
    await tap('[data-testid="nav-tab-nutrients"]');
    expect(route()).toBe("nutrients");
    await tapWidget();
    expectToday();
  });

  it("from a page pushed on Trends", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="score-stage"]');
    expect(route()).toBe("nutrients");
    expect(document.body.classList.contains("mike-pushed-page")).toBe(true);
    await tapWidget();
    expectToday();
    expect(document.body.classList.contains("mike-pushed-page")).toBe(false);
  });

  it("from a page pushed on Train, and Train starts at its hub again", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="nav-tab-recommendations"]');
    await tap(".tr-links button");
    expect(find(".tr-home")).toBeNull();
    await tapWidget();
    expectToday();
    await tap('[data-testid="nav-tab-recommendations"]');
    expect(find(".tr-home")).not.toBeNull();
  });

  it("from a full-screen Train page", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="nav-tab-recommendations"]');
    await tap(".tr-avatar");
    expect(find<HTMLElement>(".phone-shell")!.inert).toBe(true);
    await tapWidget();
    expectToday();
    expect(find<HTMLElement>(".phone-shell")!.inert).toBe(false);
  });

  it("with the Add food sheet open", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="ms-add-button"]');
    await tap('[data-testid="log-menu-search"]');
    expect(route()).toBe("search");
    await tapWidget();
    expectToday();
    expect(find(".phone-shell")!.getAttribute("data-sheet-open")).toBeNull();
  });

  it("with the custom food screen open", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="ms-add-button"]');
    await tap('[data-testid="log-menu-search"]');
    await tap('[data-testid="search-create-food"]');
    expect(route()).toBe("custom");
    await tapWidget();
    expectToday();
    expect(find(".phone-shell")!.getAttribute("data-sheet-open")).toBeNull();
  });

  it("with the log menu open", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="ms-add-button"]');
    expect(find('[data-testid="log-menu-search"]')).not.toBeNull();
    await tapWidget();
    expectToday();
    expect(find('[data-testid="log-menu-search"]')).toBeNull();
  });

  it("with a meal's options open on Today", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="meal-more-breakfast"]');
    expect(find('[role="menu"], .mike-add-sheet')).not.toBeNull();
    await tapWidget();
    expectToday();
    expect(find('[role="menu"], .mike-add-sheet')).toBeNull();
  });

  it("with a sheet open on Today", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="today-edit-layout"]');
    await tap('[data-testid="today-edit-add"]');
    expect(find('[data-testid="add-widget-sheet"]')).not.toBeNull();
    await tapWidget();
    expectToday();
    expect(find('[data-testid="add-widget-sheet"]')).toBeNull();
  });
});

describe("the link from the widget to that event", () => {
  const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

  it("is mike://today on the widget, and SceneDelegate sends it as the today route", () => {
    expect(read("native/ios/App/MikeWidgets/MikeTodayWidget.swift")).toContain('.widgetURL(URL(string: "mike://today"))');
    const scene = read("native/ios/App/App/SceneDelegate.swift");
    expect(scene).toMatch(/case "today":\s+if query\.isEmpty \{\s+queueOrDispatch\(\.today\)/);
    expect(scene).toContain("new CustomEvent('mike:deep-link', { detail: { route: 'today' } })");
    // A cold start queues the link until the app's own first paint.
    expect(scene).toMatch(/for context in connectionOptions\.urlContexts \{\s+handleURL\(context\.url\)/);
    expect(scene).toContain("if !splashOnly { self?.controller?.onAppReady?() }");
  });
});
