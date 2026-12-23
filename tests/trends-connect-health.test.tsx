import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { todayKey } from "../src/lib/dates";
import { saveGlucoseUnit } from "../src/lib/glucose";
import { addWidget, DEFAULT_WIDGET_LAYOUT, resetWidgetLayout, saveWidgetLayout } from "../src/lib/todayWidgets";
import { saveUnitSystem } from "../src/components/nutrition-setup/units";

/* The Connect Apple Health card at the end of Trends (owner request 2026-12-12):
 * shown only while Health is not connected, below Glucose, and it runs the same
 * permission request Today's tile used.
 *
 * Build 153 regression: the shipped binary lacked the HealthKit entitlement, so
 * the native request rejected and the tap silently did nothing. These tests
 * drive the real lib against a stubbed native bridge: a granted request must
 * connect and bring sleep and weight into the cards, a rejected one must say so. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makePlugin(requestAccess: () => Promise<void>) {
  const today = todayKey();
  return {
    availability: vi.fn(async () => ({ available: true })),
    requestAccess: vi.fn(requestAccess),
    sleepDuration: vi.fn(async () => ({ minutes: 450 })),
    sleepStages: vi.fn(async () => ({ status: "no_data", segments: [] })),
    sleepHeartRate: vi.fn(async () => ({ status: "empty", samples: [] })),
    bodyWeightHistory: vi.fn(async () => ({
      samples: [{ date: today, kg: 81.4, recordedAtIso: `${today}T07:00:00.000Z` }],
    })),
    bloodGlucoseDaily: vi.fn(async () => ({ status: "ok", days: [{ date: today, avgMgDl: 103 }] })),
    bloodGlucoseSamples: vi.fn(async () => ({
      status: "ok",
      samples: [{ t: new Date(Date.now() - 60_000).toISOString(), mgDl: 103 }],
    })),
  };
}

let plugin: ReturnType<typeof makePlugin>;
let lastToast: { kind: string; message: string } | null = null;
let mounted: { root: Root; host: HTMLElement } | undefined;

function ToastProbe() {
  const { state } = useAppState();
  lastToast = state.toast ? { kind: state.toast.kind, message: state.toast.message } : null;
  return null;
}

function mount(node: ReactNode) {
  const host = document.createElement("div");
  host.className = "phone-shell";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

const mountTrends = () => mount(createElement(
  AuthProvider,
  null,
  createElement(
    AppStateProvider,
    null,
    createElement(ReminderProvider, null, createElement(NutrientsScreen), createElement(ToastProbe)),
  ),
));

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  window.localStorage.clear();
  resetWidgetLayout();
  saveUnitSystem("metric");
  saveGlucoseUnit("mg/dL");
  lastToast = null;
  plugin = makePlugin(async () => undefined);
  vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } });
});

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

/** Glucose is opt-in: adding the widget shows it on Today and in Trends. */
const optInToGlucose = () => saveWidgetLayout(addWidget(DEFAULT_WIDGET_LAYOUT, "glucose"));

const connectCard = (host: Element) => host.querySelector<HTMLButtonElement>('[data-testid="charts-connect-health"]');
const sleepCard = (host: Element) => host.querySelector('[data-testid="charts-card-sleep"]')!;
const weightCard = (host: Element) => host.querySelector('[data-testid="charts-card-weight"]')!;
const glucoseCard = (host: Element) => host.querySelector('[data-testid="charts-card-glucose"]')!;

