import { beforeEach, describe, expect, it } from "vitest";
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
import { MIKE_FLECKS, MIKE_FLECK_FIRST_MS, MIKE_FLECK_LIFE_MS, MIKE_FLECK_STEP_MS, fleckDelay } from "../src/components/motion/motionModel";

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
  it("keeps the two legs in separate groups with a hip pivot", () => {
    const { host, unmount } = renderInto(createElement(MikeMascot));
    const left = host.querySelector('[data-mike-part="left-leg"]');
    const right = host.querySelector('[data-mike-part="right-leg"]');
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect((left as HTMLElement).getAttribute("style")).toContain(`${MIKE_LEFT_HIP.x}px ${MIKE_LEFT_HIP.y}px`);
    expect((right as HTMLElement).getAttribute("style")).toContain(`${MIKE_RIGHT_HIP.x}px ${MIKE_RIGHT_HIP.y}px`);
    // Each leg carries its own path and its own shoe.
    expect(left!.querySelectorAll("path").length).toBeGreaterThanOrEqual(2);
    expect(right!.querySelectorAll("path").length).toBeGreaterThanOrEqual(2);
    // The legs are behind the body.
    const legs = host.querySelector('[data-mike-part="legs"]')!;
    const body = host.querySelector('[data-mike-part="body"]')!;
    expect(legs.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
  });

  it("keeps the motion groups and the expression controls", () => {
    const { host, unmount } = renderInto(createElement(MikeMascot, { blink: 1, mouthOpen: 0, lookX: 4, glasses: false }));
    for (const part of ["travel", "bob", "bounce", "lean", "legs", "left-arm", "right-arm", "sprout", "eyes", "mouth"]) {
      expect(host.querySelector(`[data-mike-part="${part}"]`), part).not.toBeNull();
    }
    // A closed mouth is a stroke, not a filled shape.
    const mouth = host.querySelector('[data-mike-part="mouth"] path')!;
    expect(mouth.getAttribute("fill")).toBe("none");
    // The glasses can be turned off.
    expect(host.querySelector('[data-mike-part="glasses"]')).toBeNull();
    unmount();
  });

  it("scopes its ids so two instances never collide", () => {
    const { host, unmount } = renderInto(
      createElement("div", null, createElement(MikeMascot, { key: "a" }), createElement(MikeMascot, { key: "b" })),
    );
    expect(host.querySelectorAll("svg").length).toBe(2);
    const ids = Array.from(host.querySelectorAll("[id]")).map((el) => el.getAttribute("id"));
    expect(new Set(ids).size).toBe(ids.length);
    unmount();
  });
});

describe("the stage", () => {
  it("shows the halo and the character, and the flecks only for a celebration", () => {
    const { host, root, unmount } = renderInto(createElement(MikeStage, { size: "welcome", pose: "walk" }));
    expect(host.querySelector('[data-mike-part="halo"]')).not.toBeNull();
    expect(host.querySelector('[data-mike-part="figure"]')).not.toBeNull();
    expect(host.querySelectorAll(".mike-fleck")).toHaveLength(0);
    expect(host.querySelector("svg")!.getAttribute("data-mike-pose")).toBe("walk");
    act(() => root.render(createElement(MikeStage, { size: "success", pose: "celebrate" })));
    expect(host.querySelectorAll(".mike-fleck")).toHaveLength(6);
    expect(host.querySelector("svg")!.getAttribute("data-mike-pose")).toBe("celebrate");
    unmount();
  });
});

describe("the celebration flecks", () => {
  it("staggers from 30 ms and is gone by 750 ms", () => {
    expect(MIKE_FLECKS).toHaveLength(6);
    expect(MIKE_FLECKS.map((f) => f.delay)).toEqual([
      30, 48, 66, 84, 102, 120,
    ]);
    expect(fleckDelay(0)).toBe(MIKE_FLECK_FIRST_MS);
    expect(fleckDelay(1) - fleckDelay(0)).toBe(MIKE_FLECK_STEP_MS);
    // The last fleck finishes 120 ms after the first one started.
    expect(MIKE_FLECK_FIRST_MS + 5 * MIKE_FLECK_STEP_MS + MIKE_FLECK_LIFE_MS).toBe(750);
  });

  it("uses the three paper colours of the design", () => {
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

describe("the body pivot", () => {
  it("is the point the authored body scale uses", () => {
    expect(MIKE_BODY_PIVOT).toEqual({ x: 250, y: 275 });
  });
});
