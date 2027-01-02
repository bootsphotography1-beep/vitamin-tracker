import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { setDayCutoffHour } from "../src/lib/dates";
import { STORAGE_KEY } from "../src/lib/storage";
import { initialTraining, newLift, startDraft } from "../src/lib/train/workout";
import { AuthProvider } from "../src/state/AuthContext";
import { setCoachChatEnabled } from "../src/lib/mikeFeatures";

/* A tap on a Home Screen widget opens one of the links in WidgetGallery.swift. SceneDelegate turns it into the event below;
 * whatever the app was showing, it has to end up on that page, on today's date, at the top, with nothing over it. */

type Detail = { route: string; page?: string };
const LINKS: Record<string, Detail> = {
  "mike://today": { route: "today" },
  "mike://macros": { route: "macros" },
  "mike://micros": { route: "micros" },
  "mike://train?page=stats": { route: "train", page: "stats" },
  "mike://train?page=muscles": { route: "train", page: "muscles" },
  "mike://train?page=start": { route: "train", page: "start" },
};
const TODAY = "mike://today", START = "mike://train?page=start";
const tapEvent = (link: string) => new CustomEvent("mike:deep-link", { detail: LINKS[link] });
/** A Wednesday, so yesterday is in the same week strip. */
const NOON = new Date(2026, 11, 23, 12, 0);

let mounted: { root: Root; host: HTMLElement } | undefined;

function mountApp() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(createElement(AuthProvider, null, createElement(App))); });
  mounted = { root, host };
  // The app's stylesheet, as far as these tests need it.
  find(".scroll-viewport")?.style.setProperty("overflow-y", "auto");
}

/** Screens off the Today tab load on demand, so let their imports land as well as their timers. */
const flush = async (ms = 800) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const find = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T & HTMLElement>(selector);
const scrollers = () => [find(".scroll-viewport")!, ...document.querySelectorAll<HTMLElement>(".chart-detail-body")];
async function tap(selector: string) {
  const node = find(selector);
  expect(node, selector).not.toBeNull();
  act(() => { node!.click(); });
  await flush();
}
async function tapWidget(link = TODAY) {
  act(() => { window.dispatchEvent(tapEvent(link)); });
  await flush();
}
const route = () => find(".phone-shell")!.getAttribute("data-route");
function expectToday(day = "23") {
  expect(route()).toBe("diary");
  expect(find('[data-testid="today-screen"]')).not.toBeNull();
  expect(find(".mike-today-title")!.textContent).toBe("Today");
  expect(find(".mike-today-date")!.textContent).toContain(day);
}
/** The page a link names is the one on screen, and no other page or sheet is. */
async function expectLanded(link: string, day = "23") {
  const pages: Record<string, string> = {
    "mike://macros": '[data-testid="macros-detail-page"]', "mike://micros": '[data-testid="micros-detail-page"]',
    "mike://train?page=stats": ".tr-stats", "mike://train?page=muscles": ".tr-muscles-page", [START]: ".tr-home",
  };
  if (link !== TODAY) expect(route()).toBe(link.startsWith("mike://train") ? "recommendations" : "nutrients");
  for (const [other, selector] of Object.entries(pages)) expect(document.querySelectorAll(selector).length, `${selector} after ${link}`).toBe(other === link ? 1 : 0);
  if (link === START) expect(find('.tr-home [data-testid="train-start-card"] .tr-primary')).not.toBeNull();
  const shell = find<HTMLElement>(".phone-shell")!;
  expect(shell.inert).toBe(false);
  expect(shell.getAttribute("data-sheet-open")).toBeNull();
  for (const scroller of scrollers()) expect(scroller.scrollTop).toBe(0);
  // The page is about today, and so is Today itself.
  if (link !== TODAY) await tap('[data-testid="nav-tab-diary"]');
  expectToday(day);
}

beforeEach(() => {
  setCoachChatEnabled(true); // Hidden in the app; here Coach stands in for any full-screen Train page.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: 1,
    diary: [],
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  }));
  window.history.replaceState({}, "", "/");
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  delete (window as { webkit?: unknown }).webkit;
  delete (Element.prototype as { animate?: unknown }).animate;
  delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  setDayCutoffHour(0);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Everywhere a tap can find the app: how to get there, and what must be on screen before the tap and gone after it. */
