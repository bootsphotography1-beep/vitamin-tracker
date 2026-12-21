/* MTG-98: swipe and food-logging motion on Mike's S-curve.
 *
 * 1. Search → Food details pushes and back pops without the old overshoot keyframe,
 *    on the S-curve; with View Transitions the two screens move together, and an
 *    edge-swipe pop continues from where the finger let go.
 * 2. "Log to lunch" dissolves the sheet instead of cutting it in one frame.
 * 3. "Your usual" keeps the row compact (no extra lines), and re-ordered rows glide.
 * Plus the main page-to-page blend and the stylesheet's curves. */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { AddFoodSheet } from "../src/components/AddFoodSheet";
import { SearchScreen } from "../src/components/SearchScreen";
import { RouteBlend } from "../src/components/motion/RouteBlend";
import { MOTION_S_CURVE, MOTION_S_CURVE_RELEASE } from "../src/components/motion/motionTokens";
import { planRowMoves } from "../src/components/motion/listReorder";
import { runSheetRoute, sheetRouteTransitionActive } from "../src/components/motion/sheetRouteTransition";
import { registerCatalog } from "../src/data/catalogAccess";
import { CATALOG_FOODS } from "../src/data/catalog";
import { clearOnlineSearchCache } from "../src/lib/onlineFoodSearch";
import { USUAL_PICKS_STORAGE_KEY } from "../src/lib/usualFoods";

const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

interface Captured {
  target: HTMLElement;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

const captured: Captured[] = [];
const originalAnimate = HTMLElement.prototype.animate;

function fakeAnimation(): Animation {
  const target = new EventTarget() as EventTarget & { cancel: () => void; playState: string };
  target.cancel = () => target.dispatchEvent(new Event("cancel"));
  target.playState = "running";
  return target as unknown as Animation;
}

function stubAnimate() {
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
    captured.push({ target: this, keyframes: (keyframes ?? []) as Keyframe[], options: (typeof options === "object" ? options : {}) as KeyframeAnimationOptions });
    return fakeAnimation();
  } as typeof HTMLElement.prototype.animate;
}

function restoreAnimate() {
  if (originalAnimate) HTMLElement.prototype.animate = originalAnimate;
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  captured.length = 0;
  restoreAnimate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "startViewTransition");
  document.documentElement.removeAttribute("data-sheet-vt");
  document.documentElement.removeAttribute("style");
});

function mount(node: ReactNode): { host: HTMLElement; root: Root } {
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, root };
}

function mountSheet() {
  let app: AppState | undefined;
  let send: ReturnType<typeof useAppState>["dispatch"] | undefined;
  function Harness() {
    const ctx = useAppState();
    app = ctx.state;
    send = ctx.dispatch;
    const open = ctx.state.search.open || ctx.state.customOpen || (ctx.state.portion != null && !ctx.state.portion.entryId);
    return createElement(AddFoodSheet, { open });
  }
  const { host } = mount(createElement(AppStateProvider, null, createElement(Harness)));
  act(() => {
    send!({ type: "openSearch", meal: "lunch" });
    send!({ type: "setSearchQuery", query: "banana" });
  });
  const body = () => host.querySelector(".mike-add-sheet-body") as HTMLElement;
  const sheet = () => host.querySelector("[data-testid='mike-add-sheet']") as HTMLElement | null;
  return { host, body, sheet, send: (action: Parameters<NonNullable<typeof send>>[0]) => act(() => send!(action)), getApp: () => app! };
}

describe("MTG-98 · Food details push and pop", () => {
  beforeEach(() => stubAnimate());

  it("pushes Food details in on one S-curve with no overshoot keyframe", () => {
    const { body, send } = mountSheet();
    captured.length = 0;
    send({ type: "openPortion", target: { foodId: "banana", meal: "lunch" } });
    const push = captured.filter((c) => c.target === body()).pop();
    expect(push).toBeDefined();
    expect(push!.keyframes).toHaveLength(2);
    expect(push!.keyframes.some((frame) => frame.offset != null)).toBe(false);
    expect(String(push!.keyframes[0].transform)).toMatch(/^translate3d\(\d+px, 0, 0\)$/);
    expect(push!.keyframes[1].transform).toBe("translate3d(0, 0, 0)");
    expect(push!.options.easing).toBe(MOTION_S_CURVE);
  });

  it("pops back to the results on the S-curve from a small parallax, never bouncing past rest", () => {
    const { body, send, getApp } = mountSheet();
    send({ type: "openPortion", target: { foodId: "banana", meal: "lunch" } });
    captured.length = 0;
    send({ type: "backToSearch" });
    expect(getApp().search.open).toBe(true);
    const pop = captured.filter((c) => c.target === body()).pop();
    expect(pop).toBeDefined();
    expect(pop!.keyframes).toHaveLength(2);
    expect(String(pop!.keyframes[0].transform)).toMatch(/^translate3d\(-\d+px, 0, 0\)$/);
    expect(pop!.options.easing).toBe(MOTION_S_CURVE);
  });

  it("keeps the results' scroll position when Food details pops back", () => {
    const { host, send } = mountSheet();
    const scroller = host.querySelector(".mike-add-sheet-scroll") as HTMLElement;
    act(() => {
      scroller.scrollTop = 240;
      scroller.dispatchEvent(new Event("scroll"));
    });
    send({ type: "openPortion", target: { foodId: "banana", meal: "lunch" } });
    expect(scroller.scrollTop).toBe(0);
    send({ type: "backToSearch" });
    expect(scroller.scrollTop).toBe(240);
  });
});

