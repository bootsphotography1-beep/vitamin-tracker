// @vitest-environment happy-dom
/**
 * Mike on Apple Watch: the state the phone sends, the actions it takes back, the hook between them
 * and the native bridge, and the Xcode wiring both apps need. The Swift side of the same contract is
 * checked by native/ios/WatchWorkoutTests, against the two fixtures compared here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import type { WatchPlugin } from "../src/lib/nativeWatch";
import { onAnalyticsEvent } from "../src/lib/analytics";
import { applyWatchActions, parseWatchAction, watchState, type WatchAction, type WatchState } from "../src/lib/train/watchWorkout";
import { initialTraining, newLift, newRow, readTraining, type Draft, type Row, type Training } from "../src/lib/train/workout";
import { REST_TONES } from "../src/lib/train/restTones";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";

const ROOT = join(__dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const START = 1_800_000_000_000;
const NOW = START + 60_000;

const row = (id: string, rest: number, values: Partial<Row> = {}): Row => ({ ...newRow(rest), id, ...values });

/** One bench set done, one typed, one unknown; then a pull-up and a plank. */
function draft(change: Partial<Draft> = {}): Draft {
  const lift = (id: string, exerciseId: string, rows: Row[]) => {
    const base = newLift(exerciseId);
    return { ...base, id, slot: { ...base.slot, id }, rows };
  };
  return { id: "draft-1", name: "Push", unit: "kg", start: START, activeLiftId: "bench", lifts: [
    lift("bench", "barbell-bench-press", [
      row("bench-1", 120, { weight: "80", reps: "8", done: new Date(START + 1000).toISOString() }),
      row("bench-2", 120, { weight: "80", reps: "8" }),
      row("bench-3", 120),
    ]),
    lift("pull", "pull-up", [row("pull-1", 90)]),
    lift("plank", "plank", [row("plank-1", 0)]),
  ], ...change };
}

function training(change: Partial<Draft> | null = {}): Training {
  const base = initialTraining();
  return { ...base, settings: { ...base.settings, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 } },
    draft: change ? draft(change) : undefined };
}

const complete = (setId: string, at: number, change: Partial<Extract<WatchAction, { kind: "complete" }>> = {}): WatchAction =>
  ({ id: `done-${setId}`, draftId: "draft-1", kind: "complete", setId, at, weight: 82.5, reps: 6, unit: "kg", ...change });
const adjust = (id: string, setId: string, at: number, delta: number): WatchAction => ({ id, draftId: "draft-1", kind: "adjustRest", setId, at, delta });
const skip = (id: string, setId: string, at: number): WatchAction => ({ id, draftId: "draft-1", kind: "skipRest", setId, at });
const rowOf = (data: Training, id: string) => data.draft!.lifts.flatMap(l => l.rows).find(r => r.id === id)!;

describe("what the watch shows", () => {
  it("matches the fixture the Swift checks decode", () => {
    expect(watchState(training())).toEqual(JSON.parse(read("tests/fixtures/watch-state.json")));
  });

  it("is idle without a workout, with its copy", () => {
    const state = watchState(training(null));
    expect(state.workout).toBeNull();
    expect(state.applied).toEqual([]);
    expect(state.labels.idleTitle).toBe("No workout running");
    expect(state.labels.progress).toBe("{done} of {total} sets");
    expect(state.labels.restBody).toContain("{time}");
  });

  it("puts the lift being worked on first and shows the running rest", () => {
    const rest = { id: "bench-1", endAt: NOW + 30_000, seconds: 120 };
    const { workout } = watchState(training({ activeLiftId: "pull", timer: rest }));
    expect(workout!.sets.map(s => s.id)).toEqual(["pull-1", "bench-2", "bench-3", "plank-1"]);
    expect(workout!.rest).toEqual({ setId: "bench-1", endAt: NOW + 30_000, seconds: 120 });
  });

  it("offers last time's values in the unit they were logged in, with that unit's step", () => {
    const data = training();
    rowOf(data, "bench-3").hint = { weight: "185", reps: "5", unit: "lb" };
    data.draft!.sourceSessionId = "copied";
    expect(watchState(data).workout!.sets[1]).toMatchObject({ weight: 185, reps: 5, unit: "lb", unitLabel: "lbs", step: 5, carry: false });
  });

  it("names a set that is not a normal one", () => {
    const data = training();
    rowOf(data, "bench-2").kind = "warmup";
    expect(watchState(data).workout!.sets[0].detail).toBe("Set 2 of 3 · Warmup");
  });
});

