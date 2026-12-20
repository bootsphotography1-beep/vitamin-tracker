// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialTraining, byId, type Training } from "../src/lib/train/workout";
import type { Exercise, LoggedSet, WorkoutSession } from "../src/lib/train/types";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training; setData: (u: Training | ((o: Training) => Training)) => void;
  show: (p: string) => void; page: null; today: string; coaching: boolean;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { ExercisePicker, HowTo } from "../src/components/train/Exercises";

type PickerProps = Parameters<typeof ExercisePicker>[0];

const TODAY = "2026-12-15";

let setSeq = 0;
function makeSet(overrides: Partial<LoggedSet> = {}): LoggedSet {
  setSeq++;
  return {
    id: `set-${setSeq}`, kind: "working", load: { amount: 80, unit: "kg" },
    reps: 8, completedAt: "2026-12-10T10:00:00", ...overrides,
  };
}

function makeSession(options: {
  id: string; date: string; exerciseId?: string; pain?: boolean; deletedAt?: string | null;
}): WorkoutSession {
  return {
    id: options.id,
    startedAt: `${options.date}T09:00:00`,
    endedAt: `${options.date}T10:00:00`,
    date: options.date,
    exercises: [{
      exerciseId: options.exerciseId ?? "leg-press",
      sets: [makeSet({ pain: options.pain })],
    }],
    deload: false,
    updatedAt: `${options.date}T10:00:00`,
    editVersion: 1,
    deletedAt: options.deletedAt ?? null,
  };
}

interface View {
  host: HTMLElement;
  unmount: () => void;
}

function mount(node: React.ReactElement): View {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => { root.render(node); });
  return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

function renderPicker(props: PickerProps, options: {
  sessions?: WorkoutSession[];
  onSheetKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
} = {}): View {
  const base = initialTraining();
  function Harness() {
    const [data, setData] = useState<Training>({
      ...base,
      sessions: options.sessions ?? [],
      settings: { ...base.settings, unit: "kg" },
    });
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: vi.fn(),
      page: null,
      today: TODAY,
      coaching: false,
    };
    return <UndoToastProvider>
      <div onKeyDown={options.onSheetKeyDown}><ExercisePicker {...props} /></div>
    </UndoToastProvider>;
  }
  return mount(<Harness />);
}

function renderHowTo(exercise: Exercise, options: { sessions?: WorkoutSession[] } = {}): View {
  const base = initialTraining();
  training.current = {
    data: { ...base, sessions: options.sessions ?? [], settings: { ...base.settings, unit: "kg" } },
    setData: vi.fn(),
    show: vi.fn(),
    page: null,
    today: TODAY,
    coaching: false,
  };
  return mount(<HowTo exercise={exercise} />);
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

function key(target: Element, keyName: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }));
  });
}

function pointerDown(target: Element) {
  act(() => { target.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true })); });
}

