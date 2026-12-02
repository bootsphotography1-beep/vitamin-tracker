import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AppStateProvider,
  initialAppState,
  logRewardId,
  reducer,
  rewardMatches,
  useAppState,
  type AppState,
} from "../src/state/AppStateContext";
import { useFirstMeal } from "../src/state/useFirstMeal";
import { STORAGE_KEY, loadState, type DiaryEntry } from "../src/lib/storage";
import { MikeMascot, MIKE_BODY_PIVOT, MIKE_LEFT_HIP, MIKE_RIGHT_HIP } from "../src/components/motion/MikeMascot";
import { MikeStage } from "../src/components/motion/MikeStage";
import { MIKE_FLECKS, type MikePose } from "../src/components/motion/motionModel";
import { useMascotMood } from "../src/components/motion/useMascotMood";

/* Mike's motion (docs/design/mike-motion/README.md).
 *
 *  Two contracts are pinned here:
 *
 *  1. The shared save signal. `AppState.logReward` is transient, it is set
 *     ONLY by a confirmed durable save, it carries the committed entry ids,
 *     and Undo (or any action that invalidates those rows) withdraws it. It
 *     is never persisted, so a reload starts empty.
 *
 *  2. The editable artwork. The mascot keeps the owner's paths and pose
 *     controls, the two legs are separately animatable groups with hip
 *     pivots, and the celebration flecks follow the Figma stagger. */

const TODAY = "2026-11-18";
const OATS = "usda-173904";
const RICE = "usda-169704";

function entry(id: string, over: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id,
    date: TODAY,
    foodId: OATS,
    grams: 40,
    name: "Rolled oats, dry",
    meal: "breakfast",
    addedAt: 1,
    ...over,
  };
}

/** Render a node into a detached container with React's act() enabled. */
function renderInto(node: ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      environment.IS_REACT_ACT_ENVIRONMENT = previous;
    },
  };
}

/* ------------------------------------------------------------------ */
/* the shared save signal                                              */
/* ------------------------------------------------------------------ */

