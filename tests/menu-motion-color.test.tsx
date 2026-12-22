import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MikeSelect } from "../src/components/ui/MikeSelect";
import { SearchScreen } from "../src/components/SearchScreen";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { usePresence } from "../src/components/motion/usePresence";
import { EXIT_GHOST_MS, playExitGhost, useExitGhost } from "../src/components/motion/exitGhost";
import { finishExits } from "./helpers/finishExits";

/* Build 154 fix: dropdowns, menus and popups animate in and out, and render with the raised popover colours in
 * light and dark instead of scrims and shadows built from --mike-ink (near-white in dark). */

const css = (file: string) => readFileSync(resolve(process.cwd(), "src/styles", file), "utf8");

let root: Root | undefined;
let host: HTMLElement;

function mount(node: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("menu presence: in through a starting pose, out through a closing pose", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    const p = usePresence<HTMLDivElement>(open);
    return createElement("div", null,
      createElement("button", { id: "toggle", onClick: () => setOpen((o) => !o) }, "toggle"),
      p.mounted ? createElement("div", { id: "menu", ref: p.panelRef, "data-state": p.phase, className: "mike-pop" }) : null);
  }

  it("opens to data-state open, stays mounted while closing, unmounts after the exit", () => {
    mount(createElement(Harness));
    expect(document.getElementById("menu")).toBeNull();
    click(document.getElementById("toggle"));
    expect(document.getElementById("menu")?.dataset.state).toBe("open");
    click(document.getElementById("toggle"));
    expect(document.getElementById("menu")?.dataset.state).toBe("closing");
    finishExits();
    expect(document.getElementById("menu")).toBeNull();
  });

  it("a reopen mid-close turns the same element around instead of remounting it", () => {
    mount(createElement(Harness));
    click(document.getElementById("toggle"));
    const first = document.getElementById("menu");
    click(document.getElementById("toggle"));
    expect(first?.dataset.state).toBe("closing");
    click(document.getElementById("toggle"));
    expect(document.getElementById("menu")).toBe(first);
    expect(first?.dataset.state).toBe("open");
  });

  it("unmounts on the fallback timer when no transitionend arrives", () => {
    vi.useFakeTimers();
    mount(createElement(Harness));
    click(document.getElementById("toggle"));
    click(document.getElementById("toggle"));
    expect(document.getElementById("menu")?.dataset.state).toBe("closing");
    act(() => { vi.advanceTimersByTime(500); });
    expect(document.getElementById("menu")).toBeNull();
  });
});

describe("MikeSelect and the meal menu use the shared menu motion", () => {
  it("MikeSelect's listbox scales from the trigger and leaves through closing", () => {
    mount(createElement(MikeSelect, { value: "g", testId: "unit", ariaLabel: "Unit", onChange: () => undefined,
      options: [{ value: "g", label: "g" }, { value: "oz", label: "oz" }] }));
    click(document.querySelector('[data-testid="unit"]'));
    const list = document.querySelector<HTMLElement>('[data-testid="unit-listbox"]')!;
    expect(list.classList.contains("mike-pop")).toBe(true);
    expect(list.dataset.state).toBe("open");
    expect(list.style.getPropertyValue("--mike-pop-origin")).toMatch(/px 0px$/);
    click(list.querySelector('[data-value="oz"]'));
    expect(list.dataset.state).toBe("closing");
    expect(list.getAttribute("aria-hidden")).toBe("true");
    expect(list.closest(".mike-dropdown-layer")?.getAttribute("data-state")).toBe("closing");
    finishExits();
    expect(document.querySelector('[data-testid="unit-listbox"]')).toBeNull();
  });

  it("the meal menu popover and its scrim fade out together", () => {
    // The Log food filter dropdown is gone (Orbit tabs); the meal menu keeps the same
    // search-filter-popover / search-filter-scrim shared motion, so it carries this contract.
    window.localStorage.clear();
    mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen))));
    click(document.querySelector('[data-testid="search-meal-trigger"]'));
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    const scrim = document.querySelector<HTMLElement>(".search-filter-scrim")!;
    expect(menu.classList.contains("mike-pop")).toBe(true);
    expect(scrim.classList.contains("mike-pop-scrim")).toBe(true);
    click(scrim);
    expect(menu.dataset.state).toBe("closing");
    expect(scrim.dataset.state).toBe("closing");
    finishExits();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelector(".search-filter-scrim")).toBeNull();
  });
});