describe("MTG-98 · Log to lunch", () => {
  beforeEach(() => stubAnimate());

  it("dissolves the sheet over Today's log card instead of removing it in the same frame", () => {
    vi.useFakeTimers();
    const { sheet, send } = mountSheet();
    send({ type: "openPortion", target: { foodId: "banana", meal: "lunch" } });
    send({
      type: "saveEntry",
      entry: { id: "entry-mtg98", date: "2026-12-21", foodId: "banana", grams: 118, name: "Banana", meal: "lunch", addedAt: Date.now() },
    });
    const leaving = sheet();
    expect(leaving).not.toBeNull();
    expect(leaving!.classList.contains("is-exiting")).toBe(true);
    expect(leaving!.getAttribute("data-exit")).toBe("log");
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(sheet()).toBeNull();
  });
});

describe("MTG-98 · View Transition push and pop", () => {
  function fakeSheet(width = 390) {
    const sheet = document.createElement("div");
    sheet.className = "mike-add-sheet";
    sheet.setAttribute("data-sheet-route", "portion");
    const pane = document.createElement("div");
    pane.className = "mike-add-sheet-scroll";
    Object.defineProperty(pane, "clientWidth", { value: width });
    sheet.append(pane);
    document.body.append(sheet);
    return () => sheet.remove();
  }

  function stubViewTransitions() {
    let finish: () => void = () => {};
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const start = vi.fn((update: () => void) => {
      update();
      return { finished, ready: Promise.resolve(), updateCallbackDone: Promise.resolve() };
    });
    Object.defineProperty(document, "startViewTransition", { value: start, configurable: true });
    vi.stubGlobal("CSS", { supports: () => true });
    return { start, finish };
  }

  it("runs the update at once where the engine has no View Transitions", () => {
    const update = vi.fn();
    expect(runSheetRoute("push", update)).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute("data-sheet-vt")).toBe(false);
  });

  it("moves both screens together, and an edge-swipe pop continues from the finger", async () => {
    const removeSheet = fakeSheet(390);
    const { start, finish } = stubViewTransitions();
    const update = vi.fn();
    const prepare = vi.fn();
    const ran = runSheetRoute("pop", update, { release: { dx: 130, width: 390, vx: 0.6 }, prepare });
    expect(ran).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(prepare.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
    const root = document.documentElement;
    expect(root.getAttribute("data-sheet-vt")).toBe("pop");
    // The old picture already holds the finger's 130 px; it travels only the rest.
    expect(root.style.getPropertyValue("--sheet-vt-old-to")).toBe("260px");
    expect(root.style.getPropertyValue("--sheet-vt-new-from")).toBe("-73px");
    expect(root.style.getPropertyValue("--sheet-vt-ease")).toBe(MOTION_S_CURVE_RELEASE);
    expect(sheetRouteTransitionActive()).toBe(true);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(sheetRouteTransitionActive()).toBe(false);
    expect(root.hasAttribute("data-sheet-vt")).toBe(false);
    expect(root.style.getPropertyValue("--sheet-vt-old-to")).toBe("");
    removeSheet();
  });

  it("pushes on the full S-curve from the right edge", () => {
    const removeSheet = fakeSheet(400);
    stubViewTransitions();
    runSheetRoute("push", vi.fn());
    const root = document.documentElement;
    expect(root.getAttribute("data-sheet-vt")).toBe("push");
    expect(root.style.getPropertyValue("--sheet-vt-new-from")).toBe("400px");
    expect(root.style.getPropertyValue("--sheet-vt-old-to")).toBe("-112px");
    expect(root.style.getPropertyValue("--sheet-vt-ease")).toBe(MOTION_S_CURVE);
    removeSheet();
  });
});