const PLACES: { from: string; open: () => Promise<void>; over?: string }[] = [
  { from: "Today", open: async () => undefined },
  { from: "Today on a past date", open: async () => {
    await tap('[data-date="2026-12-22"]');
    expect(find(".mike-today-title")!.textContent).not.toBe("Today");
  } },
  { from: "Trends, on a past date", open: async () => {
    await tap('[data-date="2026-12-21"]');
    await tap('[data-testid="nav-tab-nutrients"]');
    expect(route()).toBe("nutrients");
  } },
  { from: "a page pushed on Trends", open: async () => {
    await tap('[data-testid="score-stage"]');
    expect(route()).toBe("nutrients");
    expect(document.body.classList.contains("mike-pushed-page")).toBe(true);
  } },
  { from: "a page pushed on Train", open: async () => {
    await tap('[data-testid="nav-tab-recommendations"]');
    await tap(".tr-links button");
    expect(find(".tr-home")).toBeNull();
  } },
  { from: "a full-screen Train page", open: async () => {
    await tap('[data-testid="nav-tab-recommendations"]');
    await tap(".tr-avatar");
    expect(find<HTMLElement>(".phone-shell")!.inert).toBe(true);
  } },
  { from: "the Add food sheet", over: '[data-testid="search-action-food"]', open: async () => {
    await tap('[data-testid="ms-add-button"]');
    await tap('[data-testid="log-menu-search"]');
    expect(route()).toBe("search");
  } },
  { from: "the custom food screen", open: async () => {
    await tap('[data-testid="ms-add-button"]');
    await tap('[data-testid="log-menu-search"]');
    await tap('[data-testid="search-action-food"]');
    expect(route()).toBe("custom");
  } },
  { from: "the log menu", over: '[data-testid="log-menu-search"]', open: () => tap('[data-testid="ms-add-button"]') },
  { from: "a meal's options", over: '[role="menu"], .mike-add-sheet', open: () => tap('[data-testid="meal-more-breakfast"]') },
  { from: "a sheet on Today", over: '[data-testid="add-widget-sheet"]', open: async () => {
    await tap('[data-testid="today-edit-layout"]');
    await tap('[data-testid="today-edit-add"]');
  } },
];

describe.each(Object.keys(LINKS))("a tap on %s lands on its page", (link) => {
  it("on a cold start: the listener is up when the app tells iOS it has painted", async () => {
    // With the day turning over at 3, 1 am on the 23rd still belongs to the 22nd, which is what the widget shows.
    vi.setSystemTime(new Date(2026, 11, 23, 1, 0));
    setDayCutoffHour(3);
    const painted = vi.fn((message: unknown) => {
      // SceneDelegate sends the queued link as soon as this message arrives.
      if (message === null) window.dispatchEvent(tapEvent(link));
    });
    (window as { webkit?: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: painted } } };
    mountApp();
    await flush(2000);
    expect(painted).toHaveBeenCalledWith(null);
    await expectLanded(link, "22");
  });

  it.each(PLACES)("from $from", async ({ open, over }) => {
    mountApp();
    await flush();
    await open();
    if (over) expect(find(over)).not.toBeNull();
    await tapWidget(link);
    if (over) expect(find(over)).toBeNull();
    expect(document.body.classList.contains("mike-pushed-page")).toBe(link === "mike://macros" || link === "mike://micros");
    await expectLanded(link);
  });

  it("from every other widget's page, and from its own when that is scrolled", async () => {
    mountApp();
    await flush();
    for (const other of Object.keys(LINKS)) {
      await tapWidget(other);
      for (const scroller of scrollers()) scroller.scrollTop = 400;
      await tapWidget(link);
      await expectLanded(link);
    }
  });
});

