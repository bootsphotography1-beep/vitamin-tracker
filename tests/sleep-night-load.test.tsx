import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SleepAnalysisScreen } from "../src/components/SleepAnalysisScreen";
import { APPLE_HEALTH_ENABLED_KEY, setAppleHealthEnabled } from "../src/lib/appleHealth";
import { setAppleHealthReadOn } from "../src/lib/appleHealthReads";
import { createSleepNightStore } from "../src/lib/sleepNightCache";
import type { SleepNightData } from "../src/lib/sleepAnalysis";
import { addDays, todayKey } from "../src/lib/dates";

/* Sleep Details shows a night as soon as that night's stages are in, and keeps each night for this visit
 * without ever showing it for another day, another account, or after Apple Health is switched off. */

const at = (date: string, hour: number) => new Date(`${date}T00:00:00`).getTime() + hour * 3_600_000;
const stages = (date: string) => ({
  status: "ready" as const,
  segments: [
    { stage: "core" as const, startMs: at(date, -1), endMs: at(date, 3) },
    { stage: "deep" as const, startMs: at(date, 3), endMs: at(date, 6) },
  ],
});
const heartRate = (date: string) => ({ status: "ok" as const, samples: [{ tMs: at(date, 1), bpm: 57 }, { tMs: at(date, 4), bpm: 52 }] });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });

const today = todayKey();
const past = addDays(today, -3);
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function reader() {
  return {
    stages: vi.fn(async (d: string) => stages(d)),
    heartRate: vi.fn(async (d: string) => heartRate(d)),
    beforeHeartRate: vi.fn(async () => undefined),
  };
}
function store(r: ReturnType<typeof reader>) {
  return createSleepNightStore({ readStages: r.stages, readHeartRate: r.heartRate, beforeHeartRate: r.beforeHeartRate });
}

describe("Sleep Details first content", () => {
  it("shows the night when its stages land, before its heart rate and the other nights", async () => {
    const hr = deferred<ReturnType<typeof heartRate>>();
    const r = reader();
    r.heartRate.mockImplementation(() => hr.promise);
    const nights = store(r);
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(SleepAnalysisScreen, {
      date: today, today, onBack: () => undefined, onChangeNight: () => undefined,
      loadNight: nights.load("a"), peekNight: nights.peek("a"),
    })));
    await tick();
    expect(host.querySelector('[data-testid="sa-summary"]')).not.toBeNull();
    // The heart-rate card holds its place; nothing claims there is no heart rate yet.
    expect(host.querySelector('[data-testid="sa-hr-card"]')?.getAttribute("aria-busy")).toBe("true");
    expect(host.querySelector('[data-testid="sa-no-hr-note"]')).toBeNull();
    await act(async () => { hr.resolve(heartRate(today)); });
    await tick();
    expect(host.querySelector('[data-testid="sa-lowest"]')?.textContent).toContain("52 bpm");
  });

  it("asks for the other nights only after the selected one has its stages", async () => {
    const first = deferred<ReturnType<typeof stages>>();
    const r = reader();
    r.stages.mockImplementation((d) => (d === today ? first.promise : Promise.resolve(stages(d))));
    const nights = store(r);
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(SleepAnalysisScreen, {
      date: today, today, onBack: () => undefined, onChangeNight: () => undefined, loadNight: nights.load("a"), peekNight: nights.peek("a"),
    })));
    await tick();
    expect(r.stages.mock.calls.map((c) => c[0])).toEqual([today]);
    await act(async () => { first.resolve(stages(today)); });
    await tick();
    expect(r.stages).toHaveBeenCalledTimes(7);
  });
});

describe("Sleep night cache", () => {
  it("serves a past night without reading again, and refreshes last night quietly", async () => {
    const r = reader();
    const nights = store(r);
    const load = nights.load("a");
    await load(past);
    await load(past);
    expect(r.stages).toHaveBeenCalledTimes(1);

    await load(today);
    const partial = vi.fn();
    expect(nights.peek("a")(today)?.stages.status).toBe("ready");
    await load(today, partial);
    expect(r.stages).toHaveBeenCalledTimes(3);
    // A refresh never takes a shown night back to "heart rate loading".
    expect(partial).not.toHaveBeenCalled();
  });

  it("keeps the night it has when a refresh cannot read", async () => {
    const r = reader();
    const nights = store(r);
    await nights.load("a")(today);
    r.stages.mockImplementation(async () => ({ status: "unavailable", segments: [] }) as never);
    const again = await nights.load("a")(today);
    expect(again.stages.status).toBe("ready");
  });

  it("never serves another day, another account, or a switched-off read", async () => {
    const r = reader();
    const nights = store(r);
    const load = (scope: string, date: string) => nights.load(scope)(date);
    await load("a", past);
    expect(nights.peek("a")(addDays(past, 1))).toBeUndefined();
    expect(nights.peek("b")(past)).toBeUndefined();
    expect(nights.peek("a")(past)).toBeUndefined(); // the other account's look emptied it

    await load("a", past);
    setAppleHealthReadOn("sleep", false);
    expect(nights.peek("a")(past)).toBeUndefined();
    setAppleHealthReadOn("sleep", true);
    expect(nights.peek("a")(past)).toBeUndefined();

    await load("a", past);
    setAppleHealthEnabled(false);
    expect(nights.peek("a")(past)).toBeUndefined();
    expect((await load("a", past)).connected).toBe(false);
    setAppleHealthEnabled(true);
    expect(nights.peek("a")(past)).toBeUndefined();
  });

  it("drops a read that was still running when Apple Health was disconnected", async () => {
    const slow = deferred<ReturnType<typeof stages>>();
    const r = reader();
    r.stages.mockImplementation(() => slow.promise);
    const nights = store(r);
    const running = nights.load("a")(past);
    setAppleHealthEnabled(false);
    setAppleHealthEnabled(true);
    slow.resolve(stages(past));
    await running;
    expect(nights.peek("a")(past)).toBeUndefined();
  });
});
