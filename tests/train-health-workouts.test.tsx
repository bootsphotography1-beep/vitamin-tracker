// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { setAppleHealthEnabled } from "../src/lib/appleHealth";
import { setAppleHealthReadOn } from "../src/lib/appleHealthReads";
import { parseHealthWorkouts, workoutTimeline } from "../src/lib/train/healthWorkouts";
import { sessionMinutes } from "../src/lib/train/stats";
import { initialTraining, readTraining, startDraft } from "../src/lib/train/workout";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { TrainNavContext } from "../src/components/train/nav";
import { EditSessionPage } from "../src/components/train/EditSession";
import { PastLiftsPage } from "../src/components/train/PastLifts";
import { LocalLog } from "../src/components/train/LocalLog";
import { WorkoutWidget } from "../src/components/today/TodayWidgets";

vi.mock("../src/state/PremiumContext", () => ({ usePremium: () => ({ isPremium: false }), usePremiumOptional: () => null }));
vi.mock("../src/state/AppStateContext", () => ({ useAppState: () => ({ state: { customFoods: [] } }) }));
vi.mock("../src/components/train/TrainOverlays", () => ({ TrainOverlays: () => null }));

const sample = {
  id: "983A53C8-0000-4000-8000-000000000001", type: "Strength training", source: "WHOOP",
  start: "2026-11-10T16:00:00Z", end: "2026-11-10T17:00:00Z",
  seconds: 3300, averageBpm: 128.2, activeKcal: 310.7,
};
const [row] = parseHealthWorkouts({ workouts: [sample] }, true, Date.parse(sample.end));
const session = row.session;
const cap = window as unknown as { Capacitor?: unknown };
const native = vi.fn(async (): Promise<unknown> => ({ workouts: [sample] }));
const requestAccess = vi.fn(async () => {});
let root: ReturnType<typeof createRoot> | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.setSystemTime(new Date("2026-11-10T18:00:00Z"));
  localStorage.clear();
  cap.Capacitor = { getPlatform: () => "ios", Plugins: { MikeHealth: { recentWorkouts: native, requestAccess, availability: async () => ({ available: true }) } } };
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  delete cap.Capacitor;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Apple Health workout timeline", () => {
  it("uses measured time, preserves zero energy and omits missing or invalid metrics", () => {
    expect(sessionMinutes(session)).toBe(55);
    expect(row).toMatchObject({ source: "WHOOP", activeKcal: 311, averageBpm: 128 });
    const [zero] = parseHealthWorkouts({ workouts: [{ ...sample, activeKcal: 0, averageBpm: -1 }] }, true);
    expect(zero.activeKcal).toBe(0);
    expect(zero.averageBpm).toBeUndefined();
    expect(parseHealthWorkouts({ workouts: [sample] }, false)[0].activeKcal).toBeUndefined();
    expect(parseHealthWorkouts({ workouts: [null, {}, { ...sample, seconds: -1 }, { ...sample, end: sample.start }] }, true)).toEqual([]);
    expect(() => parseHealthWorkouts({}, true)).toThrow();
  });

  it("deduplicates UUIDs, duplicate writers and a timed Mike log while retaining its identity", () => {
    const mike = { ...session, id: "local", name: "Pull", startedAt: "2026-11-10T16:05:00Z" };
    const other = { ...row, source: "Garmin", session: { ...session, id: "other" } };
    const timeline = workoutTimeline([mike], [row, row, other]);
    expect(timeline.sessions).toEqual([mike]);
    expect(timeline.byId.get("local")?.session).toBe(mike);
    expect(workoutTimeline([], [row, other, row]).sessions).toEqual([session]);
    expect(workoutTimeline([{ ...session, deletedAt: sample.end }], [row, other]).byId.size).toBe(0);
  });

  it("keeps adjacent, brief overlapping and untimed logs separate", () => {
    const short = { ...session, id: "short", endedAt: "2026-11-10T16:10:00Z" };
    const next = { ...session, id: "next", startedAt: sample.end, endedAt: "2026-11-10T18:00:00Z" };
    const quick = { ...session, id: "quick", untimed: true };
    expect(workoutTimeline([short, next, quick], [row]).sessions).toHaveLength(4);
  });
});