describe("what the watch did", () => {
  it("logs the set with the values from the wrist and starts its rest when it was done", () => {
    const next = applyWatchActions(training(), [complete("bench-2", NOW - 5000)], NOW);
    expect(rowOf(next, "bench-2")).toMatchObject({ weight: "82.5", reps: "6", done: new Date(NOW - 5000).toISOString() });
    expect(next.draft!.timer).toEqual({ id: "bench-2", seconds: 120, endAt: NOW - 5000 + 120_000 });
    expect(next.draft!.watchActions).toEqual(["done-bench-2"]);
    expect(watchState(next).applied).toEqual(["done-bench-2"]);
  });

  it("applies an action once, however often it arrives", () => {
    const once = applyWatchActions(training(), [complete("bench-2", NOW)], NOW);
    expect(applyWatchActions(once, [complete("bench-2", NOW)], NOW + 1)).toBe(once);
    // Taken back on the phone: the repeat must not log it again.
    const undone = { ...once, draft: { ...once.draft!, lifts: training().draft!.lifts } };
    expect(applyWatchActions(undone, [complete("bench-2", NOW)], NOW + 1)).toBe(undone);
  });

  it("keeps the other unit on the set", () => {
    const next = applyWatchActions(training(), [complete("bench-2", NOW, { weight: 185, unit: "lb" })], NOW);
    expect(rowOf(next, "bench-2")).toMatchObject({ weight: "185", unit: "lb" });
  });

  it("moves, shortens to nothing and skips only the rest it was aimed at", () => {
    const done = applyWatchActions(training(), [complete("bench-2", NOW)], NOW);
    const end = done.draft!.timer!.endAt;
    expect(applyWatchActions(done, [adjust("a", "bench-2", NOW + 1000, 15)], NOW + 1000).draft!.timer).toEqual({ id: "bench-2", endAt: end + 15_000, seconds: 135 });
    expect(applyWatchActions(done, [adjust("a", "bench-2", end - 5000, -15)], end - 5000).draft!.timer).toBeUndefined();
    expect(applyWatchActions(done, [skip("s", "bench-2", NOW + 1000)], NOW + 1000).draft!.timer).toBeUndefined();
    expect(applyWatchActions(done, [skip("s", "bench-1", NOW + 1000)], NOW + 1000).draft!.timer).toEqual(done.draft!.timer);
  });

  it("does not start a rest that is over, or replace a later one, when it arrives late", () => {
    const over = applyWatchActions(training(), [complete("bench-2", NOW)], NOW + 600_000);
    expect(rowOf(over, "bench-2").done).toBe(new Date(NOW).toISOString());
    expect(over.draft!.timer).toBeUndefined();
    const timer = { id: "pull-1", seconds: 90, endAt: NOW + 100_000 };
    const later = applyWatchActions(training({ activeLiftId: "pull", timer }), [complete("bench-2", NOW)], NOW + 20_000);
    expect(later.draft).toMatchObject({ timer, activeLiftId: "pull" });
    expect(rowOf(later, "bench-2").done).toBeTruthy();
  });

  it("settles an action it cannot use without changing the workout", () => {
    const data = training();
    const actions = [complete("bench-1", NOW, { reps: 1 }), complete("gone", NOW), complete("bench-2", NOW, { weight: null }), complete("bench-3", NOW, { reps: 1.5 })];
    const next = applyWatchActions(data, actions, NOW);
    expect(next.draft!.lifts).toEqual(data.draft!.lifts);
    expect(next.draft!.watchActions).toHaveLength(4);
    expect(applyWatchActions(data, [{ ...complete("bench-2", NOW), draftId: "another" }], NOW)).toBe(data);
    expect(applyWatchActions(training(null), [complete("bench-2", NOW)], NOW).draft).toBeUndefined();
  });

  it("gives a set the heart rate logged the values from the wrist, and leaves its rest alone", () => {
    const timer = { id: "bench-3", seconds: 120, endAt: NOW + 100_000 };
    const data = training({ timer });
    Object.assign(rowOf(data, "bench-3"), { done: new Date(NOW - 20_000).toISOString(), autoLogged: true });
    const next = applyWatchActions(data, [complete("bench-3", NOW)], NOW);
    expect(rowOf(next, "bench-3")).toMatchObject({ weight: "82.5", reps: "6", done: new Date(NOW - 20_000).toISOString() });
    expect(next.draft!.timer).toEqual(timer);
  });

  it("takes bodyweight sets without a weight", () => {
    const next = applyWatchActions(training(), [complete("pull-1", NOW, { weight: null }), complete("plank-1", NOW + 1, { weight: null, reps: 30 })], NOW + 1);
    expect(rowOf(next, "pull-1")).toMatchObject({ weight: "", reps: "6" });
    expect(rowOf(next, "plank-1").done).toBeTruthy();
  });

  it("ends where the Swift model ends for the same actions", () => {
    const { actions, expected } = JSON.parse(read("tests/fixtures/watch-actions.json"));
    const parsed = (actions as unknown[]).map(a => parseWatchAction(a)!);
    const { workout } = watchState(applyWatchActions(training(), parsed, parsed.at(-1)!.at));
    expect({ open: workout!.sets.map(s => s.id), done: workout!.done, restEnd: workout!.rest!.endAt, seconds: workout!.rest!.seconds }).toEqual(expected);
  });

  it("refuses anything malformed", () => {
    for (const bad of [null, "x", {}, { ...complete("a", NOW), id: "" }, { ...complete("a", NOW), at: "now" }, { ...complete("a", NOW), unit: "stone" },
      { ...complete("a", NOW), reps: undefined }, { ...adjust("a", "a", NOW, 1), delta: NaN }, { ...skip("a", "a", NOW), kind: "finish" }]) {
      expect(parseWatchAction(bad), JSON.stringify(bad)).toBeUndefined();
    }
    // Swift leaves an absent weight out.
    const { weight: _, ...bare } = complete("a", NOW) as Extract<WatchAction, { kind: "complete" }>;
    expect(parseWatchAction(bare)).toMatchObject({ weight: null });
  });
});