describe("after a widget tap", () => {
  it("Train starts at its hub again, also when the tap found one of its pages open", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="nav-tab-recommendations"]');
    await tap(".tr-links button");
    await tapWidget();
    await tap('[data-testid="nav-tab-recommendations"]');
    expect(find(".tr-home")).not.toBeNull();
    // The page a widget opened does not stick to the tab either.
    await tapWidget("mike://train?page=stats");
    await tap('[data-testid="nav-tab-diary"]');
    await tap('[data-testid="nav-tab-recommendations"]');
    expect(find(".tr-home")).not.toBeNull();
  });

  it("Back has the focus for VoiceOver, without the keyboard's ring", async () => {
    mountApp();
    await flush();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await tapWidget("mike://macros");
    expect(document.activeElement).toBe(find(".chart-detail-back"));
    expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true, focusVisible: false }]);
  });

  it("Back goes to the tab the page belongs to", async () => {
    mountApp();
    await flush();
    for (const [link, back] of [["mike://macros", ".chart-detail-back"], ["mike://micros", ".chart-detail-back"]] as const) {
      await tapWidget(link);
      await tap(back);
      expect(route()).toBe("nutrients");
      expect(find(".chart-detail-page")).toBeNull();
    }
    for (const [link, back] of [["mike://train?page=stats", ".tr-stats-back"], ["mike://train?page=muscles", ".tr-muscles-page header button"]] as const) {
      await tapWidget(link);
      await tap(back);
      expect(route()).toBe("recommendations");
      expect(find(".tr-home")).not.toBeNull();
    }
  });

  it("the tab behind the page is at its top too, wherever it was left", async () => {
    mountApp();
    await flush();
    for (const [link, tab] of [["mike://macros", "nutrients"], [START, "recommendations"]] as const) {
      await tap(`[data-testid="nav-tab-${tab}"]`);
      const scroller = find(".scroll-viewport")!;
      act(() => { scroller.scrollTop = 400; scroller.dispatchEvent(new Event("scroll")); });
      await tap('[data-testid="nav-tab-diary"]');
      await tapWidget(link);
      expect(find(".scroll-viewport")!.scrollTop, link).toBe(0);
      await tap('[data-testid="nav-tab-diary"]');
    }
  });

  it("the week is this one again when an earlier one was open", async () => {
    mountApp();
    await flush();
    await tapWidget("mike://train?page=stats");
    const week = find(".tr-stats-switcher")!.textContent;
    await tap('.tr-stats-step[aria-label="Previous week"]');
    expect(find(".tr-stats-switcher")!.textContent).not.toBe(week);
    await tapWidget("mike://train?page=stats");
    expect(find(".tr-stats-switcher")!.textContent).toBe(week);
  });
});

describe("mike://train?page=start", () => {
  const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as ReturnType<typeof initialTraining>;
  const logged = () => {
    const training = initialTraining();
    const draft = { ...startDraft("kg"), name: "Push day", lifts: [newLift("barbell-bench-press")] };
    Object.assign(draft.lifts[0]!.rows[0]!, { weight: "72.5", reps: "8", done: new Date().toISOString() });
    return { ...training, draft };
  };

  it("starts nothing: there is no workout before the tap and none after it, however often it is tapped", async () => {
    mountApp();
    await flush();
    await tap('[data-testid="nav-tab-recommendations"]');
    const before = stored();
    expect(before.draft).toBeUndefined();
    for (let i = 0; i < 3; i += 1) await tapWidget(START);
    expect(stored()).toEqual(before);
    expect(find(".tr-start .tr-primary")!.textContent).toMatch(/^Start /);
    expect(find<HTMLElement>(".phone-shell")!.inert).toBe(false);
  });

  it("on a cold start with a workout going, shows Resume and leaves the workout as it was", async () => {
    const before = logged();
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(before));
    (window as { webkit?: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: (m: unknown) => { if (m === null) window.dispatchEvent(tapEvent(START)); } } } };
    mountApp();
    await flush(2000);
    expect(route()).toBe("recommendations");
    expect(find(".tr-start h2")!.textContent).toBe("Push day");
    expect(find(".tr-start .tr-primary")!.textContent).toBe("Resume workout");
    expect(JSON.parse(JSON.stringify(stored().draft))).toEqual(JSON.parse(JSON.stringify(before.draft)));
    expect(stored().sessions).toEqual(before.sessions);
  });

  it("from inside the running workout, closes the logger and keeps the workout", async () => {
    // The logger slides with the browser's own animations, which this DOM has none of.
    Object.assign(Element.prototype, {
      animate: () => ({ cancel: () => undefined, addEventListener: (type: string, done: () => void) => { if (type === "finish") setTimeout(done, 200); } }),
      getAnimations: () => [],
    });
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(logged()));
    mountApp();
    await flush();
    await tap('[data-testid="nav-tab-recommendations"]');
    await tap(".tr-start .tr-primary");
    expect(find<HTMLElement>(".phone-shell")!.inert).toBe(true);
    const before = stored().draft;
    await tapWidget(START);
    expect(find<HTMLElement>(".phone-shell")!.inert).toBe(false);
    expect(find(".tr-start .tr-primary")!.textContent).toBe("Resume workout");
    expect(stored().draft).toEqual(before);
  });

  it("scrolls just far enough to show the whole card where the screen is too short for it", async () => {
    mountApp();
    await flush();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const scrolled = find(".scroll-viewport")!.scrollTop;
      if (this.matches('[data-testid="train-start-card"]')) return new DOMRect(0, 500 - scrolled, 390, 240);
      return new DOMRect(0, 0, 390, 600);
    });
    await tapWidget(START);
    expect(find(".scroll-viewport")!.scrollTop).toBe(140);
  });

  it("lands on Train also with Coach's suggestions turned off: Train itself cannot be hidden", async () => {
    const training = initialTraining();
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...training, settings: { ...training.settings, enabled: false } }));
    mountApp();
    await flush();
    await tapWidget(START);
    await expectLanded(START);
  });
});

