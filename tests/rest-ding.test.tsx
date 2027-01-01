// @vitest-environment happy-dom
/**
 * The ding at the end of a rest, from the logger's own buttons to the iOS bridge.
 *
 * iOS rings a rest that ends off screen only if the app scheduled an alert with a
 * sound, moved it with every change and cleared it when the rest went away. This
 * drives the buttons by their labels, so a new logger design has to keep the ding.
 * The Swift half is held by tests/workout-live-native.test.ts and tests/rest-tones.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { equipment, initialTraining, newLift, type Training } from "../src/lib/train/workout";

const LIFT = "barbell-bench-press";
const T0 = Date.parse("2027-01-01T18:00:00Z");

const access = { supported: true, soundEnabled: true, widgetKitAvailable: true };
let status: "not_determined" | "authorized";
let setRestEnd: ReturnType<typeof vi.fn>, playRestChime: ReturnType<typeof vi.fn>, ask: ReturnType<typeof vi.fn>, buzz: ReturnType<typeof vi.fn>;
let unmount = () => {};

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
/** The alert iOS holds now: the last one sent. */
const alert = () => setRestEnd.mock.calls.at(-1)![0];
const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as Training;

async function press(name: string) {
  const button = [...document.querySelectorAll<HTMLElement>("button")]
    .find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  expect(button, `a "${name}" button`).toBeTruthy();
  act(() => button!.click());
  await flush();
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.animate ??= () => ({ cancel() {}, finish() {}, onfinish: null });
  proto.getAnimations ??= () => [];

  status = "not_determined";
  setRestEnd = vi.fn().mockResolvedValue(undefined);
  playRestChime = vi.fn().mockResolvedValue(undefined);
  buzz = vi.fn().mockResolvedValue(undefined);
  ask = vi.fn(async () => { status = "authorized"; return { ...access, status }; });
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    Plugins: {
      Haptics: {
        notification: buzz, impact: vi.fn().mockResolvedValue(undefined),
        selectionStart: vi.fn().mockResolvedValue(undefined), selectionChanged: vi.fn().mockResolvedValue(undefined),
      },
      MikeWorkout: { syncActivity: vi.fn().mockResolvedValue(undefined), playRestChime },
      MikeNotifications: {
        setRestEnd, requestNotificationAccess: ask,
        getNotificationAccessStatus: vi.fn(async () => ({ ...access, status })),
      },
    },
  };

  const lift = newLift(LIFT, {
    id: "slot-1", exerciseId: LIFT, role: "main", sets: 1, reps: { min: 8, max: 12 },
    restSeconds: 90, targetRir: 2, progression: "double",
  });
  Object.assign(lift.rows[0], { weight: "30", reps: "10" });
  const training: Training = {
    ...initialTraining(),
    draft: { id: "draft-1", name: "Push", unit: "kg", start: T0 - 60_000, lifts: [lift] },
    settings: { ...initialTraining().settings, unit: "kg", equipment: [...equipment], excludedExercises: [], restTimerSound: true },
  };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(createElement(PremiumProvider, null, createElement(AppStateProvider, null,
    createElement(UndoToastProvider, null, createElement(TrainingProvider, { suspended: false }, createElement("div")))))));
  unmount = () => act(() => root.unmount());
  await flush();
});

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  localStorage.clear();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  vi.useRealTimers();
});

const openLogger = async () => { act(() => document.querySelector<HTMLElement>(".tr-bubble-main")!.click()); await flush(); };

describe("the ding at the end of a rest", () => {
  it("is scheduled with its sound at the first rest, which is also when permission is asked", async () => {
    await openLogger();
    expect(ask).not.toHaveBeenCalled();
    setRestEnd.mockClear();

    await press("Complete set 1");

    expect(ask).toHaveBeenCalledTimes(1);
    // Sent once more after the answer: iOS drops the alert that came before permission.
    expect(setRestEnd).toHaveBeenCalledTimes(2);
    expect(alert()).toMatchObject({ endAt: T0 + 90_000, sound: true, volume: 1, tone: "classic-bell" });
  });

  it("moves with +15 s and −15 s, and is cleared by Skip", async () => {
    await openLogger();
    await press("Complete set 1");
    await press("Add 15 seconds");
    expect(alert()).toMatchObject({ endAt: T0 + 105_000, sound: true });
    await press("Take off 15 seconds");
    expect(alert()).toMatchObject({ endAt: T0 + 90_000, sound: true });
    await press("Skip rest");
    expect(alert().endAt).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(playRestChime).not.toHaveBeenCalled();
  });

  it("is cleared when the workout is finished during a rest", async () => {
    await openLogger();
    await press("Complete set 1");
    expect(alert().endAt).toBe(T0 + 90_000);
    await press("Finish");
    expect(stored().sessions).toHaveLength(1);
    expect(alert().endAt).toBe(0);
  });

  it("is cleared when the workout is discarded during a rest", async () => {
    await openLogger();
    await press("Complete set 1");
    expect(alert().endAt).toBe(T0 + 90_000);
    await press("Minimize workout");
    await press("Discard workout");
    expect(stored().draft).toBeUndefined();
    expect(alert().endAt).toBe(0);
  });

  it("rings and buzzes once in the open app, with the deadline that lets iOS drop a second ring", async () => {
    await openLogger();
    await press("Complete set 1");
    await act(async () => { await vi.advanceTimersByTimeAsync(89_000); });
    expect(playRestChime).not.toHaveBeenCalled();
    buzz.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(playRestChime).toHaveBeenCalledTimes(1);
    expect(playRestChime).toHaveBeenCalledWith({ tone: "classic-bell", volume: 1, endAt: T0 + 90_000 });
    expect(buzz).toHaveBeenCalledTimes(1);
    expect(buzz).toHaveBeenCalledWith({ type: "SUCCESS" });
  });
});