describe("the bridge", () => {
  let root: Root | undefined;
  let host: HTMLElement;
  let native: ReturnType<typeof watch>;

  /** The native side: keeps the last state, and every action until it is acknowledged. */
  function watch() {
    let changed = () => {};
    const self = {
      states: [] as WatchState[],
      queue: [] as WatchAction[],
      syncState: vi.fn(async ({ state }: { state: string }) => { self.states.push(JSON.parse(state)); }),
      connected: false,
      pendingActions: vi.fn(async () => ({ connected: self.connected, actions: [...self.queue] as unknown[] })),
      acknowledgeActions: vi.fn(async ({ ids }: { ids: string[] }) => { self.queue = self.queue.filter(a => !ids.includes(a.id)); }),
      addListener: vi.fn((_: "actionsChanged", receive: () => void) => { changed = receive; return Promise.resolve({ remove: () => { changed = () => {}; } }); }),
      emit: () => changed(),
    };
    return self satisfies WatchPlugin & Record<string, unknown>;
  }
  const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as Training;
  const settle = () => act(async () => { await new Promise(done => setTimeout(done, 200)); });

  async function render(data: Training) {
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(data));
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root!.render(<PremiumProvider><AppStateProvider><UndoToastProvider>
      <TrainingProvider suspended={false}><div /></TrainingProvider>
    </UndoToastProvider></AppStateProvider></PremiumProvider>); });
    await act(async () => {});
  }
  const live = () => ({ start: Date.now() - 60_000 });

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    native = watch();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeWatch: native } });
  });
  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    root = undefined;
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("sends the workout at once, and tells an idle watch there is none", async () => {
    await render(training(live()));
    expect(native.states.at(-1)!.workout!.sets[0].id).toBe("bench-2");
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training(null)));
    await act(async () => { window.dispatchEvent(new Event("mike:training-erased")); });
    await settle();
    expect(native.states.at(-1)!.workout).toBeNull();
  });

  it("detects late pairing once and only reports a sync after applying actions", async () => {
    const seen: string[] = [];
    const stop = onAnalyticsEvent(e => {
      if (e.event.startsWith("apple_watch_")) seen.push(e.event);
    });
    try {
      await render(training(live()));
      expect(seen).toEqual([]);
      native.connected = true;
      await act(async () => { native.emit(); });
      expect(seen).toEqual(["apple_watch_connected"]);
      native.queue.push(complete("bench-2", Date.now()));
      await act(async () => { native.emit(); });
      expect(seen).toEqual(["apple_watch_connected", "apple_watch_synced"]);
    } finally { stop(); }
  });

  it("logs a set from the wrist, saves it, then acknowledges it and sends the new state", async () => {
    await render(training(live()));
    const at = Date.now();
    native.queue.push(complete("bench-2", at));
    native.acknowledgeActions.mockImplementationOnce(async ({ ids }) => {
      expect(stored().draft!.watchActions, "saved before it is acknowledged").toEqual(ids);
      native.queue = [];
    });
    await act(async () => { native.emit(); });
    await settle();
    expect(rowOf(stored(), "bench-2")).toMatchObject({ weight: "82.5", reps: "6" });
    expect(native.acknowledgeActions).toHaveBeenCalledOnce();
    expect(native.states.at(-1)).toMatchObject({ applied: ["done-bench-2"], workout: { done: 2, rest: { setId: "bench-2", endAt: at + 120_000 } } });
    expect(readTraining().draft!.watchActions, "kept across a relaunch").toEqual(["done-bench-2"]);
  });

  it("picks up on launch what the watch did while Mike was closed", async () => {
    native.queue.push(complete("bench-2", Date.now() - 1000));
    await render(training(live()));
    await settle();
    expect(rowOf(stored(), "bench-2").done).toBeTruthy();
    expect(native.queue).toEqual([]);
  });

  it("lets go of actions for a workout that is over", async () => {
    native.queue.push(complete("bench-2", Date.now()));
    await render(training(null));
    await settle();
    expect(native.queue).toEqual([]);
    expect(stored().draft).toBeUndefined();
  });

  it("says nothing on the web or on a build without the watch bridge", async () => {
    vi.stubGlobal("Capacitor", { getPlatform: () => "web", Plugins: { MikeWatch: native } });
    await render(training(live()));
    await settle();
    expect(native.syncState).not.toHaveBeenCalled();
  });
});

