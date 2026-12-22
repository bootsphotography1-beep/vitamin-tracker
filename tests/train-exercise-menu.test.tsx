// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExerciseMenu, type ExerciseMenuAction } from "../src/components/train/ExerciseMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let anchor: HTMLButtonElement | null = null;

beforeEach(() => {
  anchor = document.createElement("button");
  anchor.textContent = "...";
  document.body.appendChild(anchor);
  // happy-dom returns zeros from getBoundingClientRect; stub a realistic rect.
  anchor.getBoundingClientRect = () => ({
    top: 300, right: 340, bottom: 340, left: 300, width: 40, height: 40, x: 300, y: 300,
    toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  anchor?.remove();
  root = null;
  host = null;
  anchor = null;
});

function makeActions(overrides: Partial<ExerciseMenuAction>[] = []): ExerciseMenuAction[] {
  const base: ExerciseMenuAction[] = [
    { id: "detail", label: "How to and history", icon: "info", run: vi.fn() },
    { id: "swap", label: "Swap exercise", icon: "swap", run: vi.fn() },
    { id: "pain", label: "This hurt", icon: "hurt", danger: true, run: vi.fn() },
  ];
  return base.map((a, i) => ({ ...a, ...overrides[i] }));
}

interface HarnessHandle {
  setOpen: (v: boolean) => void;
  setActions: (a: readonly ExerciseMenuAction[]) => void;
  onClose: ReturnType<typeof vi.fn>;
  actions: ExerciseMenuAction[];
}

function renderHarness(initialOpen = true, initialActions?: readonly ExerciseMenuAction[]) {
  const actions = initialActions ?? makeActions();
  const onClose = vi.fn();
  const handle: HarnessHandle = {
    setOpen: () => {},
    setActions: () => {},
    onClose,
    actions: actions as ExerciseMenuAction[],
  };

  function Harness() {
    const [open, setOpen] = useState(initialOpen);
    const [acts, setActs] = useState<readonly ExerciseMenuAction[]>(actions);
    handle.setOpen = setOpen;
    handle.setActions = setActs;
    return createElement(ExerciseMenu, {
      open,
      anchor,
      label: "Bench Press",
      actions: acts,
      onClose: () => {
        onClose();
        setOpen(false);
      },
    });
  }

  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(Harness));
  });
  return handle;
}

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

const menu = () => document.querySelector("[data-testid='exercise-menu']");
const panel = () => document.querySelector("[role='menu']");
const items = () => [...document.querySelectorAll("[role='menuitem']")];
const scrim = () => document.querySelector("[data-testid='exercise-menu-scrim']");

function tap(el: Element) {
  act(() => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function key(el: Element, k: string) {
  act(() => {
    el.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
}

describe("ExerciseMenu", () => {
  it("renders items in order with menu and menuitem roles", async () => {
    renderHarness(true);
    await settle(300);
    expect(menu()?.getAttribute("data-state")).toBe("open");
    expect(panel()?.getAttribute("aria-label")).toBe("Bench Press");
    const els = items();
    expect(els).toHaveLength(3);
    expect(els.map(e => e.textContent)).toEqual(["How to and history", "Swap exercise", "This hurt"]);
    expect(els.map(e => e.getAttribute("data-testid"))).toEqual([
      "exercise-menu-detail",
      "exercise-menu-swap",
      "exercise-menu-pain",
    ]);
    expect(els.every(e => e.getAttribute("type") === "button")).toBe(true);
  });

  it("choosing an item runs the action once and closes", async () => {
    const h = renderHarness(true);
    await settle(300);
    tap(document.querySelector("[data-testid='exercise-menu-swap']")!);
    expect(h.actions[1].run).toHaveBeenCalledTimes(1);
    expect(h.onClose).toHaveBeenCalledTimes(1);
    expect(menu()?.getAttribute("data-state")).toBe("closing");
  });

  it("scrim tap closes without running any action", async () => {
    const h = renderHarness(true);
    await settle(300);
    tap(scrim()!);
    expect(h.onClose).toHaveBeenCalledTimes(1);
    h.actions.forEach(a => expect(a.run).not.toHaveBeenCalled());
    expect(menu()?.getAttribute("data-state")).toBe("closing");
  });

  it("Escape closes without running any action", async () => {
    const h = renderHarness(true);
    await settle(300);
    key(panel()!, "Escape");
    expect(h.onClose).toHaveBeenCalledTimes(1);
    h.actions.forEach(a => expect(a.run).not.toHaveBeenCalled());
  });

  it("a double tap during closing runs only one action", async () => {
    const h = renderHarness(true);
    await settle(300);
    const swap = document.querySelector("[data-testid='exercise-menu-swap']")!;
    tap(swap);
    // First tap triggers close; second tap during closing is ignored.
    tap(swap);
    expect(h.actions[1].run).toHaveBeenCalledTimes(1);
  });

  it("focus goes to the first item on open and returns to the anchor on dismiss", async () => {
    const h = renderHarness(true);
    await settle(300);
    expect(document.activeElement).toBe(document.querySelector("[data-testid='exercise-menu-detail']"));
    tap(scrim()!);
    expect(h.onClose).toHaveBeenCalledTimes(1);
    // After the closing timer elapses, focus returns to the anchor.
    await settle(500);
    expect(document.activeElement).toBe(anchor);
  });

  it("unmounts after the closing motion finishes", async () => {
    const h = renderHarness(true);
    await settle(300);
    expect(menu()).not.toBeNull();
    tap(scrim()!);
    expect(h.onClose).toHaveBeenCalledTimes(1);
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    await settle(500);
    expect(menu()).toBeNull();
  });

  it("keeps its content while closing even when actions change to []", async () => {
    const h = renderHarness(true);
    await settle(300);
    // Parent closes the menu and simultaneously empties the actions.
    act(() => {
      h.setActions([]);
      h.setOpen(false);
    });
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    // Content is snapshotted: still shows all three items.
    expect(items()).toHaveLength(3);
    expect(panel()?.getAttribute("aria-label")).toBe("Bench Press");
    await settle(500);
    expect(menu()).toBeNull();
  });

  it("arrow keys navigate items with wrap-around", async () => {
    renderHarness(true);
    await settle(300);
    const first = document.querySelector("[data-testid='exercise-menu-detail']")!;
    expect(document.activeElement).toBe(first);
    key(panel()!, "ArrowDown");
    expect(document.activeElement).toBe(document.querySelector("[data-testid='exercise-menu-swap']"));
    key(panel()!, "ArrowDown");
    expect(document.activeElement).toBe(document.querySelector("[data-testid='exercise-menu-pain']"));
    // Wraps to the first.
    key(panel()!, "ArrowDown");
    expect(document.activeElement).toBe(first);
    // ArrowUp from first wraps to last.
    key(panel()!, "ArrowUp");
    expect(document.activeElement).toBe(document.querySelector("[data-testid='exercise-menu-pain']"));
    // Home / End jump to the ends.
    key(panel()!, "Home");
    expect(document.activeElement).toBe(first);
    key(panel()!, "End");
    expect(document.activeElement).toBe(document.querySelector("[data-testid='exercise-menu-pain']"));
  });

  it("renders nothing when closed", async () => {
    renderHarness(false);
    await settle(300);
    expect(menu()).toBeNull();
  });
});
