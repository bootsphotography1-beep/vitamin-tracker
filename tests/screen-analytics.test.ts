import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  localTimeProperties,
  onAnalyticsEvent,
  resetAnalyticsForTests,
  type AnalyticsRecord,
} from "../src/lib/analytics";
import {
  pushOverlayScreen,
  resetScreenTrackingForTests,
  setBaseScreen,
  startScreenTracking,
} from "../src/lib/screenTracking";
import { screenNameFor } from "../src/lib/useScreenAnalytics";

let events: AnalyticsRecord[] = [];

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 8, 30));
  localStorage.clear();
  resetAnalyticsForTests();
  resetScreenTrackingForTests();
  events = [];
  onAnalyticsEvent((record) => events.push(record));
  setVisibility("visible");
});

afterEach(() => {
  vi.useRealTimers();
});

const named = (name: string) => events.filter((e) => e.event === name);

describe("local time properties", () => {
  it("adds the person's own hour, weekday and part of day", () => {
    expect(localTimeProperties(new Date(2026, 11, 8, 7, 5))).toMatchObject({
      local_hour: 7, local_weekday: "Tue", local_day_part: "morning", is_weekend: false,
    });
    expect(localTimeProperties(new Date(2026, 11, 12, 23, 0))).toMatchObject({
      local_hour: 23, local_weekday: "Sat", local_day_part: "night", is_weekend: true,
    });
  });

  it("is on every tracked event", () => {
    setBaseScreen("today");
    expect(named("$pageview")[0]!.properties).toMatchObject({ local_hour: 8, local_day_part: "morning" });
  });
});

describe("screen tracking", () => {
  it("sends a pageview per screen and the time spent on the one left", () => {
    setBaseScreen("today");
    vi.advanceTimersByTime(12_000);
    setBaseScreen("charts");
    expect(named("$pageview").map((e) => e.properties.$pathname)).toEqual(["/app/today", "/app/charts"]);
    expect(named("$pageview")[1]!.properties.previous_screen).toBe("today");
    expect(named("screen_exited")[0]!.properties).toMatchObject({ screen: "today", seconds: 12, next_screen: "charts" });
  });

  it("does not repeat a pageview for the same screen", () => {
    setBaseScreen("today");
    setBaseScreen("today");
    expect(named("$pageview")).toHaveLength(1);
  });

  it("an overlay is its own screen and closing it returns to the base", () => {
    setBaseScreen("charts");
    vi.advanceTimersByTime(2_000);
    const close = pushOverlayScreen("charts_macros");
    vi.advanceTimersByTime(30_000);
    close();
    expect(named("$pageview").map((e) => e.properties.screen)).toEqual(["charts", "charts_macros", "charts"]);
    expect(named("screen_exited")[1]!.properties).toMatchObject({ screen: "charts_macros", seconds: 30, next_screen: "charts" });
  });

  it("records where the person left, and the return", () => {
    startScreenTracking();
    expect(named("app_opened")[0]!.properties).toMatchObject({ cold_start: true, open_count: 1 });
    setBaseScreen("mike");
    vi.advanceTimersByTime(45_000);
    setVisibility("hidden");
    expect(named("screen_exited").at(-1)!.properties).toMatchObject({ screen: "mike", next_screen: "background", seconds: 45 });
    expect(named("app_backgrounded")[0]!.properties).toMatchObject({ last_screen: "mike", screens_viewed: 1, foreground_seconds: 45 });

    // Screen changes while hidden are not counted.
    setBaseScreen("today");
    expect(named("$pageview")).toHaveLength(1);

    vi.advanceTimersByTime(3 * 60_000);
    setVisibility("visible");
    expect(named("app_opened")[1]!.properties).toMatchObject({ cold_start: false, open_count: 2, away_minutes: 3 });
    expect(named("$pageview").at(-1)!.properties.screen).toBe("today");
  });

  it("never sends typed text, food names, or nutrient ids", () => {
    setBaseScreen("today");
    setBaseScreen("nutrient_detail");
    vi.advanceTimersByTime(1_000);
    setBaseScreen("today");
    for (const e of events) {
      expect(Object.keys(e.properties)).not.toContain("text");
      expect(Object.keys(e.properties)).not.toContain("food");
      expect(Object.keys(e.properties)).not.toContain("nutrient");
    }
  });
});

describe("screen names", () => {
  const base = {
    view: "diary", portion: null, customOpen: false, search: { open: false, query: "", tab: "all" },
    quickLog: { open: false, tab: "recent" }, mikeChatOpen: false, nutrientDetail: null,
  } as never;
  const at = (over: Record<string, unknown>) => ({ ...(base as object), ...over }) as never;
  const opts = { onboarding: false, desktop: false };

  it("maps tabs to their visible names", () => {
    expect(screenNameFor(base, opts)).toBe("today");
    expect(screenNameFor(at({ view: "nutrients" }), opts)).toBe("charts");
    expect(screenNameFor(at({ view: "recommendations" }), opts)).toBe("mike");
  });

  it("the topmost layer wins", () => {
    expect(screenNameFor(at({ quickLog: { open: true, tab: "saved" } }), opts)).toBe("log_food_saved");
    expect(screenNameFor(at({ quickLog: { open: true, tab: "saved" }, portion: { foodId: "x" } }), opts)).toBe("portion");
    expect(screenNameFor(at({ view: "nutrients" }), { ...opts, onboarding: true, onboardingStep: "goal" })).toBe("onboarding_goal");
  });
});
