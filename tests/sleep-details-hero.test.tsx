// @vitest-environment happy-dom
/* Sleep Details "Layered night": the badge and both In Bed wordings, the one scrub line, and the states. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SleepAnalysisScreen } from "../src/components/SleepAnalysisScreen";
import { clockLabel, type SleepNightData, type SleepSegmentStage } from "../src/lib/sleepAnalysis";
import { FIXTURE_DATE, FIXTURE_FULL, FIXTURE_FULL_EXPECTED as X } from "./fixtures/sleepAnalysisFixtures";

const tick = vi.fn();
vi.mock("../src/lib/haptics", async (original) => ({
  ...(await original<typeof import("../src/lib/haptics")>()),
  createHapticTicker: () => ({ tick, reset: () => undefined }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  tick.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

function show(night: SleepNightData) {
  act(() => root.render(
    <SleepAnalysisScreen date={FIXTURE_DATE} today={FIXTURE_DATE} onBack={() => {}} onChangeNight={() => {}} nights={{ [FIXTURE_DATE]: night }} />,
  ));
}

const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (id: string) => q(id)?.textContent;
const readout = () => [text("sa-readout-time"), text("sa-readout-stage"), text("sa-readout-bpm")];
const HOUR = 3_600_000;
const start = new Date(2026, 11, 4, 23, 0).getTime();
const night = (parts: [SleepSegmentStage, number][], over: Partial<SleepNightData> = {}): SleepNightData => {
  let at = start;
  const segments = parts.map(([stage, hours]) => ({ stage, startMs: at, endMs: (at += hours * HOUR) }));
  return { connected: true, stages: { status: "ready", segments }, heartRate: { status: "empty" }, ...over };
};

describe("effectiveness", () => {
  it("unfolds from the badge", () => {
    show(FIXTURE_FULL);
    const badge = q("sa-badge")!;
    expect(badge.getAttribute("aria-expanded")).toBe("false");
    expect(q("sa-why")!.hasAttribute("inert")).toBe(true);
    act(() => badge.click());
    expect(badge.getAttribute("aria-expanded")).toBe("true");
    expect(q("sa-why")!.hasAttribute("inert")).toBe(false);
    expect(badge.getAttribute("aria-controls")).toBe(q("sa-why")!.id);
    expect(text("sa-why")).toContain("Good is 85% or more, Fair 75–84%, Low under 75%.");
  });

  it("says so when there is no In Bed record", () => {
    show(night([["core", 3], ["awake", 1], ["rem", 1]]));
    expect(text("sa-badge")).toContain("80% Fair");
    expect(text("sa-why")).toContain("4h\u00a000m asleep of 5h\u00a000m from first to last sleep stage. Apple Health has no In Bed record for this night.");
  });

  it("uses the In Bed record", () => {
    const n = night([["core", 4]]);
    n.stages.inBed = [{ startMs: start - 2 * HOUR, endMs: start + 4 * HOUR }];
    show(n);
    expect(text("sa-badge")).toContain("67% Low");
    expect(text("sa-why")).toContain("4h\u00a000m asleep of 6h\u00a000m in bed.");
    expect(text("sa-why")).not.toContain("no In Bed record");
  });
});

describe("one scrub across stages and heart rate", () => {
  const pointer = (type: string, clientX: number, clientY = 100, pointerType = "touch") =>
    act(() => { q("sa-surface")!.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY, pointerId: 1, pointerType })); });
  const key = (name: string) => act(() => { q("sa-surface")!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });

  it("starts on the lowest reading and moves time, stage and bpm together", () => {
    show(FIXTURE_FULL);
    expect(readout()).toEqual([clockLabel(X.lowest.ms), "Deep", "52 bpm"]);
    key("Home");
    expect(readout()).toEqual([clockLabel(X.startMs), "Awake", "68 bpm"]);
    key("End");
    expect(readout()[0]).toBe(clockLabel(X.endMs));
    expect(readout()[1]).toBe("Awake");
    key("ArrowLeft");
    expect(readout()[0]).toBe(clockLabel(X.endMs - 5 * 60_000));
    const slider = q("sa-surface")!;
    expect(slider.getAttribute("role")).toBe("slider");
    expect(slider.getAttribute("aria-valuetext")).toContain(`${clockLabel(X.endMs - 5 * 60_000)} · Awake`);
    const lines = [...host.querySelectorAll(".sa-scrub-line")].map((l) => l.getAttribute("x1"));
    expect(lines).toHaveLength(5); // four lanes and the chart
    expect(new Set(lines).size).toBe(1);
  });

  it("a sideways finger scrubs; a vertical one leaves the line for the scroll; a tap moves it", () => {
    show(FIXTURE_FULL);
    const before = readout();
    pointer("pointerdown", 20);
    expect(readout()).toEqual(before);
    pointer("pointermove", 22, 140);
    pointer("pointercancel", 22, 140);
    expect(readout()).toEqual(before);

    pointer("pointerdown", 100);
    pointer("pointermove", 20);
    expect(readout()).not.toEqual(before);
    expect(readout()[0]).not.toBe(before[0]);
    pointer("pointerup", 20);

    const dragged = readout();
    pointer("pointerdown", 200);
    pointer("pointerup", 200);
    expect(readout()).not.toEqual(dragged);
  });

  it("ticks only when the stage changes", () => {
    show(FIXTURE_FULL); // 03:10, deep from 02:40 to 03:40
    key("ArrowRight");
    key("ArrowRight");
    expect(tick).not.toHaveBeenCalled();
    key("PageUp"); // into core
    expect(tick).toHaveBeenCalledTimes(1);
  });
});

describe("states", () => {
  it("shows the stages at once while the heart rate is read, holding its place", () => {
    show({ ...FIXTURE_FULL, heartRate: { status: "unavailable" }, heartRatePending: true });
    expect(q("sa-hr-card")!.getAttribute("aria-busy")).toBe("true");
    expect(q("sa-hr-card")!.querySelector("svg")!.getAttribute("height")).toBe("132");
    expect(q("sa-lane-deep")).not.toBeNull();
    expect(text("sa-readout-bpm")).toBe("–");
    expect(text("sa-lowest")).toBe("Lowest heart rate–");
    expect(q("sa-no-hr-note")).toBeNull();
    show(FIXTURE_FULL);
    expect(q("sa-hr-card")!.querySelector("svg")!.getAttribute("height")).toBe("132");
    expect(text("sa-readout-bpm")).toBe("52 bpm");
  });

  it("says heart rate is not shared", () => {
    show({ ...FIXTURE_FULL, heartRate: { status: "denied" } });
    expect(text("sa-hr-denied-note")).toBe("Heart rate isn’t shared with Mike. You can allow it in Apple Health settings.");
    expect(q("sa-hr-line")).toBeNull();
    expect(q("sa-lowest")).toBeNull();
    expect(text("sa-lane-deep")).not.toContain("avg");
  });

  it("draws unstaged sleep as one lane, never four empty ones", () => {
    show(night([["unspecified", 3], ["awake", 0.5], ["unspecified", 4]]));
    expect([...host.querySelectorAll(".sa-lane-head b")].map((b) => b.textContent)).toEqual(["Awake", "Asleep"]);
    expect(text("sa-unstaged-note")).toBe("Your sleep source didn’t report stages for this night.");
    expect(text("sa-readout-stage")).toBe("Asleep");
    expect(q("sa-rem-cycles")).toBeNull();
  });

  it("keeps unstaged time beside staged sleep in its own lane", () => {
    show(night([["core", 3], ["unspecified", 1]]));
    expect(text("sa-lane-unspecified")).toBe("Unstaged 1h 00m · 25%");
  });

  it("leaves gaps in the heart rate, and dashes where a stage has none", () => {
    show(night([["core", 3], ["deep", 3]], {
      heartRate: { status: "ok", samples: [0.1, 0.2, 2, 2.1].map((h) => ({ tMs: start + h * HOUR, bpm: 55 })) },
    }));
    expect(host.querySelectorAll(".sa-hr")).toHaveLength(2);
    expect(text("sa-lane-deep")).toContain("–");
    expect(text("sa-resting")).toBe("Resting (Apple Health)–");
  });

  it("keeps a very short segment visible inside the plot", () => {
    show(night([["core", 4], ["awake", 1 / 3600]]));
    const bar = q("sa-lane-awake")!.querySelector("rect")!;
    expect(Number(bar.getAttribute("width"))).toBeGreaterThanOrEqual(3);
    expect(Number(bar.getAttribute("x")) + Number(bar.getAttribute("width"))).toBeLessThanOrEqual(290);
  });
});
