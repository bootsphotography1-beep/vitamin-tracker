import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY, type WorkoutSession } from "../src/lib/coach/types";
import { setDayCutoffHour } from "../src/lib/dates";
import { PROFILE_STORAGE_KEY } from "../src/lib/nutrientReference";
import { initialTraining, newLift, startDraft } from "../src/lib/train/workout";
import type { TrainingWidgetSnapshot } from "../src/lib/trainingWidgetSnapshot";
import { AppStateProvider } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider } from "../src/state/PremiumContext";

/* The home-screen Training widgets are told about a week once, and again only when something they show changed. */

// The logger draws itself with browser animations this DOM has none of, and has no part in the sync.
vi.mock("../src/components/train/TrainOverlays", () => ({ TrainOverlays: () => null }));

let root: Root | undefined, training!: ReturnType<typeof useTraining>;
let sent: TrainingWidgetSnapshot[] = [];
const sync = vi.fn(async ({ snapshot }: { snapshot: TrainingWidgetSnapshot }) => { sent.push(snapshot); });
const last = () => sent.at(-1)!;

function Probe() { training = useTraining(); return null; }
const flush = (ms = 50) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function mount(platform: "ios" | "web" = "ios") {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => platform === "ios", getPlatform: () => platform, Plugins: { MikeNotifications: { syncTrainingWidget: sync } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root!.render(createElement(StrictMode, null, createElement(AuthProvider, null, createElement(AppStateProvider, null,
    createElement(PremiumProvider, null, createElement(TrainingProvider, null, createElement(Probe))))))));
  await flush();
}
const session = (date: string, weight = 60): WorkoutSession => ({
  id: `s-${date}`, date, startedAt: `${date}T10:00:00.000Z`, endedAt: `${date}T11:00:00.000Z`, updatedAt: `${date}T11:00:00.000Z`, editVersion: 1, deletedAt: null, deload: false,
  exercises: [{ exerciseId: "barbell-bench-press", sets: [{ id: `x-${date}`, kind: "working", completedAt: `${date}T10:30:00.000Z`, reps: 10, load: { amount: weight, unit: "kg" } }] }],
});
const store = (over: object = {}) => {
  const base = initialTraining();
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...base, settings: { ...base.settings, unit: "kg" }, sessions: [session("2026-12-21")], ...over }));
};
const hide = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 23, 12, 0));
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  localStorage.clear();
  sent = [];
  sync.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  delete (document as { hidden?: unknown }).hidden;
  setDayCutoffHour(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Training widgets' sync", () => {
  it("sends the saved week when the app opens, with the time it was sent", async () => {
    store();
    await mount();
    expect(last()).toMatchObject({ week: "2026-12-21", lifts: 1, volume: "600", unit: "kg", running: null });
    expect(Math.abs(last().updatedAt - Date.now())).toBeLessThan(1000);
    // One week, sent once: StrictMode runs effects twice, nothing else may.
    expect(new Set(sent.map((s) => JSON.stringify({ ...s, updatedAt: 0 }))).size).toBe(1);
    const count = sent.length;
    await flush(10 * 60_000);
    expect(sent).toHaveLength(count);
  });

  it("does nothing in a browser", async () => {
    store();
    await mount("web");
    await act(async () => training.setData((old) => ({ ...old, sessions: [...old.sessions, session("2026-12-22")] })));
    await flush(60_000);
    expect(sync).not.toHaveBeenCalled();
  });

  it("sends again for a finished, edited or removed workout and for the unit", async () => {
    store();
    await mount();
    const expectOne = async (change: () => void, shown: object) => {
      const count = sent.length;
      await act(async () => change());
      await flush();
      expect(sent).toHaveLength(count + 1);
      expect(last()).toMatchObject(shown);
    };
    await expectOne(() => training.setData((old) => ({ ...old, sessions: [...old.sessions, session("2026-12-22", 80)] })), { lifts: 2, volume: "1,400" });
    await expectOne(() => training.setData((old) => ({ ...old, sessions: [old.sessions[0]!, session("2026-12-22", 90)] })), { lifts: 2, volume: "1,500" });
    await expectOne(() => training.setData((old) => ({ ...old, sessions: old.sessions.slice(0, 1) })), { lifts: 1, volume: "600" });
    await expectOne(() => training.setData((old) => ({ ...old, settings: { ...old.settings, unit: "lb" } })), { unit: "lbs", volume: "≈1,323" });
  });

  it("follows a workout in progress by its sets, not by every key typed", async () => {
    store();
    await mount();
    const draft = { ...startDraft("kg"), name: "Push day", lifts: [newLift("barbell-bench-press")] };
    const row = draft.lifts[0]!.rows[0]!;
    const put = (over: object) => act(async () => training.setData((old) => ({ ...old, draft: { ...draft, lifts: [{ ...draft.lifts[0]!, rows: [{ ...row, ...over }] }] } })));
    await put({});
    expect(last().running).toEqual({ name: "Push day", done: 0, total: 1 });
    const count = sent.length;
    for (const weight of ["7", "72", "72.", "72.5"]) await put({ weight });
    await flush();
    expect(sent).toHaveLength(count);
    await put({ weight: "72.5", reps: "8", done: new Date().toISOString() });
    expect(sent).toHaveLength(count + 1);
    expect(last().running).toEqual({ name: "Push day", done: 1, total: 1 });
    expect(JSON.stringify(sent)).not.toMatch(/bench|72\.5/);
    await act(async () => training.setData((old) => ({ ...old, draft: undefined })));
    expect(last().running).toBeNull();
  });

  it("starts the new week while the app is open, and when it comes back after the weekend", async () => {
    store();
    vi.setSystemTime(new Date(2026, 11, 27, 23, 58));
    await mount();
    expect(last()).toMatchObject({ week: "2026-12-21", lifts: 1 });
    await flush(3 * 60_000);
    expect(last()).toMatchObject({ week: "2026-12-28", lifts: 0, volume: "0" });

    const count = sent.length;
    act(() => hide(true));
    vi.setSystemTime(new Date(2027, 0, 4, 9, 0));
    await flush(60_000);
    expect(sent).toHaveLength(count);
    act(() => hide(false));
    await flush();
    expect(last().week).toBe("2027-01-04");
  });

  it("hears about the hour a day turns over", async () => {
    store();
    vi.setSystemTime(new Date(2026, 11, 28, 1, 0));
    await mount();
    expect(last()).toMatchObject({ week: "2026-12-28", cutoffHour: 0, lifts: 0 });
    act(() => setDayCutoffHour(3));
    await flush();
    expect(last()).toMatchObject({ week: "2026-12-21", cutoffHour: 3, lifts: 1 });
  });

  it("draws the figure of the person's profile", async () => {
    store();
    await mount();
    expect(last().body).toBe("male");
    act(() => {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ version: 1, sex: "female", age: 30 }));
      window.dispatchEvent(new StorageEvent("storage", { key: PROFILE_STORAGE_KEY }));
    });
    await flush();
    expect(last().body).toBe("female");
  });

  it("is empty again once training is erased", async () => {
    store({ draft: { ...startDraft("kg"), name: "Push day", note: "x", lifts: [newLift("barbell-bench-press")] } });
    await mount();
    expect(last()).toMatchObject({ lifts: 1, running: { name: "Push day" } });
    localStorage.removeItem(COACH_STORAGE_KEY);
    act(() => { window.dispatchEvent(new Event("mike:training-erased")); });
    await flush();
    expect(last()).toMatchObject({ lifts: 0, volume: "0", sets: "0", records: "0", muscles: [], running: null, days: Array(7).fill(false) });
  });

  it("survives a build without the method and a refused call", async () => {
    store();
    sync.mockRejectedValueOnce(new Error("no App Group"));
    await mount();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, getPlatform: () => "ios", Plugins: { MikeNotifications: {} } });
    await act(async () => training.setData((old) => ({ ...old, sessions: [] })));
    await flush();
    expect(training.data.sessions).toEqual([]);
  });
});