describe("the save signal", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("is empty on a fresh launch and never persisted", () => {
    const state = initialAppState();
    expect(state.logReward).toBeNull();
    reducer(state, { type: "saveEntry", entry: entry("e-1") });
    // The stored payload carries no reward: a reload starts empty.
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect("logReward" in raw).toBe(false);
    expect(loadState().state.logReward ?? null).toBeNull();
  });

  it("a single save raises a regular reward with the committed entry id", () => {
    const next = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1") });
    expect(next.logReward).toEqual({ id: logRewardId(["e-1"]), kind: "regular", entryIds: ["e-1"] });
    expect(next.logReward!.entryIds).toEqual(["e-1"]);
  });

  it("a batch save raises one reward with every committed entry id", () => {
    const next = reducer(initialAppState(), {
      type: "saveEntries",
      entries: [entry("e-1", { addedAt: 1 }), entry("e-2", { addedAt: 2 })],
    });
    expect(next.logReward!.kind).toBe("regular");
    expect(next.logReward!.entryIds).toEqual(["e-1", "e-2"]);
  });

  it("the onboarding commit raises a first-meal reward", () => {
    const next = reducer(initialAppState(), {
      type: "firstMealSync",
      firstMeal: null,
      addEntries: [entry("fm-1", { addedAt: 1 }), entry("fm-2", { addedAt: 2 })],
    });
    expect(next.logReward!.kind).toBe("first-meal");
    expect(next.logReward!.entryIds).toEqual(["fm-1", "fm-2"]);
  });

  it("a failed write raises nothing and keeps the diary untouched", () => {
    const store = window.localStorage;
    const original = store.setItem.bind(store);
    (store as unknown as { setItem: (k: string, v: string) => void }).setItem = () => {
      throw new DOMException("Test storage failure", "QuotaExceededError");
    };
    try {
      const next = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1") });
      expect(next.logReward).toBeNull();
      expect(next.diary).toHaveLength(0);
      expect(next.toast?.kind).toBe("error");
    } finally {
      (store as unknown as { setItem: (k: string, v: string) => void }).setItem = original;
    }
  });

  it("Undo withdraws the reward and the rows it named", () => {
    const saved = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1") });
    const undone = reducer(saved, { type: "undoLastLog" });
    expect(undone.logReward).toBeNull();
    expect(undone.diary).toHaveLength(0);
  });

  it("an Undo tied to an older save cannot undo a newer one", () => {
    const initial = initialAppState();
    const first = reducer(initial, { type: "saveEntry", entry: entry("e-1", { date: initial.selectedDate }) });
    const second = reducer(first, { type: "saveEntry", entry: entry("e-2", { date: initial.selectedDate }) });
    expect(reducer(second, { type: "undoLastLog", eventId: first.logReward!.id })).toBe(second);
    const undone = reducer(second, { type: "undoLastLog", eventId: second.logReward!.id });
    expect(undone.diary.map((row) => row.id)).toEqual(["e-1"]);
  });

  it("undoing the onboarding batch withdraws the reward", () => {
    const saved = reducer(initialAppState(), {
      type: "firstMealSync",
      firstMeal: null,
      addEntries: [entry("fm-1")],
    });
    const undone = reducer(saved, { type: "firstMealSync", firstMeal: null, removeEntryIds: ["fm-1"] });
    expect(undone.logReward).toBeNull();
  });

  it("removing a logged row withdraws the reward: an edit is not a celebration", () => {
    const saved = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1") });
    expect(reducer(saved, { type: "removeEntry", entryId: "e-1" }).logReward).toBeNull();
  });

  it("editing a logged row raises nothing: a correction is not a new save", () => {
    const saved = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1") });
    const rewardId = saved.logReward!.id;
    const edited = reducer(saved, {
      type: "saveEntry",
      entry: entry("e-1", { grams: 90 }),
    });
    // The row is updated, and the signal still describes the save that
    // CREATED the row: a correction never raises a second one.
    expect(edited.diary).toHaveLength(1);
    expect(edited.diary[0].grams).toBe(90);
    expect(edited.logReward!.id).toBe(rewardId);
  });

  it("sample data never carries a reward", () => {
    const saved = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1") });
    expect(reducer(saved, { type: "loadDemo", entries: [entry("demo-1")] }).logReward).toBeNull();
  });

  it("the reward id is stable for the same rows and unique for every new save", () => {
    expect(logRewardId(["a", "b"])).toBe(logRewardId(["b", "a"]));
    expect(logRewardId(["a"])).not.toBe(logRewardId(["b"]));
    expect(logRewardId([])).toBe("");
  });

  it("rewardMatches only accepts the exact rows of the reward", () => {
    const reward = { id: "x", kind: "regular" as const, entryIds: ["a", "b"] };
    expect(rewardMatches(reward, ["a", "b"])).toBe(true);
    expect(rewardMatches(reward, ["a"])).toBe(false);
    expect(rewardMatches(reward, ["a", "c"])).toBe(false);
    expect(rewardMatches(null, ["a"])).toBe(false);
  });

  it("the hook's durable commit raises the reward, and a failed commit does not", () => {
    const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = environment.IS_REACT_ACT_ENVIRONMENT;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement("div"));
    let api: ReturnType<typeof useFirstMeal> | undefined;
    let app: AppState | undefined;
    function Harness() {
      api = useFirstMeal();
      app = useAppState().state;
      return null;
    }
    try {
      act(() => root.render(createElement(StrictMode, null, createElement(AppStateProvider, null, createElement(Harness)))));
      act(() => {
        api!.chooseMealScreen();
        api!.chooseMeal("lunch");
        api!.addRow({
          amount: 85,
          basis: { kind: "grams" },
          food: { foodId: RICE, name: "Brown rice, cooked", per100g: { energy: 123 } },
        });
      });
      act(() => {
        const outcome = api!.commit();
        expect(outcome.ok).toBe(true);
        expect(outcome.replayed).toBe(false);
      });
      // The reward names exactly the committed rows.
      expect(app!.logReward!.kind).toBe("first-meal");
      expect(app!.logReward!.entryIds).toHaveLength(1);
      expect(app!.diary.map((e) => e.id)).toEqual(app!.logReward!.entryIds);

      // A repeated commit is a replay: nothing new is written, and no new
      // reward is raised.
      const rewardId = app!.logReward!.id;
      act(() => {
        const outcome = api!.commit();
        expect(outcome.replayed).toBe(true);
      });
      expect(app!.logReward!.id).toBe(rewardId);

      // Undo withdraws it.
      act(() => expect(api!.undo().ok).toBe(true));
      expect(app!.logReward).toBeNull();
    } finally {
      act(() => root.unmount());
      environment.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  });
});