const back = vi.fn();
const push = vi.fn();
function View({ edit }: { edit: boolean | "type" }) {
  const { health } = useTraining();
  if (edit === "type") return <LocalLog workout/>;
  return <>
    <WorkoutWidget today={session.date} size="medium" onOpen={vi.fn()}/>
    {edit && health.byId.size ? <EditSessionPage/> : <PastLiftsPage/>}
  </>;
}
async function mount(edit: boolean | "type" = false) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const nav = { route: { name: "edit-session" as const, id: session.id }, back, push, home: vi.fn(), replace: vi.fn() };
  await act(async () => root!.render(<UndoToastProvider><TrainingProvider suspended={false}>
    <TrainNavContext.Provider value={nav}><View edit={edit}/></TrainNavContext.Provider>
  </TrainingProvider></UndoToastProvider>));
}
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find(b => b.textContent?.includes(text));
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
}
function fill(label: string, value: string) {
  const el = document.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The Apple Health pill in History. */
async function showHealth() {
  const pill = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="train-history-source"] button')].find(b => b.textContent === "Apple Health")!;
  await act(async () => pill.click());
}
const status = () => document.querySelector<HTMLElement>('[data-testid="train-health-status"]')!;

describe("mobile workout sync", () => {
  it("lets a typed workout use the selected Health interval without creating a quick-log duplicate", async () => {
    setAppleHealthEnabled(true);
    await mount("type");
    const field = document.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Bench press 60kg 3x8");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Review workout");
    expect(document.body.textContent).toContain("Log separate workout");
    await click("WHOOP");
    await click("Add sets to workout");
    const saved = readTraining().sessions;
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe(session.id);
    expect(sessionMinutes(saved[0])).toBe(55);
    expect(saved[0].exercises[0].sets).toHaveLength(3);
    expect(saved[0].exercises[0].sets[0].completedAt).toBe(session.endedAt);
  });

  it("waits for connection, shows both surfaces and never stores an unedited reading", async () => {
    await mount();
    expect(native).not.toHaveBeenCalled();
    expect(requestAccess).not.toHaveBeenCalled();
    await showHealth();
    await click("Connect");
    expect(requestAccess).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("WHOOP");
    expect(document.body.textContent).toContain("55 min · 311 active kcal · 128 bpm avg");
    expect(document.body.textContent).toContain("Trained today");
    await click("Add sets");
    expect(push).toHaveBeenCalledWith({ name: "edit-session", id: session.id });
    expect(readTraining().sessions).toEqual([]);
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toContain("WHOOP");
    await act(async () => { setAppleHealthReadOn("activeEnergy", false); });
    expect(native).toHaveBeenLastCalledWith({ includeEnergy: false });
    expect(document.body.textContent).not.toContain("active kcal");
    await act(async () => { setAppleHealthReadOn("workouts", false); });
    expect(document.body.textContent).toContain("Imports are off");
    expect(document.body.textContent).not.toContain("Trained today");
  });

  it("handles empty or denied reads, retry and foreground sync without reviving data after disconnect", async () => {
    setAppleHealthEnabled(true);
    native.mockResolvedValueOnce({ workouts: [] }).mockRejectedValueOnce(new Error("locked"));
    await mount();
    await showHealth();
    expect(document.body.textContent).toContain("No workouts found");
    await click("Refresh");
    expect(document.body.textContent).toContain("Couldn’t read workouts");
    await click("Try again");
    expect(document.body.textContent).toContain("WHOOP");
    let finish!: (value: unknown) => void;
    native.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { setAppleHealthEnabled(false); finish({ workouts: [sample] }); });
    expect(document.body.textContent).not.toContain("311 active kcal");
    expect(document.body.textContent).toContain("Connect");
  });

  it("attaches sets with the real picker and preserves an active draft, including on undo", async () => {
    setAppleHealthEnabled(true);
    const draft = startDraft("kg");
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    await mount(true);
    await click("Add exercises");
    await click("Leg press");
    await click("Add 1 exercise");
    expect(document.querySelector<HTMLButtonElement>(".tr-edit-sticky button")?.disabled).toBe(true);
    fill("Reps for Leg press set 1", "8");
    fill("Weight for Leg press set 1", "100");
    await click("Add set");
    await click("Save changes");
    const saved = readTraining();
    expect(saved.sessions).toHaveLength(1);
    expect(saved.sessions[0]).toMatchObject({ id: session.id, startedAt: session.startedAt, endedAt: session.endedAt, durationSeconds: 3300 });
    expect(saved.sessions[0].exercises[0].sets.map(s => s.reps)).toEqual([8, 8]);
    expect(saved.draft?.id).toBe(draft.id);
    expect(back).toHaveBeenCalledOnce();
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toContain("averageBpm");
    expect(workoutTimeline(saved.sessions, [row]).sessions).toHaveLength(1);
    await click("Undo");
    expect(readTraining().sessions).toEqual([]);
    expect(readTraining().draft?.id).toBe(draft.id);
  });

  it("renaming a Health import saves it as a local copy even with no sets", async () => {
    setAppleHealthEnabled(true);
    await mount(true);
    // Save is disabled with no sets and no changes.
    expect(document.querySelector<HTMLButtonElement>(".tr-edit-sticky button")?.disabled).toBe(true);
    // Renaming alone enables Save and persists a local copy.
    fill("Workout name", "Morning strength");
    expect(document.querySelector<HTMLButtonElement>(".tr-edit-sticky button")?.disabled).toBe(false);
    await click("Save changes");
    const saved = readTraining();
    expect(saved.sessions).toHaveLength(1);
    expect(saved.sessions[0].id).toBe(session.id);
    expect(saved.sessions[0].name).toBe("Morning strength");
    expect(saved.sessions[0].exercises).toHaveLength(0);
    expect(back).toHaveBeenCalledOnce();
    // The copy stays truthful: Health metrics are not written into local storage.
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toContain("averageBpm");
  });

  it("a note alone on a Health import can be saved, and the shown title is not stamped as a name", async () => {
    setAppleHealthEnabled(true);
    await mount(true);
    fill("Notes (optional)", "Felt easy");
    expect(document.querySelector<HTMLButtonElement>(".tr-edit-sticky button")?.disabled).toBe(false);
    await click("Save changes");
    const saved = readTraining();
    expect(saved.sessions).toHaveLength(1);
    expect(saved.sessions[0].note).toBe("Felt easy");
    expect(saved.sessions[0].name).toBe(session.name);
  });
});

