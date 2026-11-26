import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { Toast } from "../src/components/Toast";
import { App } from "../src/App";
import { STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import { playDockSpringRebound, playDockTapSpring } from "../src/components/motion/useInteractiveTabSwipe";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function seedDiary(entries: DiaryEntry[]) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      diary: entries,
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }),
  );
  window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
}

function makeTouch(target: EventTarget, clientX: number, clientY: number, identifier = 1): Touch {
  return {
    identifier,
    target,
    clientX,
    clientY,
    pageX: clientX,
    pageY: clientY,
    screenX: clientX,
    screenY: clientY,
    radiusX: 1,
    radiusY: 1,
    rotationAngle: 0,
    force: 1,
  } as unknown as Touch;
}

function dispatchTouch(el: Element, type: "touchstart" | "touchmove" | "touchend", x: number, y: number) {
  const touch = makeTouch(el, x, y);
  const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
  Object.defineProperty(event, "touches", {
    value: type === "touchend" ? [] : [touch],
  });
  Object.defineProperty(event, "changedTouches", {
    value: [touch],
  });
  act(() => {
    el.dispatchEvent(event);
  });
}

function mount(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(element);
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function DiaryWithToast() {
  const { state } = useAppState();
  return createElement(
    "div",
    { "data-diary-len": String(state.diary.length) },
    createElement(DiaryScreen),
    createElement(Toast),
  );
}

describe("R54 · Swipe-left to delete logged foods with immediate Undo toast", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("reveals red Delete button on left swipe, removes immediately on tap, and restores via Undo toast", () => {
    const entry: DiaryEntry = {
      id: "entry-oats-1",
      date: todayKey(),
      foodId: "usda-173904",
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast",
      addedAt: 100,
    };
    seedDiary([entry]);

    const mounted = mount(
      createElement(
        AuthProvider,
        null,
        createElement(AppStateProvider, null, createElement(ReminderProvider, null, createElement(DiaryWithToast))),
      ),
    );
    try {
      const swipeRow = mounted.host.querySelector<HTMLElement>('[data-testid="diary-swipe-row-entry-oats-1"]')!;
      expect(swipeRow).not.toBeNull();
      expect(swipeRow.getAttribute("data-swipe-open")).toBeNull();

      // Swipe left 72 px to snap open Delete
      dispatchTouch(swipeRow, "touchstart", 260, 200);
      dispatchTouch(swipeRow, "touchmove", 230, 200);
      dispatchTouch(swipeRow, "touchmove", 188, 200);
      dispatchTouch(swipeRow, "touchend", 188, 200);

      expect(swipeRow.getAttribute("data-swipe-open")).toBe("true");

      // Tap Delete -> removes immediately after short slide-out, shows Undo toast
      const deleteBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="diary-delete-entry-oats-1"]')!;
      expect(deleteBtn).not.toBeNull();
      act(() => {
        deleteBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(240);
      });

      expect(mounted.host.querySelector('[data-testid="diary-swipe-row-entry-oats-1"]')).toBeNull();
      const undoToast = mounted.host.querySelector('[data-testid="toast-entry-removal"]');
      expect(undoToast).not.toBeNull();
      expect(undoToast?.textContent).toContain("Entry removed");

      // Tap Restore entry -> brings back the exact row
      const restoreBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="toast-restore"]')!;
      act(() => {
        restoreBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(mounted.host.querySelector('[data-testid="diary-swipe-row-entry-oats-1"]')).not.toBeNull();

      // Full swipe-through (>56% width) removes immediately without needing a second tap
      const restoredRow = mounted.host.querySelector<HTMLElement>('[data-testid="diary-swipe-row-entry-oats-1"]')!;
      dispatchTouch(restoredRow, "touchstart", 320, 200);
      dispatchTouch(restoredRow, "touchmove", 220, 200);
      dispatchTouch(restoredRow, "touchmove", 100, 200);
      dispatchTouch(restoredRow, "touchend", 100, 200);
      act(() => {
        vi.advanceTimersByTime(240);
      });
      expect(mounted.host.querySelector('[data-testid="diary-swipe-row-entry-oats-1"]')).toBeNull();
      expect(mounted.host.querySelector('[data-testid="toast-entry-removal"]')).not.toBeNull();
    } finally {
      mounted.unmount();
    }
  });
});

describe("R54 · Full-screen Add Food and dock motion", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("opens Add food in a full-screen slide-up sheet covering the bottom dock and closes cleanly", () => {
    seedDiary([]);
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      const shell = mounted.host.querySelector<HTMLElement>(".phone-shell")!;
      expect(shell).not.toBeNull();
      expect(shell.getAttribute("data-sheet-open")).toBeNull();
      expect(mounted.host.querySelector('[data-testid="mike-add-sheet"]')).toBeNull();

      // Tap Add food (+) on the bottom dock
      const addBtn = mounted.host.querySelector<HTMLButtonElement>('.ms-dock button[aria-label="Add food"]')!;
      act(() => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(shell.getAttribute("data-sheet-open")).toBe("true");
      const sheet = mounted.host.querySelector<HTMLElement>('[data-testid="mike-add-sheet"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.getAttribute("data-sheet-route")).toBe("search");
      expect(sheet?.textContent).toContain("Add food");

      // Tap X close button -> closes sheet
      const closeBtn = sheet!.querySelector<HTMLButtonElement>('button.mike-close-btn[aria-label="Close"]')!;
      expect(closeBtn).not.toBeNull();
      act(() => {
        closeBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(shell.getAttribute("data-sheet-open")).toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
      mounted.unmount();
    }
  });

  it("settles the dock from its swipe position and keeps taps free of overshoot", () => {
    const el = document.createElement("div");
    const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) =>
      ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation,
    );
    el.animate = animate as HTMLElement["animate"];
    const swipePosition = "translate3d(0, 4px, 0) scale(0.99)";
    const rest = "translate3d(0, 0, 0) scale(1)";
    el.style.transform = swipePosition;

    playDockSpringRebound(el, 20, false);
    playDockTapSpring(el, false);

    expect(animate.mock.calls).toHaveLength(2);
    expect(animate.mock.calls[0][0].map(({ transform }) => transform)).toEqual([swipePosition, rest]);
    expect(animate.mock.calls[1][0].map(({ transform }) => transform)).toEqual([
      rest, "translate3d(0, 6px, 0) scale(0.985)", rest,
    ]);
    for (const [, options] of animate.mock.calls) {
      expect(options).toMatchObject({ duration: 500, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
    playDockSpringRebound(el, 20, true);
    playDockTapSpring(el, true);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("keeps Eat better and You in the dock without repeating them in the top header", async () => {
    seedDiary([]);
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      for (const [label, route] of [["Eat better", "recommendations"], ["You", "preferences"]]) {
        const tab = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>(".ms-dock button"))
          .find((button) => button.querySelector(".nav-label")?.textContent === label);
        expect(tab).toBeDefined();
        await act(async () => {
          tab!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await vi.dynamicImportSettled();
        });
        expect(mounted.host.querySelector(".phone-shell")?.getAttribute("data-route")).toBe(route);
        expect(mounted.host.querySelector(".ms-header .mike-header-section")).toBeNull();
        expect(mounted.host.querySelector("h1")?.textContent?.trim()).not.toBe(label);
      }
    } finally {
      mounted.unmount();
      matchMedia.mockRestore();
    }
  });
});