/* ------------------------------------------------------------------ */
/* the editable artwork                                                */
/* ------------------------------------------------------------------ */

describe("the mascot artwork", () => {
  it("renders the flat Duolingo-style SVG at every size — no 3D studio image or micro pips", () => {
    for (const size of [32, 52, 400]) {
      const { host, unmount } = renderInto(createElement(MikeMascot, { size }));
      expect(host.querySelector("svg.mike-mascot")).not.toBeNull();
      expect(host.querySelector(".mike-mascot-studio-img")).toBeNull();
      expect(host.querySelector(".mike-micro-pip")).toBeNull();
      expect(host.querySelectorAll(".mike-micro-pip")).toHaveLength(0);
      unmount();
    }
  });

  it("paints one M-shaped body that blends the mint and lime theme colours", () => {
    const { host, unmount } = renderInto(createElement(MikeMascot, { size: 400 }));
    const body = host.querySelector('[data-mike-part="body"]');
    expect(body).not.toBeNull();
    const shapes = body!.querySelectorAll('[data-mike-part="body-shape"]');
    expect(shapes).toHaveLength(1);
    const left = body!.querySelector('[data-mike-part="body-left"]');
    const right = body!.querySelector('[data-mike-part="body-right"]');
    expect(left?.getAttribute("stop-color")).toBe("#31DEB6");
    expect(right?.getAttribute("stop-color")).toBe("#AFF36A");
    const gradient = left!.closest("linearGradient")!;
    expect(shapes[0].getAttribute("fill")).toBe(`url(#${gradient.id})`);
    unmount();
  });

  it("paints both legs before the body so the sneakers stay behind the silhouette", () => {
    const { host, unmount } = renderInto(createElement(MikeMascot, { size: 400 }));
    const svg = host.querySelector("svg.mike-mascot")!;
    const order = Array.from(svg.querySelectorAll("[data-mike-part]"));
    const index = (part: string) => order.findIndex((el) => el.getAttribute("data-mike-part") === part);
    expect(index("left-leg")).toBeGreaterThanOrEqual(0);
    expect(index("right-leg")).toBeGreaterThanOrEqual(0);
    expect(index("body")).toBeGreaterThan(index("left-leg"));
    expect(index("body")).toBeGreaterThan(index("right-leg"));
    unmount();
  });

  it("maps every pose and alias to the right mood, keeping the thumbs-up viewBox on stage", () => {
    const poses: Array<[MikePose, string]> = [
      ["walk", "walk"],
      ["smile", "smile"],
      ["thumbs-up", "thumbs-up"],
      ["chill", "chill"],
      ["rest", "smile"],
      ["celebrate", "thumbs-up"],
    ];
    for (const [pose, mood] of poses) {
      const { host, unmount } = renderInto(createElement(MikeMascot, { size: 400, pose }));
      expect(host.querySelector("svg.mike-mascot")?.getAttribute("data-mike-mood")).toBe(mood);
      unmount();
    }
    const { host, unmount } = renderInto(createElement(MikeStage, { size: "success", pose: "celebrate" }));
    expect(host.querySelector("svg.mike-mascot")?.getAttribute("viewBox")).toBe("72 45 440 426");
    unmount();
  });

  it("scopes every SVG id so two instances never collide", () => {
    const { host, unmount } = renderInto(
      createElement("div", null, createElement(MikeMascot, { key: "a", size: 52 }), createElement(MikeMascot, { key: "b", size: 52 })),
    );
    expect(host.querySelectorAll("svg").length).toBe(2);
    const ids = Array.from(host.querySelectorAll("[id]")).map((el) => el.getAttribute("id"));
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    unmount();
  });
});