describe("links that are not a widget's", () => {
  it("opens the requested snack search over an existing nutrient sheet, without a camera", async () => {
    mountApp();
    await flush();
    act(() => { window.dispatchEvent(new CustomEvent("mike:deep-link", { detail: { route: "gaps" } })); });
    await flush();
    expect(find(".nn-sheet")).not.toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent("mike:deep-link", { detail: { meal: "snacks" } })); });
    await flush();
    expect(find(".nn-sheet")).toBeNull();
    expect(document.body.textContent).toContain("Add to Snacks");
    expect(find('input[capture]')).toBeNull();
  });

  it.each([
    { route: "train" }, { route: "train", page: "logger" }, { route: "train", page: "" }, { route: "nutrients" },
    { route: "settings" }, { route: "constructor" }, { route: 7 },
  ])("leaves the app where it was: %j", async (detail) => {
    mountApp();
    await flush();
    await tap('[data-testid="nav-tab-nutrients"]');
    act(() => { window.dispatchEvent(new CustomEvent("mike:deep-link", { detail })); });
    await flush();
    expect(route()).toBe("nutrients");
    expect(find(".chart-detail-page")).toBeNull();
  });

  it("waits until the first-run questions are done instead of covering them", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [] }));
    mountApp();
    await flush();
    const before = document.body.textContent;
    await tapWidget("mike://macros");
    expect(find('[data-testid="macros-detail-page"]')).toBeNull();
    expect(document.body.textContent).toBe(before);
  });
});

describe("the links from the widgets to that event", () => {
  const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
  const scene = read("native/ios/App/App/SceneDelegate.swift");

  it("are exactly the ones the widgets have", () => {
    const urls = [...read("native/ios/App/MikeWidgets/WidgetGallery.swift").matchAll(/url: "([^"]+)"/g)].map((m) => m[1]!);
    expect(urls).toHaveLength(8);
    expect([...new Set(urls)].sort()).toEqual(Object.keys(LINKS).sort());
    // No widget spells a link itself, so none can point anywhere else.
    for (const file of ["MikeTodayWidget.swift", "MikeNutritionWidgets.swift", "MikeTrainingWidgets.swift"]) {
      expect(read(`native/ios/App/MikeWidgets/${file}`), file).not.toContain("mike://");
    }
  });

  it("are let through by SceneDelegate only when they are spelled exactly so", () => {
    const today = scene.match(/case ("today"[^:]*):\s+if query\.isEmpty, let page = components\.host \{\s+queueOrDispatch\(\.page\(page\)\)/)!;
    expect(today[1]!.match(/\w+/g)).toEqual(["today", "macros", "micros"]);
    const train = scene.match(/case "train":\s+if query\.count == 1, query\[0\]\.name == "page", let page = query\[0\]\.value, \[([^\]]+)\]\.contains\(page\) \{\s+queueOrDispatch\(\.train\(page: page\)\)/)!;
    expect(train[1]!.match(/\w+/g)).toEqual(["stats", "muscles", "start"]);
    expect(scene).toContain('components.scheme == "mike"');
    expect(scene).toContain("components.path.isEmpty, components.user == nil, components.port == nil, components.fragment == nil else { return }");
  });

  it("reach the page as data, never as script, and wait for the app's own first paint on a cold start", () => {
    expect(scene).toMatch(/new CustomEvent\('mike:deep-link', \{ detail: \{ route \} \}\)\);",\s+arguments: \["route": route\]/);
    expect(scene).toMatch(/new CustomEvent\('mike:deep-link', \{ detail: \{ route: 'train', page \} \}\)\);",\s+arguments: \["page": page\]/);
    expect(scene).toMatch(/for context in connectionOptions\.urlContexts \{\s+handleURL\(context\.url\)/);
    expect(scene).toContain("if !splashOnly { self?.controller?.onAppReady?() }");
  });
});
