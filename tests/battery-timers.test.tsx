// @vitest-environment happy-dom
/** Battery pass (web layer): timers that rest while the page is hidden, and
 *  Apple Health reads that share one bridge question instead of each asking.
 *
 *  A workout with a Bluetooth wearable keeps this JS alive behind the lock
 *  screen, so every interval that ignores visibility costs real battery. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LatticeLoader } from "../src/components/motion/LatticeLoader";
import {
  APPLE_HEALTH_PLUGIN_NAME,
  APPLE_HEALTH_READ_CACHE_MS,
  clearAppleHealthReadCache,
  readAppleHealthSleep,
  setAppleHealthEnabled,
} from "../src/lib/appleHealth";
import { APPLE_HEALTH_READS_EVENT } from "../src/lib/appleHealthReads";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let hidden = false;
function setHidden(next: boolean) {
  hidden = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  clearAppleHealthReadCache();
});

describe("LatticeLoader stopwatch rests while the page is hidden", () => {
  beforeEach(() => {
    hidden = false;
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
    });
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  });

  function mountLoader() {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(createElement(LatticeLoader, { label: "Thinking" }));
    });
    return {
      host,
      timer: host.querySelector<HTMLElement>(".ll-timer")!,
      unmount: () => act(() => root.unmount()),
    };
  }

  it("paints while visible, rests while hidden, and catches up once on return", () => {
    const mounted = mountLoader();
    try {
      expect(mounted.timer.textContent).toBe("0.0s");
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(mounted.timer.textContent).toBe("0.5s");

      // Hidden: the 100 ms stopwatch rests, however long the page stays hidden.
      setHidden(true);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(mounted.timer.textContent).toBe("0.5s");

      // Returning runs the tick once, straight onto the right elapsed time.
      setHidden(false);
      expect(mounted.timer.textContent).toBe("1m 0.5s");
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(mounted.timer.textContent).toBe("1m 0.6s");
    } finally {
      mounted.unmount();
    }
  });

  it("keeps a caller-owned elapsed clock untouched (no interval of its own)", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(createElement(LatticeLoader, { label: "Thinking", elapsed: 12.3 }));
    });
    try {
      const timer = host.querySelector<HTMLElement>(".ll-timer")!;
      expect(timer.textContent).toBe("12.3s");
      setHidden(true);
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      setHidden(false);
      expect(timer.textContent).toBe("12.3s");
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("Apple Health passive reads share one bridge question", () => {
  interface FakeHealth {
    availability: ReturnType<typeof vi.fn>;
    requestAccess: ReturnType<typeof vi.fn>;
    sleepDuration: ReturnType<typeof vi.fn>;
  }

  let plugin: FakeHealth;
  let clockBase = 1_900_000_000_000;

  beforeEach(() => {
    vi.useFakeTimers();
    clockBase += 1_000_000;
    vi.setSystemTime(clockBase);
    window.localStorage.clear();
    plugin = {
      availability: vi.fn(async () => ({ available: true })),
      requestAccess: vi.fn(async () => undefined),
      sleepDuration: vi.fn(async () => ({ minutes: 444 })),
    };
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { [APPLE_HEALTH_PLUGIN_NAME]: plugin },
    };
    setAppleHealthEnabled(true);
    clearAppleHealthReadCache();
  });

  it("shares one in-flight read between concurrent passive callers", async () => {
    let release!: (value: { minutes: number }) => void;
    plugin.sleepDuration.mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; }),
    );
    const first = readAppleHealthSleep("2026-12-21", { passive: true });
    const second = readAppleHealthSleep("2026-12-21", { passive: true });
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(1);
    release({ minutes: 444 });
    await expect(first).resolves.toBe(444);
    await expect(second).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(1);
  });

  it("reuses a succeeded read for a passive refresh within the cache window, then asks again", async () => {
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(1);

    // A screen reopening a moment later: served from the share, no bridge call.
    vi.advanceTimersByTime(30_000);
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(1);

    // Past the window the refresh asks the bridge again.
    vi.advanceTimersByTime(APPLE_HEALTH_READ_CACHE_MS);
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);
  });

  it("never answers a plain read from the share: every explicit read asks the bridge", async () => {
    await expect(readAppleHealthSleep("2026-12-21")).resolves.toBe(444);
    await expect(readAppleHealthSleep("2026-12-21")).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);
    // …and its result is what a later passive refresh reuses.
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);
  });

  it("forgets the share on an enable or read-prefs event", async () => {
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event(APPLE_HEALTH_READS_EVENT));
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);

    setAppleHealthEnabled(true);
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(3);
  });

  it("clearAppleHealthReadCache() forgets shared results on demand", async () => {
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    clearAppleHealthReadCache();
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);
  });

  it("never keeps a failed read: the next passive refresh asks again", async () => {
    plugin.sleepDuration.mockRejectedValueOnce(new Error("locked")).mockResolvedValueOnce({ minutes: 500 });
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBeNull();
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(500);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);
  });

  it("keys the share per question: another night is another read", async () => {
    await expect(readAppleHealthSleep("2026-12-21", { passive: true })).resolves.toBe(444);
    await expect(readAppleHealthSleep("2026-12-20", { passive: true })).resolves.toBe(444);
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(2);
    expect(plugin.sleepDuration).toHaveBeenNthCalledWith(2, { date: "2026-12-20" });
  });
});