describe("native wiring", () => {
  const app = "native/ios/App/App/", watchApp = "native/ios/App/MikeWatch/";
  const project = read("native/ios/App/App.xcodeproj/project.pbxproj");
  /** The file list of a target's build phase. */
  const phase = (id: string) => project.match(new RegExp(`${id} /\\* \\w+ \\*/ = \\{[^}]*?files = \\(([^)]*)\\)`))![1];
  const APP_SOURCES = "504EC3001FED79650016851F", WATCH_SOURCES = "BB0100000000000000000010", WATCH_RESOURCES = "BB0100000000000000000011";

  it("registers the plugin with the methods the bridge calls", () => {
    const plugin = read(app + "MikeWatchPlugin.swift");
    expect(read(app + "SceneDelegate.swift")).toContain("registerPluginInstance(MikeWatchPlugin())");
    expect(plugin).toContain('jsName = "MikeWatch"');
    for (const method of ["syncState", "pendingActions", "acknowledgeActions"]) {
      expect(plugin).toContain(`CAPPluginMethod(name: "${method}"`);
      expect(plugin).toContain(`@objc func ${method}(`);
    }
    expect(plugin).toContain('notifyListeners("actionsChanged"');
  });

  it("compiles every file in the target it belongs to", () => {
    for (const file of ["MikeWatchPlugin", "WatchLink", "WatchHeartRate", "WatchWorkout"]) expect(phase(APP_SOURCES)).toContain(`${file}.swift in Sources`);
    for (const file of ["MikeWatchApp", "HeartRateSession", "PhoneLink", "WorkoutStore", "WorkoutViews", "WatchWorkout"]) expect(phase(WATCH_SOURCES)).toContain(`${file}.swift in Sources`);
    for (const tone of REST_TONES) expect(phase(WATCH_RESOURCES)).toContain(`${tone.file}.wav in Resources`);
    for (const id of new Set(project.match(/BB0[12][0-9A-F]{21}/g))) expect(project, id).toMatch(new RegExp(`${id} /\\*[^*]+\\*/ = \\{`));
  });

  it("gives each app's one WCSession a single delegate, so heart rate and workout never cut each other off", () => {
    const files = [app + "WatchLink.swift", app + "WatchHeartRate.swift", app + "MikeWatchPlugin.swift", app + "MikeHealthPlugin.swift",
      ...["MikeWatchApp", "HeartRateSession", "PhoneLink", "WorkoutStore"].map(f => `${watchApp}${f}.swift`)];
    const owners = (pattern: RegExp) => files.filter(f => pattern.test(read(f)));
    expect(owners(/WCSessionDelegate/)).toEqual([app + "WatchLink.swift", watchApp + "PhoneLink.swift"]);
    expect(owners(/updateApplicationContext/)).toEqual([app + "WatchLink.swift"]);
  });
});