describe("the master 500-unit pivots", () => {
  it("uses the approved body and hip anchors", () => {
    expect(MIKE_BODY_PIVOT).toEqual({ x: 269, y: 265 });
    expect(MIKE_LEFT_HIP).toEqual({ x: 237, y: 376 });
    expect(MIKE_RIGHT_HIP).toEqual({ x: 301, y: 376 });
  });
});

describe("the stage", () => {
  it("shows the character on the canvas and the flecks for a celebration", () => {
    const { host, root, unmount } = renderInto(createElement(MikeStage, { size: "welcome", pose: "rest" }));
    expect(host.querySelector('[data-mike-part="halo"]')).toBeNull();
    expect(host.querySelector('[data-mike-part="figure"]')).not.toBeNull();
    expect(host.querySelectorAll(".mike-fleck")).toHaveLength(0);
    expect(host.querySelector(".mike-mascot")!.getAttribute("data-mike-pose")).toBe("rest");
    act(() => root.render(createElement(MikeStage, { size: "success", pose: "celebrate" })));
    expect(host.querySelectorAll(".mike-fleck")).toHaveLength(6);
    expect(host.querySelector(".mike-mascot")!.getAttribute("data-mike-pose")).toBe("celebrate");
    unmount();
  });
});

describe("the celebration flecks", () => {
  it("uses the three paper colours of the design", () => {
    expect(MIKE_FLECKS).toHaveLength(6);
    expect(new Set(MIKE_FLECKS.map((f) => f.color))).toEqual(new Set(["mint", "lime", "coral"]));
  });
});

describe("the reward covers the saved rows", () => {
  it("accepts only the exact rows", () => {
    expect(rewardMatches({ id: "x", kind: "regular", entryIds: ["a", "b"] }, ["a", "b"])).toBe(true);
    expect(rewardMatches({ id: "x", kind: "regular", entryIds: ["a"] }, ["a", "b"])).toBe(false);
    expect(rewardMatches({ id: "x", kind: "regular", entryIds: ["a", "c"] }, ["a", "b"])).toBe(false);
    expect(rewardMatches(null, ["a"])).toBe(false);
  });
});


/* ------------------------------------------------------------------ */
/* the mood director                                                   */
/* ------------------------------------------------------------------ */

describe("useMascotMood", () => {
  let latest: ReturnType<typeof useMascotMood> | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    latest = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function MoodHarness({ logRewardId }: { logRewardId: string | null }) {
    latest = useMascotMood({ logRewardId, scroller: null, active: true });
    return null;
  }

  it("starts in the resting smile", () => {
    const { unmount } = renderInto(createElement(MoodHarness, { logRewardId: null }));
    expect(latest!.mood).toBe("smile");
    expect(typeof latest!.reactionKey).toBe("number");
    unmount();
  });

  it("celebrates a confirmed save for 1800 ms, then returns to smile", () => {
    const { root, unmount } = renderInto(createElement(MoodHarness, { logRewardId: null }));
    act(() => root.render(createElement(MoodHarness, { logRewardId: "reward-1" })));
    expect(latest!.mood).toBe("thumbs-up");
    act(() => vi.advanceTimersByTime(1799));
    expect(latest!.mood).toBe("thumbs-up");
    act(() => vi.advanceTimersByTime(1));
    expect(latest!.mood).toBe("smile");
    unmount();
  });

  it("settles into chill after 12 s of inactivity and wakes on pointerdown", () => {
    const { unmount } = renderInto(createElement(MoodHarness, { logRewardId: null }));
    act(() => vi.advanceTimersByTime(11999));
    expect(latest!.mood).toBe("smile");
    act(() => vi.advanceTimersByTime(1));
    expect(latest!.mood).toBe("chill");
    act(() => {
      document.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(latest!.mood).toBe("smile");
    unmount();
  });
});
