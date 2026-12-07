import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { DiaryScreen } from "../src/components/DiaryScreen";
import {
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_SLEEP_HR_ASKED_KEY,
  ensureSleepHeartRateAccess,
  hasAskedSleepHeartRateAccess,
  requestAppleHealthAccess,
} from "../src/lib/appleHealth";
import { addDays, todayKey } from "../src/lib/dates";
import { defaultState, STORAGE_KEY } from "../src/lib/storage";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  host.id = "root";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** Let the PushedPage pop land: its listener unmounts the page on transitionend. */
function finishPop() {
  const screen = document.body.querySelector<HTMLElement>(".pushed-page-screen");
  if (screen) {
    act(() => {
      screen.dispatchEvent(new Event("transitionend", { bubbles: true }));
    });
  }
}

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

function installPlugin(extra: Record<string, unknown> = {}) {
  const requestAccess = vi.fn(async () => ({}));
  const sleepStages = vi.fn(async () => ({ status: "unavailable", segments: [] }));
  const sleepHeartRate = vi.fn(async () => ({ status: "empty", samples: [] }));
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    Plugins: {
      MikeHealth: {
        availability: async () => ({ available: true }),
        requestAccess,
        bodyWeightHistory: async () => ({ samples: [] }),
        sleepDuration: async () => ({ minutes: 400 }),
        sleepStages,
        sleepHeartRate,
        ...extra,
      },
    },
  };
  return { requestAccess, sleepStages, sleepHeartRate };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("heart-rate permission migration", () => {
  it("re-asks once for a connection that never requested heart rate, and never again", async () => {
    const { requestAccess } = installPlugin();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    expect(hasAskedSleepHeartRateAccess()).toBe(false);

    await Promise.all([ensureSleepHeartRateAccess(), ensureSleepHeartRateAccess()]);
    expect(requestAccess).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(APPLE_HEALTH_SLEEP_HR_ASKED_KEY)).toBe("true");

    await ensureSleepHeartRateAccess();
    expect(requestAccess).toHaveBeenCalledTimes(1);
  });

  it("does not ask when not connected, outside native, or when connecting already asked", async () => {
    const { requestAccess } = installPlugin();
    await ensureSleepHeartRateAccess(); // not connected
    expect(requestAccess).not.toHaveBeenCalled();
    expect(hasAskedSleepHeartRateAccess()).toBe(false);

    await requestAppleHealthAccess(); // the connect flow itself
    expect(requestAccess).toHaveBeenCalledTimes(1);
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    await ensureSleepHeartRateAccess();
    expect(requestAccess).toHaveBeenCalledTimes(1);

    window.localStorage.clear();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    await ensureSleepHeartRateAccess(); // web: no plugin
    expect(hasAskedSleepHeartRateAccess()).toBe(false);
  });

  it("a failing request never loops: the flag is already written and the promise resolves", async () => {
    const { requestAccess } = installPlugin({ requestAccess: vi.fn(async () => { throw new Error("nope"); }) });
    void requestAccess;
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    await expect(ensureSleepHeartRateAccess()).resolves.toBeUndefined();
    expect(hasAskedSleepHeartRateAccess()).toBe(true);
  });
});

describe("Today Sleep card opens the Sleep page", () => {
  it("makes the connected Sleep card a button only when onOpenSleep is given", () => {
    const plain = mount(createElement(BodyTiles, { appleHealthConnected: true, onConnect: vi.fn() }));
    expect(plain.querySelector('[data-testid="body-tile-sleep"]')).toBeNull();
    const onOpenSleep = vi.fn();
    const host = mount(createElement(BodyTiles, { appleHealthConnected: true, onConnect: vi.fn(), onOpenSleep }));
    const card = host.querySelector('[data-testid="body-tile-sleep"]')!;
    expect(card.getAttribute("role")).toBe("button");
    click(card);
    act(() => {
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onOpenSleep).toHaveBeenCalledTimes(2);
  });

  it("pushes the page on the selected wake-day, changes night, and pops on back", async () => {
    const { requestAccess, sleepStages, sleepHeartRate } = installPlugin();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const host = mount(
      createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(DiaryScreen))),
    );
    await flush();

    click(host.querySelector('[data-testid="body-tile-sleep"]'));
    await flush();
    const page = document.body.querySelector('[data-testid="sleep-analysis-page"]');
    expect(page).not.toBeNull();
    expect(document.getElementById("root")!.hasAttribute("inert")).toBe(true);
    const today = todayKey();
    expect(page!.querySelector('[data-testid="sa-night-label"]')?.textContent).toMatch(/Last night|Today|\w/);

    // First open for a connection that predates heart rate: one re-ask, before the reads.
    expect(requestAccess).toHaveBeenCalledTimes(1);
    expect(sleepStages.mock.calls.map((c) => (c[0] as { date: string }).date)).toContain(today);
    expect(sleepHeartRate).toHaveBeenCalled();
    expect(requestAccess.mock.invocationCallOrder[0]).toBeLessThan(sleepHeartRate.mock.invocationCallOrder[0]);

    click(page!.querySelector('[data-testid="sa-prev"]'));
    await flush();
    expect(sleepStages.mock.calls.map((c) => (c[0] as { date: string }).date)).toContain(addDays(today, -1));

    click(document.body.querySelector('[data-testid="sa-back"]'));
    // The page survives for the pop, then goes on transitionend.
    expect(document.body.querySelector('[data-testid="sleep-analysis-page"]')).not.toBeNull();
    finishPop();
    expect(document.body.querySelector('[data-testid="sleep-analysis-page"]')).toBeNull();
    expect(document.getElementById("root")!.hasAttribute("inert")).toBe(false);

    // Reopening never asks again.
    click(host.querySelector('[data-testid="body-tile-sleep"]'));
    await flush();
    expect(requestAccess).toHaveBeenCalledTimes(1);
  });

  it("Escape also goes back", async () => {
    installPlugin();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    window.localStorage.setItem(APPLE_HEALTH_SLEEP_HR_ASKED_KEY, "true");
    const host = mount(
      createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(DiaryScreen))),
    );
    await flush();
    click(host.querySelector('[data-testid="body-tile-sleep"]'));
    expect(document.body.querySelector('[data-testid="sleep-analysis-page"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.body.querySelector('[data-testid="sleep-analysis-page"]')).not.toBeNull();
    finishPop();
    expect(document.body.querySelector('[data-testid="sleep-analysis-page"]')).toBeNull();
  });
});
