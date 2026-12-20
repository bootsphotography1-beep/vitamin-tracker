import { act, createElement, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MikeSelect, type MikeSelectOption } from "../src/components/ui/MikeSelect";
import { MikeMultiSelect } from "../src/components/ui/MikeMultiSelect";
import { finishExits } from "./helpers/finishExits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS: MikeSelectOption[] = Array.from({ length: 30 }, (_, i) => ({
  value: `v${i}`,
  label: `Option ${i}`,
}));
const MULTI_OPTIONS = OPTIONS.map(({ value, label }) => ({ value, label }));

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function rerender(node: ReactNode) {
  act(() => {
    mounted!.root.render(node);
  });
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function key(el: Element, k: string) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });
}

/** happy-dom runs rAF on real timers; let two frames pass inside act. */
async function flushFrames() {
  await act(async () => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

let reducedMotion = false;

function stubMatchMedia() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reducedMotion && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

function mockRect(el: Element, top: number, bottom: number) {
  const rect = {
    top,
    bottom,
    left: 0,
    right: 100,
    width: 100,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
  el.getBoundingClientRect = () => rect;
}

function mockScrollTo(el: Element) {
  const spy = vi.fn();
  (el as unknown as { scrollTo: unknown }).scrollTo = spy;
  return spy;
}

function selectElement(
  options: readonly MikeSelectOption[] = OPTIONS,
  value = "v0",
  extra: Record<string, unknown> = {},
) {
  return createElement(MikeSelect, {
    value,
    options,
    onChange: () => {},
    ariaLabel: "Test select",
    testId: "sel",
    ...extra,
  });
}

function multiElement(options = MULTI_OPTIONS, values: string[] = []) {
  return createElement(MikeMultiSelect, {
    values,
    options,
    onChange: () => {},
    ariaLabel: "Test multi",
    testId: "multi",
  });
}

const selectTrigger = () => document.querySelector<HTMLButtonElement>('[data-testid="sel"]')!;
const multiTrigger = () => document.querySelector<HTMLButtonElement>('[data-testid="multi"]')!;
const menu = () => document.querySelector<HTMLElement>('[role="listbox"]');
const optionEls = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
const activeOptions = () => optionEls().filter((o) => o.className.includes("is-active"));

beforeEach(() => {
  reducedMotion = false;
  stubMatchMedia();
  document.body.innerHTML = "";
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted = undefined;
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MikeSelect keyboard navigation", () => {
  it("reveals the focused option inside the menu only, never the page", () => {
    mount(selectElement());
    click(selectTrigger());
    const menuEl = menu()!;
    const opts = optionEls();
    // Menu viewport 100..300; each option 40px tall starting at the menu top.
    mockRect(menuEl, 100, 300);
    opts.forEach((el, i) => mockRect(el, 100 + i * 40, 140 + i * 40));
    const scrollToSpy = mockScrollTo(menuEl);
    const scrollIntoViewSpy = vi.fn();
    opts.forEach((el) => {
      (el as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoViewSpy;
    });
    const winScrollSpy = vi.fn();
    (window as unknown as { scrollTo: unknown }).scrollTo = winScrollSpy;

    key(selectTrigger(), "End");

    const last = opts[29]; // rect 1260..1300 → 1000px below the menu's bottom edge
    expect(document.activeElement).toBe(last);
    expect(last.className).toContain("is-active");
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1000, behavior: "smooth" });
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(winScrollSpy).not.toHaveBeenCalled();
  });

  it("wraps ArrowUp from the first option to the last", () => {
    mount(selectElement());
    click(selectTrigger());
    const opts = optionEls();
    mockRect(menu()!, 100, 300);
    opts.forEach((el, i) => mockRect(el, 100 + i * 40, 140 + i * 40));
    mockScrollTo(menu()!);

    key(selectTrigger(), "ArrowUp");

    expect(document.activeElement).toBe(opts[29]);
    expect(opts[29].className).toContain("is-active");
  });

  it("focuses the newly highlighted option exactly once per keypress (no focus inside updaters)", () => {
    mount(createElement(StrictMode, null, selectElement()));
    click(selectTrigger());
    const opts = optionEls();
    const focusSpy = vi.spyOn(opts[1], "focus");

    key(selectTrigger(), "ArrowDown");

    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opts[1]);
  });

  it("glides quick jumps to the option top when motion is allowed", () => {
    mount(selectElement(OPTIONS, "v0", { quickJumps: [{ label: "Jump", value: "v10" }] }));
    click(selectTrigger());
    const menuEl = menu()!;
    const scrollToSpy = mockScrollTo(menuEl);
    const target = optionEls()[10];
    Object.defineProperty(target, "offsetTop", { value: 500, configurable: true });
    const header = document.querySelector<HTMLElement>(".mike-dropdown-quick-header")!;
    Object.defineProperty(header, "offsetHeight", { value: 30, configurable: true });

    click(document.querySelector(".mike-dropdown-quick-pill"));

    expect(scrollToSpy).toHaveBeenCalledWith({ top: 466, behavior: "smooth" });
  });

  it("jumps straight to the option under reduced motion", () => {
    reducedMotion = true;
    mount(selectElement(OPTIONS, "v0", { quickJumps: [{ label: "Jump", value: "v10" }] }));
    click(selectTrigger());
    const menuEl = menu()!;
    const scrollToSpy = mockScrollTo(menuEl);
    const target = optionEls()[10];
    Object.defineProperty(target, "offsetTop", { value: 500, configurable: true });
    const header = document.querySelector<HTMLElement>(".mike-dropdown-quick-header")!;
    Object.defineProperty(header, "offsetHeight", { value: 30, configurable: true });

    click(document.querySelector(".mike-dropdown-quick-pill"));

    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(menuEl.scrollTop).toBe(466);
  });

  it("keeps a sane highlight when options go empty while open (no modulo zero)", () => {
    mount(selectElement());
    click(selectTrigger());
    key(selectTrigger(), "ArrowDown"); // highlight 1
    expect(optionEls()[1].className).toContain("is-active");

    rerender(selectElement([], "v0"));
    expect(menu()).not.toBeNull();
    key(selectTrigger(), "ArrowDown");
    key(selectTrigger(), "ArrowUp");
    key(selectTrigger(), "Home");
    key(selectTrigger(), "End");

    rerender(selectElement(OPTIONS, "v0"));
    expect(activeOptions()).toHaveLength(1);
    expect(optionEls()[1].className).toContain("is-active");
  });

  it("makes the closing menu inert so the portal cannot take focus", () => {
    mount(selectElement());
    click(selectTrigger());
    expect(menu()!.hasAttribute("inert")).toBe(false);

    key(selectTrigger(), "Escape");

    const closingMenu = menu()!;
    expect(closingMenu).not.toBeNull();
    expect(closingMenu.hasAttribute("inert")).toBe(true);
    expect(closingMenu.getAttribute("aria-hidden")).toBe("true");
    finishExits();
    expect(menu()).toBeNull();
  });

  it("still returns focus to the trigger on Escape", async () => {
    mount(selectElement());
    const trig = selectTrigger();
    click(trig);
    key(trig, "Escape");
    await flushFrames();
    expect(document.activeElement).toBe(trig);
    expect(trig.getAttribute("data-open")).toBeNull();
  });

  it("does not let a stale frame steal focus back on rapid close → reopen", async () => {
    mount(selectElement());
    const trig = selectTrigger();
    click(trig);
    const focusSpy = vi.spyOn(trig, "focus");

    key(trig, "Escape"); // close with returnFocus: rAF pending
    click(trig); // reopen before the frame runs
    await flushFrames();

    expect(focusSpy).not.toHaveBeenCalled();
    expect(trig.getAttribute("data-open")).toBe("true");
    expect(menu()!.hasAttribute("inert")).toBe(false);
  });
});

describe("MikeMultiSelect keyboard navigation", () => {
  it("reveals the focused option inside the options scroller only", () => {
    mount(multiElement());
    click(multiTrigger());
    const scroller = document.querySelector<HTMLElement>(".mike-dropdown-options-scroll")!;
    const opts = optionEls();
    mockRect(scroller, 100, 300);
    opts.forEach((el, i) => mockRect(el, 100 + i * 40, 140 + i * 40));
    const scrollToSpy = mockScrollTo(scroller);
    const scrollIntoViewSpy = vi.fn();
    opts.forEach((el) => {
      (el as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoViewSpy;
    });

    key(multiTrigger(), "End");

    expect(document.activeElement).toBe(opts[29]);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1000, behavior: "smooth" });
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
  });

  it("reveals instantly under reduced motion", () => {
    reducedMotion = true;
    mount(multiElement());
    click(multiTrigger());
    const scroller = document.querySelector<HTMLElement>(".mike-dropdown-options-scroll")!;
    const opts = optionEls();
    mockRect(scroller, 100, 300);
    opts.forEach((el, i) => mockRect(el, 100 + i * 40, 140 + i * 40));
    const scrollToSpy = mockScrollTo(scroller);

    key(multiTrigger(), "End");

    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(1000);
    expect(document.activeElement).toBe(opts[29]);
  });

  it("keeps a sane highlight when options go empty while open (no modulo zero)", () => {
    mount(multiElement());
    const trig = multiTrigger();
    click(trig);
    act(() => {
      trig.focus(); // a real click focuses the trigger; happy-dom dispatch does not
    });
    key(trig, "ArrowDown"); // from the trigger: highlight 0 and focus it
    expect(document.activeElement).toBe(optionEls()[0]);

    rerender(multiElement([])); // the focused option unmounts mid-menu
    key(trig, "ArrowDown");
    key(trig, "ArrowUp");
    key(trig, "Home");
    key(trig, "End");

    rerender(multiElement());
    expect(activeOptions()).toHaveLength(1);
    expect(optionEls()[0].className).toContain("is-active");
  });

  it("makes the closing menu inert so the portal cannot take focus", () => {
    mount(multiElement());
    click(multiTrigger());
    expect(menu()!.hasAttribute("inert")).toBe(false);

    key(multiTrigger(), "Escape");

    const closingMenu = menu()!;
    expect(closingMenu.hasAttribute("inert")).toBe(true);
    finishExits();
    expect(menu()).toBeNull();
  });

  it("keeps Tab moving from the trigger into the menu", () => {
    mount(multiElement());
    const trig = multiTrigger();
    click(trig);
    act(() => {
      trig.focus();
    });

    key(trig, "Tab");

    expect(document.activeElement).toBe(optionEls()[0]);
  });
});
