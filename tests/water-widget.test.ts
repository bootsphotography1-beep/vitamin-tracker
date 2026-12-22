import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayKey } from "../src/lib/dates";
import { addWater, hydrationDay, loadHydration, resetHydrationForTests } from "../src/lib/hydration";
import { startWaterWidgetSync } from "../src/lib/waterWidget";

/* The home-screen Water widget keeps its taps until the app has logged them: each one lands once, with the day and
 * time it was made, and is then taken off the widget's queue. */

type Tap = { id: string; date: string; ml: number; at: number };
let queue: unknown[] = [];
let calls: Record<string, unknown>[] = [];
let stop: (() => void) | null = null;

function install() {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "ios",
    Plugins: { MikeNotifications: { syncWaterWidget: vi.fn(async ({ state, taken }: { state: Record<string, unknown>; taken: string[] }) => {
      calls.push(state);
      queue = queue.filter(tap => !taken.includes((tap as Tap)?.id));
      return { taps: [...queue] };
    }) } },
  };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const total = () => hydrationDay(loadHydration(), todayKey()).totalMl;

beforeEach(() => { localStorage.clear(); resetHydrationForTests(); queue = []; calls = []; });
afterEach(() => {
  stop?.(); stop = null;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe("water widget sync", () => {
  it("does nothing on the web", async () => {
    stop = startWaterWidgetSync();
    addWater(250, todayKey());
    await settle();
    expect(calls).toHaveLength(0);
    expect(total()).toBe(250);
  });

  it("logs the widget's taps once and takes them off its queue", async () => {
    install();
    queue = [{ id: "t1", date: todayKey(), ml: 250, at: Date.now() - 1000 }, { id: "t2", date: todayKey(), ml: 500, at: Date.now() }];
    stop = startWaterWidgetSync();
    await settle();
    expect(total()).toBe(750);
    expect(queue).toHaveLength(0);
    expect(calls.at(-1)).toMatchObject({ date: todayKey(), totalMl: 750 });

    // The same tap handed over again (the app closed before the widget heard back) is not logged twice.
    queue = [{ id: "t1", date: todayKey(), ml: 250, at: Date.now() }];
    window.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(total()).toBe(750);
    expect(queue).toHaveLength(0);
  });

  it("clears a tap it cannot read instead of keeping it forever", async () => {
    install();
    queue = [{ id: "bad", date: todayKey(), ml: "a lot" }];
    stop = startWaterWidgetSync();
    await settle();
    expect(total()).toBe(0);
    expect(queue).toHaveLength(0);
  });

  it("sends the new total after a drink is logged in the app", async () => {
    install();
    stop = startWaterWidgetSync();
    await settle();
    addWater(350, todayKey());
    await settle();
    expect(calls.at(-1)).toMatchObject({ totalMl: 350 });
  });
});