describe("MTG-98 · compact Your usual row", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    clearOnlineSearchCache();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ foods: [], hits: [], products: [] }) })));
  });
  afterEach(() => {
    registerCatalog([], {});
    clearOnlineSearchCache();
  });

  it("puts the badge on the second line and gives the reason to VoiceOver only", async () => {
    const beef = "usda-174755";
    const now = Date.now();
    window.localStorage.setItem(USUAL_PICKS_STORAGE_KEY, JSON.stringify([
      { query: "93 lean beef", foodId: beef, at: now - 2 * 86_400_000 },
      { query: "93 lean beef", foodId: beef, at: now - 86_400_000 },
    ]));
    const foods = CATALOG_FOODS.filter((food) => /\b93% lean/.test(food.name));
    registerCatalog(foods, Object.fromEntries(foods.map((food) => [food.id, food])));
    const { host } = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen))));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const input = host.querySelector<HTMLInputElement>("#food-search")!;
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "93 lean beef");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });

    const row = host.querySelector<HTMLElement>(`[data-result-row="${beef}"]`)!;
    expect(row).not.toBeNull();
    const badge = row.querySelector(".search-usual-badge")!;
    expect(badge.textContent).toBe("Your usual");
    // Inside the existing second line, first, so it never wraps onto a line of its own.
    expect(badge.parentElement?.classList.contains("ins-result-sub")).toBe(true);
    expect(badge.parentElement?.firstElementChild).toBe(badge);
    const why = row.querySelector(".search-usual-why")!;
    expect(why.textContent).toBe('Picked 2 times for "93 lean beef"');
    expect(why.classList.contains("sr-only")).toBe(true);
    expect(badge.getAttribute("title")).toBe('Picked 2 times for "93 lean beef"');
  });

  it("glides re-ordered rows from where they were, and leaves a whole new list alone", () => {
    const before = new Map([["ingles", 0], ["fairway", 89], ["publix", 178]]);
    const after = new Map([["fairway", 0], ["ingles", 89], ["publix", 178]]);
    expect(planRowMoves(before, after)).toEqual([["fairway", 89], ["ingles", -89]]);
    expect(planRowMoves(new Map(), after)).toEqual([]);
    // A new query that shifts sixteen rows at once: they simply appear in place.
    const many = new Map(Array.from({ length: 16 }, (_, i) => [`row-${i}`, i * 89] as [string, number]));
    const shuffled = new Map(Array.from({ length: 16 }, (_, i) => [`row-${i}`, ((i + 1) % 16) * 89] as [string, number]));
    expect(planRowMoves(many, shuffled)).toEqual([]);
  });
});

describe("MTG-98 · page-to-page swipes", () => {
  it("blends main pages on the S-curve and starts the move on the first painted frame", () => {
    stubAnimate();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const paneRef = createRef<HTMLDivElement>();
    env.IS_REACT_ACT_ENVIRONMENT = true;
    const show = (name: string, release?: Parameters<RouteBlend["play"]>[1]) => act(() => root.render(
      createElement(RouteBlend, { className: "page-motion-clip", routeKey: name, direction: release ? undefined : 1, enabled: true, paneRef },
        createElement("div", { ref: paneRef, className: "page-content" }, createElement("h1", null, name))),
    ));
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };
    show("Today");
    captured.length = 0;
    show("Trends");
    expect(captured.length).toBe(2);
    for (const call of captured) expect(call.options.easing).toBe(MOTION_S_CURVE);
  });
});

describe("MTG-98 · stylesheets", () => {
  const sheetCss = read("src/styles/v7/sheet-motion.css");
  const searchCss = read("src/styles/search-inspicado.css");

  it("runs the sheet, the log dissolve and the View Transition on the S-curve with no overshoot", () => {
    expect(sheetCss).toContain("--mike-ease-s: cubic-bezier(0.65, 0, 0.35, 1);");
    expect(sheetCss).toMatch(/\.is-entering \{\s*animation: mike-pull-up 480ms var\(--mike-ease-s\) both;/);
    expect(sheetCss).toMatch(/\.is-exiting\[data-exit="log"\] \{\s*animation: mike-sheet-log-dissolve 260ms var\(--mike-ease-s\)/);
    expect(sheetCss).toContain("html[data-sheet-vt] {\n      view-transition-name: none;");
    expect(sheetCss).not.toMatch(/offset:|\b\d+%\s*\{/);
  });

  it("keeps the Your usual chip one line tall", () => {
    expect(searchCss).toMatch(/\.search-usual-badge\.search-usual-badge \{[^}]*height: 17px;[^}]*font: 600 11px\/17px/);
    expect(searchCss).toMatch(/\.search-usual-why\.sr-only \{[^}]*position: absolute;/);
  });
});
