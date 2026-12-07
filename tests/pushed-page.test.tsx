import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUSHED_PAGE_MOTION, PushedPage } from "../src/components/ui/PushedPage";
import { haptic } from "../src/lib/haptics";

vi.mock("../src/lib/haptics", () => ({ haptic: vi.fn() }));

/* Round 10, ticket C: one push/pop storyboard for every pushed page. These run
 * the real component in happy-dom; transition end is dispatched by hand (the
 * backstop covers environments that never fire it). */

const hapticMock = haptic as unknown as ReturnType<typeof vi.fn>;

let root: Root | undefined;

const screen = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-page-screen"]');
const scrim = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-page-scrim"]');
const child = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-child"]');

function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  host.id = "root";
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

function render(node: ReactNode) {
  act(() => root!.render(node));
}

const pageElement = (label: string) => createElement("div", { "data-testid": "pushed-child" }, label);

function renderPage(open: boolean, onClose = vi.fn(), onExited = vi.fn()) {
  return createElement(
    PushedPage,
    { open, onClose, onExited },
    open ? pageElement("chart detail") : null,
  );
}

/** Let the two-frame push start painting. */
async function settlePush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}

function endTransition(propertyName = "transform") {
  const el = screen();
  expect(el).not.toBeNull();
  act(() => {
    const event = new Event("transitionend", { bubbles: true });
    Object.assign(event, { propertyName });
    el!.dispatchEvent(event);
  });
}

function firePointer(type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, y: number) {
  const el = screen();
  expect(el).not.toBeNull();
  act(() => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
      clientX: x,
      clientY: y,
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      isPrimary: true,
    });
    el!.dispatchEvent(event);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  hapticMock.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PushedPage: push and pop", () => {
  it("mounts on open and pushes with the 300 ms standard curve", async () => {
    mount(renderPage(true));
    expect(screen()).not.toBeNull();
    expect(child()).not.toBeNull();
    await settlePush();
    const el = screen()!;
    expect(el.style.transition).toContain(`${PUSHED_PAGE_MOTION.pushMs}ms`);
    expect(el.style.transition).toContain(PUSHED_PAGE_MOTION.easePush);
    expect(el.style.transform).toBe("translateX(0%)");
    expect(scrim()!.style.opacity).toBe("1");
  });

  it("keeps the page mounted after open turns false, then unmounts on transitionend", async () => {
    const onClose = vi.fn();
    const onExited = vi.fn();
    mount(renderPage(true, onClose, onExited));
    await settlePush();
    render(renderPage(false, onClose, onExited));
    // The last children snapshot survives the parent clearing its state.
    expect(child()).not.toBeNull();
    expect(screen()).not.toBeNull();
    expect(screen()!.style.transition).toContain(`${PUSHED_PAGE_MOTION.popMs}ms`);
    expect(screen()!.style.transition).toContain(PUSHED_PAGE_MOTION.easePop);
    expect(screen()!.style.transform).toBe("translateX(100%)");
    expect(onExited).not.toHaveBeenCalled();
    endTransition();
    expect(screen()).toBeNull();
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it("unmounts on the 320 ms backstop when no transitionend arrives", async () => {
    const onExited = vi.fn();
    mount(renderPage(true, vi.fn(), onExited));
    await settlePush();
    render(renderPage(false, vi.fn(), onExited));
    expect(screen()).not.toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, PUSHED_PAGE_MOTION.backstopMs + 30));
    });
    expect(screen()).toBeNull();
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it("Escape asks the parent to close and still plays the pop", async () => {
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen()).not.toBeNull();
    endTransition();
    expect(screen()).toBeNull();
  });

  it("shifts the shell to -24% behind the scrim and restores it on unmount", async () => {
    document.body.innerHTML = "";
    const shell = document.createElement("div");
    shell.className = "phone-shell";
    document.body.appendChild(shell);
    const host = document.createElement("div");
    host.id = "root";
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(renderPage(true)));
    await settlePush();
    expect(shell.style.transform).toBe("translateX(-24%)");
    expect(document.body.classList.contains("mike-pushed-page")).toBe(true);
    expect(scrim()!.style.opacity).toBe("1");

    render(renderPage(false));
    endTransition();
    expect(shell.style.transform).toBe("");
    expect(document.body.classList.contains("mike-pushed-page")).toBe(false);
  });
});