describe("exit ghosts for overlays React removes in one commit", () => {
  function stubAnimate() {
    const finished: Array<() => void> = [];
    const animate = vi.fn(() => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => { resolve = r; });
      finished.push(resolve);
      return { finished: promise } as unknown as Animation;
    });
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    return { animate, finishAll: () => finished.forEach((f) => f()) };
  }
  afterEach(() => {
    delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  });

  function Sheet({ open }: { open: boolean }) {
    const ref = useExitGhost<HTMLDivElement>("sheet", { panel: ".panel" });
    if (!open) return null;
    return createElement("div", { ref, className: "scrim", id: "scrim", "data-testid": "scrim", style: { position: "fixed" } },
      createElement("div", { className: "panel", "data-testid": "panel" }, "Meal and time"));
  }

  it("leaves an inert, aria-hidden copy without ids that removes itself when the exit finishes", async () => {
    const { animate, finishAll } = stubAnimate();
    mount(createElement(Sheet, { open: true }));
    act(() => root!.render(createElement(Sheet, { open: false })));
    expect(document.getElementById("scrim")).toBeNull();
    const ghost = document.querySelector<HTMLElement>(".mike-exit-ghost")!;
    expect(ghost).not.toBeNull();
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.inert).toBe(true);
    expect(ghost.querySelector("[data-testid]")).toBeNull();
    expect(ghost.textContent).toBe("Meal and time");
    // Panel slides, wrapper (scrim and panel) fades.
    expect(animate).toHaveBeenCalledTimes(2);
    const [frames, timing] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    // Same function list at both ends, pixel distances: WKWebView's compositor jumped to the end state otherwise.
    expect(String(frames[0]!.transform)).toMatch(/translate3d\(0px, 0px, 0px\)$/);
    expect(String(frames[1]!.transform)).toMatch(/translate3d\(0px, \d+px, 0px\)$/);
    expect(String(frames[1]!.transform)).not.toContain("%");
    expect(timing.duration).toBe(EXIT_GHOST_MS.sheet);
    finishAll();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector(".mike-exit-ghost")).toBeNull();
  });

  it.each([undefined, ".tr-scroll"])("preserves the page scroll during the return transition (%s)", scrollContainer => {
    stubAnimate();
    const page = document.createElement("div");
    page.style.position = "fixed";
    page.innerHTML = '<div class="tr-scroll"></div>';
    document.body.appendChild(page);
    const scroller = scrollContainer ? page.firstElementChild! : page;
    scroller.scrollTop = 120;
    expect(playExitGhost(page, "page", { scrollContainer })).toBe(true);
    const ghost = document.querySelector<HTMLElement>(".mike-exit-ghost")!;
    expect((scrollContainer ? ghost.firstElementChild! : ghost).scrollTop).toBe(120);
    expect(ghost.style.transition).toContain("transform");
    expect(ghost.style.transform).toBe("translate3d(24px, 0px, 0px)");
    expect(ghost.style.opacity).toBe("0");
    ghost.dispatchEvent(Object.assign(new Event("transitionend"), { propertyName: "opacity" }));
    expect(ghost.isConnected).toBe(false);
    page.remove();
  });

  it("skips in-flow elements, and does nothing without the Web Animations API", () => {
    const inFlow = document.createElement("div");
    document.body.appendChild(inFlow);
    expect(playExitGhost(inFlow, "fade")).toBe(false);
    stubAnimate();
    expect(playExitGhost(inFlow, "fade")).toBe(false);
    expect(document.querySelector(".mike-exit-ghost")).toBeNull();
  });
});

describe("popover colours: raised surface, black scrims, soft shadows, in light and dark", () => {
  const popover = css("popover.css");

  it("defines the raised popover surface and black scrims for light, dark media and forced dark", () => {
    expect(popover).toMatch(/:root \{[^}]*--mike-popover-bg: #ffffff;[^}]*--mike-scrim: rgba\(0, 0, 0, 0\.2\);/s);
    expect(popover).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{[^}]*--mike-popover-bg: #1c1c1e;[^}]*--mike-scrim: rgba\(0, 0, 0, 0\.5\);/s);
    expect(popover).toMatch(/:root\[data-theme="dark"\] \{[^}]*--mike-popover-bg: #1c1c1e;[^}]*--mike-sheet-bg: #1c1c1e;/s);
  });

  it("menu motion: transitions (interruptible), origin from the trigger, Reduce Motion fades only", () => {
    expect(popover).toMatch(/\.mike-pop \{[^}]*transform-origin: var\(--mike-pop-origin/s);
    expect(popover).toMatch(/\.mike-pop \{[^}]*transition:/s);
    expect(popover).not.toMatch(/\.mike-pop[^{]*\{[^}]*animation:/);
    expect(popover).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.mike-pop,[\s\S]*transition: opacity var\(--mike-popover-fade\) linear !important/);
  });

  it("no menu, popover or sheet scrim is built from --mike-ink or the old navy tints", () => {
    const app = css("app.css");
    const rule = (sel: string) => {
      const i = app.indexOf(`${sel} {`);
      expect(i, sel).toBeGreaterThan(-1);
      return app.slice(i, app.indexOf("}", i)).replace(/\/\*[\s\S]*?\*\//g, "");
    };
    for (const sel of [".search-filter-scrim", ".search-filter-popover", ".mike-dropdown-menu", ".mike-add-sheet-backdrop", ".mike-sheet-backdrop", ".mike-chat-drawer-scrim"]) {
      expect(rule(sel), sel).not.toMatch(/--mike-ink|rgba\(8, 16, 22|rgb\(6 20 30|#1a2a32/);
    }
    expect(app).not.toContain("#1a2a32");
    expect(css("guidance.css")).not.toMatch(/background: color-mix\(in srgb, var\(--mike-ink\) 46%/);
    // Today's widget editor (today-widgets.css) is built from v7 tokens only.
    expect(css("today-widgets.css")).not.toMatch(/--mike-ink|rgba\(8, 16, 22|#1a2a32/);
  });

  it("the meal menu's centring composes with the menu scale instead of being replaced by it", () => {
    const search = css("search-inspicado.css");
    expect(search).toMatch(/\.ins-meal-popover\.ins-meal-popover \{[^}]*--mike-pop-base: translateX\(-50%\)/);
    expect(search).not.toMatch(/\.ins-meal-popover\.ins-meal-popover \{[^}]*[^-]transform: translateX/);
  });
});