const trigger = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const menu = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLElement>(`.tr-menu[aria-label="${label}"]`);
const menuItems = (host: HTMLElement, label: string) =>
  [...(menu(host, label)?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
const rowByName = (host: HTMLElement, name: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

function stubReducedMotion(matches: boolean): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = original; };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("FilterMenu keyboard, dismiss and focus", () => {
  it("Escape closes the menu, leaves the sheet open and returns focus to the trigger", async () => {
    const onSheetKeyDown = vi.fn();
    const onClose = vi.fn();
    const view = renderPicker({ confirmAdd: vi.fn(), onClose }, { onSheetKeyDown });
    try {
      await flush();
      const muscles = trigger(view.host, "Muscles")!;
      act(() => { muscles.click(); });
      await flush();
      expect(menu(view.host, "Muscles")?.dataset.state).toBe("open");
      // Opening moved focus to the checked item ("All muscles").
      const items = menuItems(view.host, "Muscles");
      expect(document.activeElement).toBe(items[0]);

      key(document.activeElement!, "Escape");
      await flush();
      // The sheet around the picker never saw the Escape.
      expect(onSheetKeyDown).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(muscles.getAttribute("aria-expanded")).toBe("false");
      // The closing menu stays mounted for its exit, then unmounts.
      expect(menu(view.host, "Muscles")?.dataset.state).toBe("closed");
      expect(document.activeElement).toBe(muscles);
      await flush(200);
      expect(menu(view.host, "Muscles")).toBeNull();
    } finally { view.unmount(); }
  });

  it("Arrow keys, Home and End move through the items, and Tab closes the menu", async () => {
    const view = renderPicker({ confirmAdd: vi.fn() });
    try {
      await flush();
      act(() => { trigger(view.host, "Muscles")!.click(); });
      await flush();
      const items = menuItems(view.host, "Muscles");
      expect(items.length).toBeGreaterThan(2);
      expect(document.activeElement).toBe(items[0]);

      key(document.activeElement!, "ArrowDown");
      expect(document.activeElement).toBe(items[1]);
      key(document.activeElement!, "ArrowUp");
      expect(document.activeElement).toBe(items[0]);
      // ArrowUp on the first item wraps to the last.
      key(document.activeElement!, "ArrowUp");
      expect(document.activeElement).toBe(items[items.length - 1]);
      key(document.activeElement!, "Home");
      expect(document.activeElement).toBe(items[0]);
      key(document.activeElement!, "End");
      expect(document.activeElement).toBe(items[items.length - 1]);

      key(document.activeElement!, "Tab");
      await flush();
      expect(trigger(view.host, "Muscles")!.getAttribute("aria-expanded")).toBe("false");
    } finally { view.unmount(); }
  });

  it("a press outside the menu dismisses it without closing the picker", async () => {
    const onClose = vi.fn();
    const view = renderPicker({ confirmAdd: vi.fn(), onClose });
    try {
      await flush();
      act(() => { trigger(view.host, "Muscles")!.click(); });
      await flush();
      expect(menu(view.host, "Muscles")?.dataset.state).toBe("open");

      const search = view.host.querySelector<HTMLInputElement>('input[aria-label="Search exercises"]')!;
      pointerDown(search);
      await flush();
      expect(trigger(view.host, "Muscles")!.getAttribute("aria-expanded")).toBe("false");
      expect(onClose).not.toHaveBeenCalled();
      // The picker itself is untouched and the press was not swallowed.
      expect(view.host.querySelector('input[aria-label="Search exercises"]')).toBe(search);
      await flush(200);
      expect(menu(view.host, "Muscles")).toBeNull();
    } finally { view.unmount(); }
  });

  it("a press on the other filter trigger switches menus instead of being swallowed", async () => {
    const view = renderPicker({ confirmAdd: vi.fn() });
    try {
      await flush();
      act(() => { trigger(view.host, "Muscles")!.click(); });
      await flush();
      expect(menu(view.host, "Muscles")?.dataset.state).toBe("open");

      const gear = trigger(view.host, "Equipment")!;
      pointerDown(gear);
      act(() => { gear.click(); });
      await flush();
      expect(gear.getAttribute("aria-expanded")).toBe("true");
      expect(menu(view.host, "Equipment")?.dataset.state).toBe("open");
      // The first menu is closing, not stuck open.
      expect(menu(view.host, "Muscles")?.dataset.state).toBe("closed");
    } finally { view.unmount(); }
  });

  it("picking an item returns focus to the trigger", async () => {
    const view = renderPicker({ confirmAdd: vi.fn() });
    try {
      await flush();
      const muscles = trigger(view.host, "Muscles")!;
      act(() => { muscles.click(); });
      await flush();
      const quads = menuItems(view.host, "Muscles").find(b => b.textContent === "Quads")!;
      // A press inside the menu does not dismiss it early.
      pointerDown(quads);
      act(() => { quads.click(); });
      await flush();
      expect(muscles.textContent).toBe("Quads");
      expect(muscles.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(muscles);
    } finally { view.unmount(); }
  });

  it("reopening mid-close turns around on the same mounted menu, then unmounts on exit", async () => {
    const view = renderPicker({ confirmAdd: vi.fn() });
    try {
      await flush();
      const muscles = trigger(view.host, "Muscles")!;
      act(() => { muscles.click(); });
      await flush();
      const menuEl = menu(view.host, "Muscles")!;
      expect(menuEl.dataset.state).toBe("open");

      act(() => { muscles.click(); });
      await flush();
      expect(menu(view.host, "Muscles")?.dataset.state).toBe("closed");

      // Reopen before the exit finishes: same node, straight back to open.
      act(() => { muscles.click(); });
      await flush();
      expect(menu(view.host, "Muscles")).toBe(menuEl);
      expect(menuEl.dataset.state).toBe("open");

      act(() => { muscles.click(); });
      await flush(200);
      expect(menu(view.host, "Muscles")).toBeNull();
    } finally { view.unmount(); }
  });
});

describe("deleted sessions stay out of suggestions and history", () => {
  it("HowTo history skips deleted sessions", () => {
    const exercise = byId.get("leg-press")!;
    const view = renderHowTo(exercise, {
      sessions: [
        makeSession({ id: "live", date: "2026-12-10" }),
        makeSession({ id: "deleted", date: "2026-12-11", deletedAt: "2026-12-12T09:00:00" }),
      ],
    });
    try {
      expect(view.host.textContent).toContain("2026-12-10");
      expect(view.host.textContent).not.toContain("2026-12-11");
      expect(view.host.querySelectorAll(".tr-detail")).toHaveLength(1);
    } finally { view.unmount(); }
  });

  it("HowTo shows the first-session note when every session is deleted", () => {
    const exercise = byId.get("leg-press")!;
    const view = renderHowTo(exercise, {
      sessions: [makeSession({ id: "deleted", date: "2026-12-11", deletedAt: "2026-12-12T09:00:00" })],
    });
    try {
      expect(view.host.textContent).toContain("Your first session will appear here.");
      expect(view.host.querySelectorAll(".tr-detail")).toHaveLength(0);
    } finally { view.unmount(); }
  });

  it("painful suggestions skip deleted sessions", async () => {
    const painSession = (deletedAt: string | null) =>
      [makeSession({ id: "pain", date: "2026-12-10", pain: true, deletedAt })];

    const live = renderPicker({ choose: vi.fn() }, { sessions: painSession(null) });
    try {
      await flush();
      expect(rowByName(live.host, "Leg press")).toBeNull();
    } finally { live.unmount(); }

    const deleted = renderPicker({ choose: vi.fn() }, { sessions: painSession("2026-12-12T09:00:00") });
    try {
      await flush();
      expect(rowByName(deleted.host, "Leg press")).toBeTruthy();
    } finally { deleted.unmount(); }
  });
});

describe("HowTo video honors reduced motion", () => {
  const mediaExercise = (): Exercise => ({
    ...byId.get("leg-press")!,
    media: {
      clip: "coach/media/leg-press.mp4",
      poster: "coach/media/leg-press.jpg",
      licence: "test-licence",
      vendorId: "test-vendor",
    },
  });

  it("autoplays and loops normally, and holds still with reduced motion", () => {
    let restore = stubReducedMotion(false);
    const normal = renderHowTo(mediaExercise());
    try {
      const video = normal.host.querySelector("video")!;
      expect(video.hasAttribute("autoplay")).toBe(true);
      expect(video.hasAttribute("loop")).toBe(true);
      expect(video.hasAttribute("controls")).toBe(false);
    } finally { normal.unmount(); restore(); }

    restore = stubReducedMotion(true);
    const reduced = renderHowTo(mediaExercise());
    try {
      const video = reduced.host.querySelector("video")!;
      expect(video.hasAttribute("autoplay")).toBe(false);
      expect(video.hasAttribute("loop")).toBe(false);
      // Still playable on demand.
      expect(video.hasAttribute("controls")).toBe(true);
    } finally { reduced.unmount(); restore(); }
  });
});
