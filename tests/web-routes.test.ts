import { createElement, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NUTRIENTS } from "../src/data/nutrients";
import { addDays, todayKey } from "../src/lib/dates";
import {
  YOU_SECTIONS,
  formatWebRoute,
  nutrientFromSlug,
  nutrientSlug,
  parseWebPath,
  routeForState,
  type RouteStateSlice,
  type WebRoute,
} from "../src/lib/webRoutes";
import { applyWebRoute, initialAppState, reducer, type AppState } from "../src/state/AppStateContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const today = "2026-12-03";
const yesterday = "2026-12-02";

/** A returning user: onboarding finished and one logged row, so first-run
 *  onboarding does not pause the URL. */
function seedReturningUser() {
  window.localStorage.setItem(
    "bloom:v1",
    JSON.stringify({
      version: 1,
      diary: [{ id: "e1", date: todayKey(), foodId: "usda-171477", grams: 85, name: "Chicken", meal: "lunch", addedAt: 1 }],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }),
  );
}

function sliceOf(state: AppState): RouteStateSlice {
  return {
    view: state.view,
    selectedDate: state.selectedDate,
    searchOpen: state.search.open,
    customOpen: state.customOpen,
    quickLogOpen: state.quickLog.open,
    portion: state.portion ? { editing: Boolean(state.portion.entryId) } : null,
    nutrientDetail: state.nutrientDetail,
    mealIdeaKey: state.mealIdeaKey,
    signinMode: state.signinMode,
  };
}

// Meal ideas are off by default. These tests cover the feature itself, so it is switched on here.
import { setMealIdeasEnabled as __setMealIdeas } from "../src/lib/mikeFeatures";
__setMealIdeas(true);

