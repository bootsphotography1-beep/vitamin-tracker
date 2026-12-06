import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_HEALTH_PLUGIN_NAME,
  readAppleHealthSleepHeartRate,
  sanitizeAppleHealthSleepHeartRate,
  setAppleHealthEnabled,
} from "../src/lib/appleHealth";

function install(platform: string | null | undefined, plugin: Record<string, unknown> | null): void {
  const cap: Record<string, unknown> = { Plugins: plugin ? { [APPLE_HEALTH_PLUGIN_NAME]: plugin } : {} };
  if (platform !== undefined) cap.getPlatform = () => platform;
  (window as unknown as { Capacitor?: unknown }).Capacitor = cap;
}

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const night = {
  status: "ok",
  windowStartIso: "2026-12-03T18:00:00.000Z",
  windowEndIso: "2026-12-04T14:00:00.000Z",
  restingBpm: 54,
  samples: [
    { t: "2026-12-04T03:10:00.000Z", bpm: 52 },
    { t: "2026-12-04T01:00:00.000Z", bpm: 61.5 },
  ],
};

describe("sanitizeAppleHealthSleepHeartRate", () => {
  it("returns ordered { tMs, bpm } samples and the resting bpm", () => {
    expect(sanitizeAppleHealthSleepHeartRate(night)).toEqual({
      status: "ok",
      samples: [
        { tMs: Date.parse("2026-12-04T01:00:00.000Z"), bpm: 61.5 },
        { tMs: Date.parse("2026-12-04T03:10:00.000Z"), bpm: 52 },
      ],
      restingBpm: 54,
    });
  });

  it("drops unreadable samples and reads an all-bad payload as empty", () => {
    const out = sanitizeAppleHealthSleepHeartRate({
      status: "ok",
      restingBpm: -3,
      samples: [
        null,
        { t: "nope", bpm: 60 },
        { t: "2026-12-04T02:00:00Z", bpm: 0 },
        { t: "2026-12-04T02:00:00Z", bpm: -5 },
        { t: "2026-12-04T02:00:00Z", bpm: 999 },
        { t: "2026-12-04T02:00:00Z", bpm: Number.NaN },
        { t: "2026-12-04T02:00:00Z", bpm: "58" },
        { t: 5, bpm: 58 },
      ],
    });
    expect(out).toEqual({ status: "empty", samples: [] });
  });

  it("keeps the native status words and never invents samples", () => {
    expect(sanitizeAppleHealthSleepHeartRate({ status: "empty", samples: [] })).toEqual({ status: "empty", samples: [] });
    expect(sanitizeAppleHealthSleepHeartRate({ status: "denied", samples: [] })).toEqual({ status: "denied", samples: [] });
    expect(sanitizeAppleHealthSleepHeartRate({ status: "unavailable", samples: [] })).toEqual({ status: "unavailable", samples: [] });
    expect(sanitizeAppleHealthSleepHeartRate({ status: "denied", samples: [{ t: "2026-12-04T02:00:00Z", bpm: 60 }] }).samples).toEqual([]);
    expect(sanitizeAppleHealthSleepHeartRate(null)).toEqual({ status: "unavailable", samples: [] });
    expect(sanitizeAppleHealthSleepHeartRate("ok")).toEqual({ status: "unavailable", samples: [] });
    expect(sanitizeAppleHealthSleepHeartRate({ status: "ok" })).toEqual({ status: "empty", samples: [] });
  });
});

describe("readAppleHealthSleepHeartRate", () => {
  it("passes the local day to the bridge and returns sanitized samples", async () => {
    setAppleHealthEnabled(true);
    const read = vi.fn(async () => night);
    install("ios", { sleepHeartRate: read });
    const result = await readAppleHealthSleepHeartRate("2026-12-04");
    expect(read).toHaveBeenCalledWith({ date: "2026-12-04" });
    expect(result.status).toBe("ok");
    expect(result.samples).toHaveLength(2);
    expect(result.restingBpm).toBe(54);
  });

  it("surfaces denied and empty from the bridge", async () => {
    setAppleHealthEnabled(true);
    install("ios", { sleepHeartRate: vi.fn(async () => ({ status: "denied", samples: [] })) });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual({ status: "denied", samples: [] });
    install("ios", { sleepHeartRate: vi.fn(async () => ({ status: "empty", samples: [] })) });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual({ status: "empty", samples: [] });
  });

  it("is unavailable before opt-in, on bad dates, off native iOS and without the method", async () => {
    const read = vi.fn(async () => night);
    const unavailable = { status: "unavailable", samples: [] };
    install("ios", { sleepHeartRate: read });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual(unavailable);
    setAppleHealthEnabled(true);
    await expect(readAppleHealthSleepHeartRate("12/04/2026")).resolves.toEqual(unavailable);
    install("web", { sleepHeartRate: read });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual(unavailable);
    install("android", { sleepHeartRate: read });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual(unavailable);
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual(unavailable);
    expect(read).not.toHaveBeenCalled();
    install("ios", { availability: vi.fn() });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual(unavailable);
  });

  it("reads as unavailable when the bridge throws", async () => {
    setAppleHealthEnabled(true);
    install("ios", { sleepHeartRate: vi.fn(async () => { throw new Error("READ_FAILED"); }) });
    await expect(readAppleHealthSleepHeartRate("2026-12-04")).resolves.toEqual({ status: "unavailable", samples: [] });
  });
});