describe("PushedPage: left-edge swipe", () => {
  it("drags the page 1:1 from a pan inside 24 px and commits past 35% of the width", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    window.innerWidth = 400;
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();

    firePointer("pointerdown", 10, 100);
    firePointer("pointermove", 50, 100);
    expect(screen()!.style.transform).toBe("translateX(40px)");

    clock = 1_300;
    firePointer("pointermove", 200, 100); // 190 px = 47.5%
    expect(hapticMock).toHaveBeenCalledTimes(1);
    expect(hapticMock).toHaveBeenCalledWith("selection");

    firePointer("pointerup", 200, 100);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen()).not.toBeNull();
    endTransition();
    expect(screen()).toBeNull();
  });

  it("commits on a fast flick even under 35%", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    window.innerWidth = 400;
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();
    firePointer("pointerdown", 10, 100);
    clock = 1_100;
    firePointer("pointermove", 90, 100); // 80 px = 20%, but 0.8 px/ms
    firePointer("pointerup", 90, 100);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("springs back over 220 ms below both thresholds", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    window.innerWidth = 400;
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();
    firePointer("pointerdown", 10, 100);
    clock = 1_500;
    firePointer("pointermove", 90, 100); // 80 px = 20%, 0.16 px/ms
    firePointer("pointerup", 90, 100);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen()!.style.transition).toContain(`${PUSHED_PAGE_MOTION.springMs}ms`);
    expect(screen()!.style.transform).toBe("translateX(0%)");
  });

  it("fires one selection haptic per drag, even if the threshold is crossed twice", async () => {
    window.innerWidth = 400;
    mount(renderPage(true));
    await settlePush();
    firePointer("pointerdown", 10, 100);
    firePointer("pointermove", 160, 100); // 37.5%: first crossing
    firePointer("pointermove", 100, 100); // back below
    firePointer("pointermove", 200, 100); // above again
    expect(hapticMock).toHaveBeenCalledTimes(1);
  });

  it("ignores panes that start more than 24 px from the edge", async () => {
    window.innerWidth = 400;
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();
    firePointer("pointerdown", 60, 100);
    firePointer("pointermove", 300, 100);
    expect(screen()!.style.transform).toBe("translateX(0%)");
    firePointer("pointerup", 300, 100);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves vertical scrolling alone", async () => {
    window.innerWidth = 400;
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();
    firePointer("pointerdown", 10, 100);
    firePointer("pointermove", 12, 170); // vertical dominates
    firePointer("pointermove", 250, 170);
    expect(screen()!.style.transform).toBe("translateX(0%)");
    firePointer("pointerup", 250, 170);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("PushedPage: reduced motion", () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("crossfades in and out over 160 ms without translation", async () => {
    mount(renderPage(true));
    await settlePush();
    expect(screen()!.style.transform).toBe("none");
    expect(screen()!.style.transition).toContain(`${PUSHED_PAGE_MOTION.reducedMs}ms`);
    expect(screen()!.style.transition).toContain("opacity");
    expect(screen()!.style.opacity).toBe("1");

    render(renderPage(false));
    expect(screen()!.style.transform).toBe("none");
    expect(screen()!.style.transition).toContain(`${PUSHED_PAGE_MOTION.reducedMs}ms`);
    expect(screen()!.style.opacity).toBe("0");
    endTransition("opacity");
    expect(screen()).toBeNull();
  });

  it("still lets the edge swipe commit", async () => {
    window.innerWidth = 400;
    const onClose = vi.fn();
    mount(renderPage(true, onClose));
    await settlePush();
    firePointer("pointerdown", 10, 100);
    firePointer("pointermove", 240, 100);
    firePointer("pointerup", 240, 100);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
