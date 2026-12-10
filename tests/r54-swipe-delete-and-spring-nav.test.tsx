import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
import { appCss, cssSection } from "./cssSection";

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

  it("opens Add food in a full-screen slide-up sheet covering the bottom dock and closes cleanly", async () => {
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

      // Tap the floating Log (+) beside the dock
      const addBtn = mounted.host.querySelector<HTMLButtonElement>('[data-tour="log-plus"]')!;
      await act(async () => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // The Log sheet's screen is a lazy import: let it mount before reading its controls.
      await act(async () => {
        await vi.dynamicImportSettled();
      });

      expect(shell.getAttribute("data-sheet-open")).toBe("true");
      const sheet = mounted.host.querySelector<HTMLElement>('[data-testid="mike-add-sheet"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.getAttribute("data-sheet-route")).toBe("quick-log");

      // Nothing picked: no duplicate sticky CTA; the search door is the way into full Search.
      expect(sheet!.querySelector("button.sticky-action-main")).toBeNull();
      // The search door in the Log sheet opens the full-screen Add food sheet.
      const searchFoods = sheet!.querySelector<HTMLButtonElement>('[data-testid="ql-search-door"]')!;
      await act(async () => {
        searchFoods.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(sheet?.getAttribute("data-sheet-route")).toBe("search");
      expect(sheet?.textContent).toContain("Add food");

      // Tap X close button -> closes sheet
      const closeBtn = sheet!.querySelector<HTMLButtonElement>('button.mike-close-btn[aria-label="Close"]')!;
      expect(closeBtn).not.toBeNull();
      act(() => {
        closeBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // Closing the search sheet returns to the Log sheet, which stays open.
      expect(shell.getAttribute("data-sheet-open")).toBe("true");
      expect(mounted.host.querySelector('[data-testid="mike-add-sheet"]')?.getAttribute("data-sheet-route")).toBe("quick-log");
    } finally {
      window.matchMedia = originalMatchMedia;
      mounted.unmount();
    }
  });

  it("settles the dock from its swipe position and keeps taps still", () => {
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

    expect(animate.mock.calls).toHaveLength(1);
    expect(animate.mock.calls[0][0].map(({ transform }) => transform)).toEqual([swipePosition, rest]);
    expect(animate.mock.calls[0][1]).toMatchObject({ duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    playDockSpringRebound(el, 20, true);
    playDockTapSpring(el, true);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("runs the Add Food sheet and the dock on the slower, calmer timings", () => {
    const styles = cssSection("mike-motion-nav");
    const shell = cssSection("shell-motion");

    // The sheet rises, drops and fades its backdrop more slowly.
    expect(styles).toMatch(/\.mike-add-sheet\.is-entering\s*\{\s*animation:\s*mike-sheet-rise-spring 580ms/);
    expect(styles).toMatch(/\.mike-add-sheet\.is-exiting\s*\{[^}]*animation:\s*mike-sheet-drop 430ms/);
    expect(styles).toMatch(/\.mike-add-sheet-backdrop\s*\{[^}]*transition:\s*opacity 340ms ease;/);

    // The undo toast takes its time to arrive.
    expect(styles).toMatch(/\.toast\.toast-removal\s*\{\s*animation:\s*mike-toast-spring-up 520ms/);

    // The dock glides down for the sheet AND for the full-screen Mike chat.
    expect(styles).toMatch(
      /\.phone-shell\[data-sheet-open="true"\] \.phone-bottom,\s*\.phone-shell\[data-mike-chat-open="true"\] \.phone-bottom\s*\{\s*pointer-events:\s*none;\s*\}/,
    );
    expect(styles).toMatch(
      /\.phone-shell\[data-sheet-open="true"\] \.mike-dock-spring-wrap,\s*\.phone-shell\[data-mike-chat-open="true"\] \.mike-dock-spring-wrap\s*\{[^}]*transform:\s*translate3d\(0, 115%, 0\);[^}]*opacity:\s*0;[^}]*transition:\s*transform 340ms cubic-bezier\(0\.32, 0, 0\.67, 0\),\s*opacity 260ms ease;/,
    );

    // The shell recedes behind both overlays, on the same slower transition.
    expect(styles).toMatch(
      /\.phone-shell > \.mike-refresh-surface\s*\{\s*transition:\s*transform 540ms cubic-bezier\(0\.22, 1, 0\.36, 1\), opacity 380ms ease;/,
    );
    expect(styles).toMatch(
      /\.phone-shell\[data-sheet-open="true"\] > \.mike-refresh-surface,\s*\.phone-shell\[data-mike-chat-open="true"\] > \.mike-refresh-surface\s*\{[^}]*transform:\s*scale\(0\.962\);[^}]*opacity:\s*0\.72;[^}]*pointer-events:\s*none;/,
    );

    // Reduced motion still stops the dock hide for both overlays.
    expect(styles).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.phone-shell\[data-mike-chat-open="true"\] \.mike-dock-spring-wrap[\s\S]*transition:\s*none !important;/,
    );

    // The dock's selection pill is calmer too. (R6-WEB removed the pull-to-refresh settle rule: nothing set data-pull-phase.)
    expect(shell).toMatch(/\.ms-dock-pill\s*\{[^}]*transition:\s*transform 460ms cubic-bezier\(0\.22, 1, 0\.36, 1\);/);

    // Composite-only motion: no `transition: all`, no layout animation, no violet.
    const rules = styles.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules).not.toMatch(/transition:\s*all/i);
    expect(rules).not.toMatch(/transition:[^;]*\b(?:width|height)\b/i);
    expect(rules).not.toMatch(/#(?:7c3aed|8b5cf6|a855f7|c084fc)\b|:\s*(?:purple|violet|indigo|fuchsia)\s*[;}]/i);
  });

  it("holds the sheet in its entering phase until the slower rise has finished", () => {
    vi.useFakeTimers();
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
    seedDiary([]);
    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      const addBtn = mounted.host.querySelector<HTMLButtonElement>('[data-tour="log-plus"]')!;
      act(() => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      const sheet = () => mounted.host.querySelector<HTMLElement>('[data-testid="mike-add-sheet"]');
      expect(sheet()?.className).toContain("is-entering");

      // The 580 ms rise is still running half a second in.
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(sheet()?.className).toContain("is-entering");

      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(sheet()?.className).not.toContain("is-entering");
    } finally {
      window.matchMedia = originalMatchMedia;
      mounted.unmount();
      vi.useRealTimers();
    }
  });

  it("opens the Log sheet with its screen already in place (no Suspense fallback to swap out) and enters once", () => {
    vi.useFakeTimers();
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
    seedDiary([]);
    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      const addBtn = mounted.host.querySelector<HTMLButtonElement>('[data-tour="log-plus"]')!;
      act(() => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // Straight after the open commit: the sheet is up with its entering class and the
      // real Log screen, with no `mike-route-status` fallback and no wait for a chunk.
      const sheet = mounted.host.querySelector<HTMLElement>('[data-testid="mike-add-sheet"]')!;
      expect(sheet.className).toContain("is-entering");
      expect(sheet.querySelector(".mike-route-status")).toBeNull();
      expect(sheet.querySelector('[data-testid="ql-search-door"]')).not.toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
      mounted.unmount();
      vi.useRealTimers();
    }
  });

  it("re-opened while still sliding out, the sheet does not restart its entering animation", () => {
    vi.useFakeTimers();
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
    seedDiary([]);
    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      const addBtn = mounted.host.querySelector<HTMLButtonElement>('[data-tour="log-plus"]')!;
      const sheet = () => mounted.host.querySelector<HTMLElement>('[data-testid="mike-add-sheet"]');
      act(() => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(sheet()?.className).not.toContain("is-entering");

      act(() => {
        sheet()!.querySelector<HTMLButtonElement>('button.v7-pill[aria-label="Close"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(sheet()?.className).toContain("is-exiting");
      act(() => {
        vi.advanceTimersByTime(120);
      });

      act(() => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // The same node stays: no remount, no is-entering restart from the bottom edge,
      // and it is interactive again straight away.
      expect(sheet()).not.toBeNull();
      expect(sheet()!.className).not.toContain("is-entering");
      expect(sheet()!.className).not.toContain("is-exiting");
      expect(sheet()!.getAttribute("aria-hidden")).toBeNull();
      act(() => {
        vi.advanceTimersByTime(900);
      });
      expect(sheet()).not.toBeNull();
      expect(sheet()!.className).not.toContain("is-entering");
    } finally {
      window.matchMedia = originalMatchMedia;
      mounted.unmount();
      vi.useRealTimers();
    }
  });

  it("shows the v3 three-tab dock, a floating Log (+), and the You / Settings avatar in the header", async () => {
    seedDiary([]);
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      // Exactly three destinations in the dock: Today, Trends, Mike.
      const dockLabels = Array.from(mounted.host.querySelectorAll<HTMLElement>(".ms-dock .nav-label"))
        .map((label) => label.textContent);
      expect(dockLabels).toEqual(["Today", "Trends", "Mike"]);

      // The floating + sits beside the dock, outside it, and is the Spotlight anchor.
      const plus = mounted.host.querySelector<HTMLElement>('[data-tour="log-plus"]');
      expect(plus).not.toBeNull();
      expect(plus!.closest(".ms-dock")).toBeNull();

      for (const [label, route] of [["Mike", "recommendations"], ["Trends", "nutrients"], ["Today", "diary"]] as const) {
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
      }

      // The header avatar opens You / Settings (preferences), not a dock tab.
      const avatar = mounted.host.querySelector<HTMLButtonElement>('[data-testid="header-profile-avatar"]');
      expect(avatar).not.toBeNull();
      expect(avatar!.getAttribute("aria-label")).toBe("Profile and settings");
      await act(async () => {
        avatar!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(mounted.host.querySelector(".phone-shell")?.getAttribute("data-route")).toBe("preferences");
    } finally {
      mounted.unmount();
      matchMedia.mockRestore();
    }
  });
});

describe("R6 · No text selection app-wide; the undo toast steps aside", () => {
  it("suppresses text selection and the iOS callout across the app", () => {
    expect(appCss()).toMatch(
      /body,\s*body \*\s*\{\s*-webkit-user-select: none;\s*user-select: none;\s*-webkit-touch-callout: none;\s*\}/,
    );
  });

  it("re-enables selection only for fields and Mike chat replies", () => {
    expect(appCss()).toMatch(
      /body :is\(\s*input,\s*textarea,\s*\[contenteditable\]:not\(\[contenteditable="false"\]\),\s*\.mike-ask-bubble,\s*\.mike-ask-bubble \*\s*\)\s*\{\s*-webkit-user-select: text;\s*user-select: text;\s*-webkit-touch-callout: default;\s*\}/,
    );
  });

  it("hides only the removal toast under sheets, modals, the Weight page and the keyboard", () => {
    expect(appCss()).toMatch(
      /body:has\(dialog\[open\]\) \.toast\.toast-removal,\s*body:has\(\[aria-modal="true"\]:not\(\.fm-overlay\)\) \.toast\.toast-removal,\s*body:has\(\.weight-log-screen\) \.toast\.toast-removal,\s*\.phone-shell\[data-sheet-open="true"\] \.toast\.toast-removal,\s*html\.kb-open \.toast\.toast-removal\s*\{\s*visibility: hidden;\s*pointer-events: none;\s*\}/,
    );
    // Keep your lunch (.fm-overlay) is the one modal that keeps its own removal toast visible.
    // The broad aria-modal form would hide that toast too, so it must not come back.
    expect(appCss()).not.toMatch(/body:has\(\[aria-modal="true"\]\) \.toast\.toast-removal/);
    expect(appCss()).toMatch(/body:has\(\[aria-modal="true"\]:not\(\.fm-overlay\)\) \.toast\.toast-removal/);
    // The regular Mike surface never hides the removal toast by its own marker.
    expect(appCss()).not.toMatch(/data-mike-chat-open="true"\] \.toast\.toast-removal/);
    // No generic toast rule may hide every toast.
    expect(appCss()).not.toMatch(/(^|\n)(html\.kb-open|body:has\([^)]*\)) \.toast \{/);
  });
});