describe("parseWebPath", () => {
  it("parses every route in the plan", () => {
    expect(parseWebPath("/", today)).toEqual({ route: { kind: "today" }, valid: true });
    expect(parseWebPath("/day/2026-12-01", today)).toEqual({ route: { kind: "day", date: "2026-12-01" }, valid: true });
    expect(parseWebPath("/add", today).route).toEqual({ kind: "add" });
    expect(parseWebPath("/trends", today).route).toEqual({ kind: "trends" });
    expect(parseWebPath("/trends/iron", today)).toEqual({ route: { kind: "nutrient", nutrient: "iron" }, valid: true });
    expect(parseWebPath("/mike", today).route).toEqual({ kind: "mike" });
    expect(parseWebPath("/mike/idea/lunch%40" + today, today)).toEqual({
      route: { kind: "idea", key: `lunch@${today}` },
      valid: true,
    });
    expect(parseWebPath("/you", today).route).toEqual({ kind: "you", section: null });
    expect(parseWebPath("/you/account", today).route).toEqual({ kind: "you", section: "account" });
  });

  it("treats today's own date as the home page", () => {
    expect(parseWebPath(`/day/${today}`, today)).toEqual({ route: { kind: "today" }, valid: true });
  });

  it("tolerates trailing slashes, index.html and case in the static parts", () => {
    expect(parseWebPath("/trends/", today)).toEqual({ route: { kind: "trends" }, valid: true });
    expect(parseWebPath("/Trends/Iron", today).route).toEqual({ kind: "nutrient", nutrient: "iron" });
    expect(parseWebPath("/index.html", today)).toEqual({ route: { kind: "today" }, valid: true });
  });

  it("rejects bad dates and falls back to Today", () => {
    for (const path of [
      "/day",
      "/day/",
      "/day/2026-02-31",
      "/day/2026-13-01",
      "/day/not-a-date",
      "/day/1999-12-31",
      `/day/${addDays(today, 1)}`,
      "/day/2099-01-01",
      "/day/2026-12-01/extra",
      "/day/%E0%A4%A",
    ]) {
      expect(parseWebPath(path, today), path).toEqual({ route: { kind: "today" }, valid: false });
    }
  });

  it("falls back to the list page for an unknown identifier", () => {
    expect(parseWebPath("/trends/not-a-nutrient", today)).toEqual({ route: { kind: "trends" }, valid: false });
    expect(parseWebPath("/trends/iron/extra", today)).toEqual({ route: { kind: "trends" }, valid: false });
    expect(parseWebPath("/trends/%E0%A4%A", today)).toEqual({ route: { kind: "trends" }, valid: false });
    expect(parseWebPath("/mike/idea", today)).toEqual({ route: { kind: "mike" }, valid: false });
    expect(parseWebPath("/mike/other/x", today)).toEqual({ route: { kind: "mike" }, valid: false });
    expect(parseWebPath("/mike/idea/a%00b", today)).toEqual({ route: { kind: "mike" }, valid: false });
    expect(parseWebPath(`/mike/idea/${"x".repeat(201)}`, today)).toEqual({ route: { kind: "mike" }, valid: false });
    expect(parseWebPath("/you/billing", today)).toEqual({ route: { kind: "you", section: null }, valid: false });
    expect(parseWebPath("/you/account/extra", today)).toEqual({ route: { kind: "you", section: null }, valid: false });
    expect(parseWebPath("/add/extra", today)).toEqual({ route: { kind: "add" }, valid: false });
  });

  it("sends unknown paths and traversal attempts to Today", () => {
    for (const path of ["/nope", "/trends%2F..%2Fadd", "//evil.example", "/%2e%2e/etc", "/<script>"]) {
      expect(parseWebPath(path, today).route.kind, path).toBe("today");
    }
    expect(parseWebPath("", today)).toEqual({ route: { kind: "today" }, valid: true });
  });

  it("round-trips every nutrient through its slug", () => {
    expect(NUTRIENTS.length).toBeGreaterThanOrEqual(34);
    for (const n of NUTRIENTS) {
      const route: WebRoute = { kind: "nutrient", nutrient: n.id };
      const path = formatWebRoute(route);
      expect(path).toBe(`/trends/${nutrientSlug(n.id)}`);
      expect(path).toMatch(/^\/trends\/[a-z0-9-]+$/);
      expect(parseWebPath(path, today)).toEqual({ route, valid: true });
      // the raw camelCase id is accepted and rewritten to the slug
      expect(nutrientFromSlug(n.id)).toBe(n.id);
    }
    expect(nutrientSlug("vitaminB12")).toBe("vitamin-b12");
    expect(nutrientSlug("folateDfe")).toBe("folate-dfe");
  });

  it("round-trips every You section and idea keys with awkward characters", () => {
    for (const section of YOU_SECTIONS) {
      const route: WebRoute = { kind: "you", section };
      expect(parseWebPath(formatWebRoute(route), today)).toEqual({ route, valid: true });
    }
    for (const key of ["lunch@2026-12-03", "a b/c?d#e", "snack%41", "é ü 日本"]) {
      const route: WebRoute = { kind: "idea", key };
      const path = formatWebRoute(route);
      expect(path).not.toMatch(/[?# ]/);
      expect(parseWebPath(path, today)).toEqual({ route, valid: true });
    }
  });
});

describe("routeForState", () => {
  const base: RouteStateSlice = {
    view: "diary",
    selectedDate: today,
    searchOpen: false,
    customOpen: false,
    quickLogOpen: false,
    portion: null,
    nutrientDetail: null,
    mealIdeaKey: null,
    signinMode: "signup",
  };
  const path = (patch: Partial<RouteStateSlice>) => formatWebRoute(routeForState({ ...base, ...patch }, today));

  it("maps the page, the day and the detail", () => {
    expect(path({})).toBe("/");
    expect(path({ selectedDate: yesterday })).toBe(`/day/${yesterday}`);
    expect(path({ view: "nutrients" })).toBe("/trends");
    expect(path({ view: "nutrients", nutrientDetail: "iron" })).toBe("/trends/iron");
    expect(path({ view: "recommendations" })).toBe("/mike");
    expect(path({ view: "mealIdea", mealIdeaKey: "k@1" })).toBe("/mike/idea/k%401");
    expect(path({ view: "mealIdea", mealIdeaKey: null })).toBe("/mike");
    expect(path({ view: "preferences" })).toBe("/you");
    expect(path({ view: "help" })).toBe("/you/help");
    expect(path({ view: "signin", signinMode: "signin" })).toBe("/you/signin");
    expect(path({ view: "signin", signinMode: "signup" })).toBe("/you/signup");
  });

  it("gives every add-food overlay the /add URL and leaves edits on the page underneath", () => {
    expect(path({ searchOpen: true })).toBe("/add");
    expect(path({ customOpen: true })).toBe("/add");
    expect(path({ quickLogOpen: true })).toBe("/add");
    expect(path({ portion: { editing: false } })).toBe("/add");
    expect(path({ portion: { editing: true } })).toBe("/");
    expect(path({ portion: { editing: true }, view: "nutrients", nutrientDetail: "iron" })).toBe("/trends/iron");
  });

  it("keeps a nutrient detail only on the Trends view and never serves an invalid date", () => {
    expect(path({ view: "diary", nutrientDetail: "iron" })).toBe("/");
    expect(path({ selectedDate: "not-a-date" })).toBe("/");
  });

  it("gives dailyPlan the Mike URL (it has no screen of its own yet)", () => {
    expect(path({ view: "dailyPlan" })).toBe("/mike");
  });
});

describe("applyWebRoute", () => {
  const routes: WebRoute[] = [
    { kind: "today" },
    { kind: "day", date: yesterday },
    { kind: "add" },
    { kind: "trends" },
    { kind: "nutrient", nutrient: "vitaminB12" },
    { kind: "mike" },
    { kind: "idea", key: "breakfast@2026-12-03" },
    { kind: "you", section: null },
    ...YOU_SECTIONS.map((section): WebRoute => ({ kind: "you", section })),
  ];

  /** A state with every overlay open, so each route has something to close. */
  function busy(): AppState {
    let s = initialAppState();
    s = reducer(s, { type: "openQuickLog" });
    s = reducer(s, { type: "openSearch" });
    s = reducer(s, { type: "openPortion", target: { foodId: "usda-171477", meal: "lunch" } });
    s = reducer(s, { type: "openCustom" });
    s = reducer(s, { type: "openMikeChat" });
    return s;
  }

  beforeEach(() => {
    window.localStorage.clear();
  });

  it("lands every route, and the state maps straight back to the same URL", () => {
    for (const route of routes) {
      for (const from of [initialAppState(), busy()]) {
        const next = applyWebRoute(from, route);
        const expected = formatWebRoute(route);
        const slice = sliceOf(next);
        // `today` is the real today here, so day routes are checked against it.
        expect(formatWebRoute(routeForState(slice)), expected).toBe(expected);
        if (route.kind !== "add") {
          expect(next.search.open, expected).toBe(false);
          expect(next.portion, expected).toBeNull();
          expect(next.customOpen, expected).toBe(false);
          expect(next.quickLog.open, expected).toBe(false);
        }
        expect(next.mikeChatOpen, expected).toBe(false);
      }
    }
  });

  it("opens the add flow as a fresh search with the other overlays closed", () => {
    const next = applyWebRoute(busy(), { kind: "add" });
    expect(next.search.open).toBe(true);
    expect(next.search.query).toBe("");
    expect(next.portion).toBeNull();
    expect(next.customOpen).toBe(false);
    expect(next.quickLog.open).toBe(false);
    expect(next).not.toHaveProperty("activeFoodLogDraftId");
  });

  it("sets the day and the detail state", () => {
    const day = applyWebRoute(initialAppState(), { kind: "day", date: yesterday });
    expect(day.view).toBe("diary");
    expect(day.selectedDate).toBe(yesterday);
    const home = applyWebRoute(day, { kind: "today" });
    expect(home.selectedDate).toBe(todayKey());
    expect(applyWebRoute(initialAppState(), { kind: "nutrient", nutrient: "iron" })).toMatchObject({
      view: "nutrients",
      nutrientDetail: "iron",
    });
    expect(applyWebRoute(initialAppState(), { kind: "idea", key: "k@1" })).toMatchObject({ view: "mealIdea", mealIdeaKey: "k@1" });
    expect(applyWebRoute(initialAppState(), { kind: "you", section: "signin" })).toMatchObject({ view: "signin", signinMode: "signin" });
    expect(applyWebRoute(initialAppState(), { kind: "you", section: "signup" })).toMatchObject({ view: "signin", signinMode: "signup" });
  });

  it("leaves an idea's occurrence behind when the next route is not an idea", () => {
    const idea = applyWebRoute(initialAppState(), { kind: "idea", key: "k@1" });
    expect(applyWebRoute(idea, { kind: "mike" }).mealIdeaKey).toBeNull();
    expect(applyWebRoute(idea, { kind: "trends" }).mealIdeaKey).toBeNull();
  });

  it("never writes storage, and the diary rows are untouched", () => {
    seedReturningUser();
    const start = initialAppState();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    for (const route of routes) {
      const next = applyWebRoute(start, route);
      expect(next.diary).toBe(start.diary);
    }
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
  });

  it("is a reducer action", () => {
    const next = reducer(initialAppState(), { type: "applyWebRoute", route: { kind: "trends" } });
    expect(next.view).toBe("nutrients");
  });
});

/* ---------- the provider, in the browser's history ---------- */

describe("AppStateProvider routing", () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  let latest: { state: AppState; dispatch: (a: import("../src/state/AppStateContext").Action) => void } | null = null;
  const realMatchMedia = window.matchMedia;

  function stubWidth(wide: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: wide && /min-width/.test(query),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }

  /** A fresh module graph = a fresh "document load" (the URL is read once per load). */
  async function load(url: string) {
    window.history.replaceState(null, "", url);
    vi.resetModules();
    const mod = await import("../src/state/AppStateContext");
    (await import("../src/lib/mikeFeatures")).setMealIdeasEnabled(true);
    function Probe(): ReactNode {
      latest = mod.useAppState();
      return null;
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(mod.AppStateProvider, null, createElement(Probe)));
    });
    return mod;
  }

  async function mountAgain(mod: Awaited<ReturnType<typeof load>>) {
    unmount();
    function Probe(): ReactNode {
      latest = mod.useAppState();
      return null;
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(mod.AppStateProvider, null, createElement(Probe)));
    });
  }

  function unmount() {
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    host = null;
  }

  const send = async (action: import("../src/state/AppStateContext").Action) => {
    await act(async () => latest!.dispatch(action));
  };
  const pop = async () => {
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    });
  };

  beforeEach(() => {
    seedReturningUser();
    stubWidth(true);
    delete (window as { Capacitor?: unknown }).Capacitor;
  });
  afterEach(() => {
    unmount();
    window.matchMedia = realMatchMedia;
    delete (window as { Capacitor?: unknown }).Capacitor;
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("opens a pasted deep link on that page, with the diary intact", async () => {
    await load("/trends/iron");
    expect(latest!.state.view).toBe("nutrients");
    expect(latest!.state.nutrientDetail).toBe("iron");
    expect(latest!.state.diary).toHaveLength(1);
    expect(window.location.pathname).toBe("/trends/iron");
  });

  it("opens a past day, the add flow, a Mike idea and a You page from the URL", async () => {
    await load(`/day/${addDays(todayKey(), -3)}`);
    expect(latest!.state.selectedDate).toBe(addDays(todayKey(), -3));
    unmount();
    await load("/add");
    expect(latest!.state.search.open).toBe(true);
    unmount();
    await load("/mike/idea/dinner%402026-12-03");
    expect(latest!.state).toMatchObject({ view: "mealIdea", mealIdeaKey: "dinner@2026-12-03" });
    unmount();
    await load("/you/help");
    expect(latest!.state.view).toBe("help");
  });

  it("rewrites an invalid path or identifier to its safe page without stacking an entry", async () => {
    const before = window.history.length;
    await load("/trends/not-a-nutrient");
    expect(latest!.state.view).toBe("nutrients");
    expect(latest!.state.nutrientDetail).toBeNull();
    expect(window.location.pathname).toBe("/trends");
    unmount();
    await load("/totally/unknown");
    expect(latest!.state.view).toBe("diary");
    expect(window.location.pathname).toBe("/");
    unmount();
    await load("/day/2099-01-01");
    expect(window.location.pathname).toBe("/");
    expect(window.history.length).toBeLessThanOrEqual(before + 1);
  });

  it("keeps the query string and an auth-callback hash when it rewrites the path", async () => {
    await load("/nope?splash=0#access_token=abc&refresh_token=def");
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?splash=0");
    expect(window.location.hash).toBe("#access_token=abc&refresh_token=def");
  });

  it("pushes an entry per page and writes the URL for the reducer state", async () => {
    await load("/");
    const push = vi.spyOn(window.history, "pushState");
    await send({ type: "navigate", view: "nutrients" });
    expect(window.location.pathname).toBe("/trends");
    await send({ type: "openNutrient", nutrientId: "vitaminC" });
    expect(window.location.pathname).toBe("/trends/vitamin-c");
    await send({ type: "navigate", view: "recommendations" });
    expect(window.location.pathname).toBe("/mike");
    await send({ type: "navigate", view: "preferences" });
    expect(window.location.pathname).toBe("/you");
    expect(push).toHaveBeenCalledTimes(4);
    await send({ type: "setDate", date: addDays(todayKey(), -1) });
    await send({ type: "navigate", view: "diary" });
    expect(window.location.pathname).toBe(`/day/${addDays(todayKey(), -1)}`);
  });

  it("does not push for state the URL cannot describe", async () => {
    await load("/");
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    await send({ type: "openMikeChat" });
    await send({ type: "closeMikeChat" });
    await send({ type: "setSearchQuery", query: "oat" });
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // a search, then a portion on top of it: still one /add entry
    await send({ type: "openSearch" });
    expect(window.location.pathname).toBe("/add");
    await send({ type: "setSearchQuery", query: "oat" });
    await send({ type: "openPortion", target: { foodId: "usda-171477", meal: "lunch" } });
    expect(window.location.pathname).toBe("/add");
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("closes a deep page by going Back to the entry it was opened from, not by stacking", async () => {
    await load("/");
    await send({ type: "openSearch" });
    expect(window.location.pathname).toBe("/add");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const push = vi.spyOn(window.history, "pushState");
    await send({ type: "closeSearch" });
    expect(back).toHaveBeenCalledTimes(1);

    // Complete the mocked traversal so its fallback cannot rewrite a later test's URL.
    window.history.replaceState(null, "", "/");
    await pop();
    expect(window.location.pathname).toBe("/");
    expect(push).not.toHaveBeenCalled();
  });

  it("pushes instead when the previous entry is not where the page was opened from", async () => {
    await load("/add"); // pasted: no history entry below it
    expect(latest!.state.search.open).toBe(true);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    await send({ type: "closeSearch" });
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/");
  });

  it("applies Back and Forward from the URL to the reducer, including detail and add state", async () => {
    await load("/");
    await send({ type: "navigate", view: "nutrients" });
    await send({ type: "openNutrient", nutrientId: "iron" });
    await send({ type: "openSearch" });
    expect(window.location.pathname).toBe("/add");
    // Back to the nutrient detail
    window.history.replaceState(window.history.state, "", "/trends/iron");
    await pop();
    expect(latest!.state.search.open).toBe(false);
    expect(latest!.state.nutrientDetail).toBe("iron");
    // Back to the list
    window.history.replaceState(window.history.state, "", "/trends");
    await pop();
    expect(latest!.state.view).toBe("nutrients");
    expect(latest!.state.nutrientDetail).toBeNull();
    // Back to Today; Forward to a past day
    window.history.replaceState(window.history.state, "", "/");
    await pop();
    expect(latest!.state.view).toBe("diary");
    const day = addDays(todayKey(), -2);
    window.history.replaceState(window.history.state, "", `/day/${day}`);
    await pop();
    expect(latest!.state.selectedDate).toBe(day);
    // Forward to the add flow reopens search over the right page
    window.history.replaceState(window.history.state, "", "/add");
    await pop();
    expect(latest!.state.search.open).toBe(true);
  });

  it("closes an open portion editor when Back lands on the underlying page", async () => {
    await load("/");
    await send({ type: "openSearch" });
    await send({ type: "openPortion", target: { foodId: "usda-171477", meal: "lunch" } });
    expect(latest!.state.portion).not.toBeNull();
    window.history.replaceState(window.history.state, "", "/");
    await pop();
    expect(latest!.state.portion).toBeNull();
    expect(latest!.state.search.open).toBe(false);
    expect(latest!.state.diary).toHaveLength(1);
  });

  it("rewrites an invalid entry reached through Back and does not loop", async () => {
    await load("/");
    await send({ type: "navigate", view: "nutrients" });
    const replace = vi.spyOn(window.history, "replaceState");
    window.history.replaceState(null, "", "/trends/zzz");
    replace.mockClear();
    await pop();
    expect(window.location.pathname).toBe("/trends");
    expect(latest!.state.view).toBe("nutrients");
    expect(replace.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("does not touch the URL on a phone-width window", async () => {
    stubWidth(false);
    await load("/trends/iron");
    expect(latest!.state.view).toBe("diary");
    expect(window.location.pathname).toBe("/trends/iron");
    await send({ type: "navigate", view: "preferences" });
    expect(window.location.pathname).toBe("/trends/iron");
    await pop();
    expect(latest!.state.view).toBe("preferences");
  });

  it("does not touch the URL in the native iOS shell", async () => {
    (window as unknown as { Capacitor: unknown }).Capacitor = { getPlatform: () => "ios", isNativePlatform: () => true };
    await load("/trends/iron");
    expect(latest!.state.view).toBe("diary");
    await send({ type: "navigate", view: "nutrients" });
    expect(window.location.pathname).toBe("/trends/iron");
  });

  it("leaves the URL alone while first-run onboarding owns the screen", async () => {
    window.localStorage.clear(); // fresh install
    await load("/trends/iron");
    expect(latest!.state.view).toBe("diary");
    expect(window.location.pathname).toBe("/trends/iron");
    await send({ type: "navigate", view: "nutrients" });
    expect(window.location.pathname).toBe("/trends/iron");
  });

  it("reads the URL once per page load: a later mount starts from Today", async () => {
    const mod = await load("/trends/iron");
    expect(latest!.state.view).toBe("nutrients");
    window.history.replaceState(null, "", "/mike");
    await mountAgain(mod);
    expect(latest!.state.view).toBe("diary");
    expect(window.location.pathname).toBe("/");
  });
});