describe("Apple Health inside History", () => {
  const samples = [
    { ...sample, id: "983A53C8-0000-4000-8000-000000000001", start: "2026-11-10T16:00:00Z", end: "2026-11-10T17:00:00Z", source: "WHOOP" },
    { ...sample, id: "983A53C8-0000-4000-8000-000000000002", start: "2026-11-09T16:00:00Z", end: "2026-11-09T17:00:00Z", source: "Garmin" },
    { ...sample, id: "983A53C8-0000-4000-8000-000000000003", start: "2026-11-08T16:00:00Z", end: "2026-11-08T17:00:00Z", source: "Fitbit" },
    { ...sample, id: "983A53C8-0000-4000-8000-000000000004", start: "2026-11-07T16:00:00Z", end: "2026-11-07T17:00:00Z", source: "Apple Watch" },
  ];

  it("sits with everything else until its pill narrows the list", async () => {
    setAppleHealthEnabled(true);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), sessions: [{ ...session, id: "mine", name: "Leg day",
      date: "2026-11-05", startedAt: "2026-11-05T16:00:00Z", endedAt: "2026-11-05T17:00:00Z",
      exercises: [{ exerciseId: "leg-press", sets: [{ id: "s", kind: "working", load: { amount: 100, unit: "kg" }, reps: 8, completedAt: "2026-11-05T16:30:00Z" }] }] }] }));
    await mount();
    expect(status()).toBeNull();
    expect(document.body.textContent).toContain("WHOOP");
    expect(document.body.textContent).toContain("Leg day");
    await showHealth();
    expect(document.body.textContent).toContain("WHOOP");
    expect(document.body.textContent).not.toContain("Leg day");
    await click("Mike");
    expect(status()).toBeNull();
    expect(document.body.textContent).toContain("Leg day");
    expect(document.querySelectorAll(".tr-health-row")).toHaveLength(0);
  });

  it("returns from Apple Health to All without hiding the imported workout", async () => {
    setAppleHealthEnabled(true);
    await mount();
    const active = () => document.querySelector('[data-testid="train-history-source"] button[aria-pressed="true"]');
    expect(active()?.textContent).toBe("All");
    await showHealth();
    expect(active()?.textContent).toBe("Apple Health");
    await click("All");
    expect(active()?.textContent).toBe("All");
    expect(status()).toBeNull();
    expect(document.body.textContent).toContain("WHOOP");
  });

  it("counts recent workouts and lists every one, newest first, with Refresh", async () => {
    setAppleHealthEnabled(true);
    native.mockResolvedValueOnce({ workouts: samples });
    await mount();
    await showHealth();
    expect(status().textContent).toContain("4 recent workouts");
    expect(status().textContent).toContain("Refresh");
    expect([...document.querySelectorAll(".tr-health-row")].map(r => r.textContent!.split(" · ")[0])).toEqual(["WHOOP", "Garmin", "Fitbit", "Apple Watch"]);
  });

  it("shows Not connected and a working Connect button", async () => {
    await mount();
    await showHealth();
    expect(status().textContent).toContain("Not connected");
    await click("Connect");
    expect(requestAccess).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("WHOOP");
  });

  it("has no source pills where Apple Health does not exist", async () => {
    delete cap.Capacitor;
    await mount();
    expect(document.querySelector('[data-testid="train-history-source"]')).toBeNull();
  });
});