describe("Trends: Connect Apple Health card", () => {
  it("renders at the end, below Glucose, when not connected", () => {
    optInToGlucose();
    const host = mountTrends();
    const card = connectCard(host)!;
    expect(card).not.toBeNull();
    expect((card.textContent ?? "").trim()).toBe("Connect Apple Health");
    const glucose = glucoseCard(host);
    expect(glucose.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The last thing on the page: only the hidden desktop cards follow it in the DOM.
    expect(card.nextElementSibling?.classList.contains("mike-insights")).toBe(true);
    expect(card.nextElementSibling?.nextElementSibling ?? null).toBeNull();
    expect(sleepCard(host).getAttribute("aria-label")).toContain("Connect Apple Health to see sleep");
  });

  it("is hidden when Apple Health is connected", async () => {
    window.localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    const host = mountTrends();
    await settle();
    expect(connectCard(host)).toBeNull();
  });

  it("hides Glucose and never reads it until the person adds it", async () => {
    window.localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    const host = mountTrends();
    await settle();
    expect(glucoseCard(host)).toBeNull();
    expect(plugin.bloodGlucoseSamples).not.toHaveBeenCalled();
    expect(plugin.bloodGlucoseDaily).not.toHaveBeenCalled();
    act(() => { optInToGlucose(); });
    await settle();
    expect(glucoseCard(host)).not.toBeNull();
    expect(plugin.bloodGlucoseSamples).toHaveBeenCalled();
  });

  it("loads sleep, weight and glucose in the open Trends screen after authorization", async () => {
    optInToGlucose();
    const host = mountTrends();
    await settle();
    expect(plugin.bodyWeightHistory).not.toHaveBeenCalled();
    expect(weightCard(host).textContent).toContain("No weigh-ins yet");

    await act(async () => { connectCard(host)!.click(); });
    await settle();

    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("bloom:apple-health-enabled:v1")).toBe("true");
    expect(connectCard(host)).toBeNull();
    expect(lastToast).toBeNull();
    // Sleep: read for the last seven nights, shown on the card.
    expect(plugin.sleepDuration).toHaveBeenCalled();
    expect(sleepCard(host).querySelector(".tt-value")?.textContent).toBe("7h 30m");
    expect(sleepCard(host).getAttribute("aria-label")).toBe("Sleep. Last night: 7h 30m");
    // Weight: read on connection, not only when Trends first opened.
    expect(plugin.bodyWeightHistory).toHaveBeenCalledTimes(1);
    expect(weightCard(host).querySelector(".tt-value")?.textContent).toBe("81.4kg");
    expect(glucoseCard(host).querySelector(".tt-value")?.textContent).toBe("103mg/dL");

    // The open sleep card says what the line is.
    act(() => (sleepCard(host) as HTMLButtonElement).click());
    expect(document.body.querySelector('[data-testid="charts-sleep-headline"]')?.textContent).toBe("7h 30m");
    expect(document.body.querySelector('[data-testid="charts-sleep-sub"]')?.textContent).toBe("Average of the last 7 nights");
  });

  it("connects from inside a card, and a refusal closes the card so the message is not left behind it", async () => {
    plugin = makePlugin(async () => {
      throw new Error("Missing com.apple.developer.healthkit entitlement.");
    });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } });
    const host = mountTrends();
    act(() => (sleepCard(host) as HTMLButtonElement).click());
    const expanded = () => document.body.querySelector('[data-testid="charts-card-sleep-expanded"]');
    expect(expanded()).not.toBeNull();

    await act(async () => { document.body.querySelector<HTMLButtonElement>('[data-testid="charts-card-connect"]')!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });

    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);
    expect(lastToast?.message).toMatch(/couldn’t request access/);
    expect(expanded()).toBeNull();
  });

  it("a rejected request (no HealthKit entitlement) stays disconnected and says so", async () => {
    plugin = makePlugin(async () => {
      throw new Error("Missing com.apple.developer.healthkit entitlement.");
    });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } });
    const host = mountTrends();

    await act(async () => { connectCard(host)!.click(); });
    await settle();

    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("bloom:apple-health-enabled:v1")).toBeNull();
    expect(connectCard(host)).not.toBeNull();
    expect(connectCard(host)!.disabled).toBe(false);
    expect(lastToast?.kind).toBe("info");
    expect(lastToast?.message).toMatch(/couldn’t request access/);
    expect(plugin.sleepDuration).not.toHaveBeenCalled();
  });

  it("a second tap while the sheet is up does not ask twice", async () => {
    let release: () => void = () => undefined;
    plugin = makePlugin(() => new Promise<void>((resolve) => { release = resolve; }));
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } });
    const host = mountTrends();

    await act(async () => { connectCard(host)!.click(); });
    await settle();
    expect(connectCard(host)!.disabled).toBe(true);
    await act(async () => { connectCard(host)!.click(); });
    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);

    await act(async () => { release(); });
    await settle();
    expect(connectCard(host)).toBeNull();
  });
});
