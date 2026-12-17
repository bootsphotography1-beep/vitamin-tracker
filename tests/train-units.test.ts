import { afterEach, describe, expect, it, vi } from "vitest";
import {
  convert,
  deviceDefaultUnit,
  deviceRegion,
  displayLoad,
  formatAmount,
  kgToDisplayHalf,
  kgToDisplayWhole,
  localeRegion,
  loggedInNote,
  roundHalf,
  roundWhole,
  unitForRegion,
  unitLabel,
  volumeIn,
} from "../src/lib/train/units";
import { LB_TO_KG } from "../src/lib/train/progress";
import type { TypedLoad } from "../src/lib/train/types";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** Mock navigator.languages (and optionally the Intl fallback locale). */
function mockLocale(languages: string[], intlLocale = "en-US") {
  Object.defineProperty(navigator, "languages", {
    value: languages,
    configurable: true,
  });
  Object.defineProperty(navigator, "language", {
    value: languages[0] ?? "",
    configurable: true,
  });
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
    (() => ({
      resolvedOptions: () => ({ locale: intlLocale }),
    })) as never,
  );
}

describe("region default unit", () => {
  it.each(["US", "LR", "MM"])("region %s defaults to lb", (region) => {
    expect(unitForRegion(region)).toBe("lb");
  });

  it.each(["GB", "DE", "CA", "AU"])("region %s defaults to kg", (region) => {
    expect(unitForRegion(region)).toBe("kg");
  });

  it("region matching is case-insensitive", () => {
    expect(unitForRegion("us")).toBe("lb");
    expect(unitForRegion("gb")).toBe("kg");
  });

  it('a bare "en" tag has no region and defaults to kg', () => {
    expect(localeRegion("en")).toBe("");
    expect(unitForRegion(localeRegion("en"))).toBe("kg");
  });

  it.each([
    ["en-US", "US"],
    ["en-GB", "GB"],
    ["de-DE", "DE"],
    ["en-CA", "CA"],
    ["en-AU", "AU"],
    ["es-419", "419"],
  ])("localeRegion(%s) is %s", (tag, region) => {
    expect(localeRegion(tag)).toBe(region);
  });

  it("localeRegion handles empty/missing tags", () => {
    expect(localeRegion("")).toBe("");
    expect(localeRegion(undefined)).toBe("");
    expect(localeRegion(null)).toBe("");
  });

  it("deviceDefaultUnit reads the region from navigator.languages", () => {
    mockLocale(["en-US"]);
    expect(deviceRegion()).toBe("US");
    expect(deviceDefaultUnit()).toBe("lb");
  });

  it("deviceDefaultUnit is kg for GB/DE/CA/AU first languages", () => {
    for (const [tag, region] of [
      ["en-GB", "GB"],
      ["de-DE", "DE"],
      ["en-CA", "CA"],
      ["en-AU", "AU"],
    ] as const) {
      mockLocale([tag]);
      expect(deviceRegion()).toBe(region);
      expect(deviceDefaultUnit()).toBe("kg");
    }
  });

  it('deviceDefaultUnit is kg when the only tag is bare "en" (no region anywhere)', () => {
    mockLocale(["en"], "en");
    expect(deviceRegion()).toBe("");
    expect(deviceDefaultUnit()).toBe("kg");
  });

  it("deviceDefaultUnit skips a regionless first tag and uses the next tag with a region", () => {
    mockLocale(["en", "en-US"], "en-GB");
    expect(deviceRegion()).toBe("US");
    expect(deviceDefaultUnit()).toBe("lb");
  });

  it("deviceDefaultUnit falls back to Intl when navigator tags carry no region", () => {
    mockLocale(["en"], "en-AU");
    expect(deviceRegion()).toBe("AU");
    expect(deviceDefaultUnit()).toBe("kg");
  });
});

describe("unitLabel and convert", () => {
  it('labels are "kg" and "lbs"', () => {
    expect(unitLabel("kg")).toBe("kg");
    expect(unitLabel("lb")).toBe("lbs");
  });

  it("converts at full precision and is the identity within a unit", () => {
    expect(convert(30, "kg", "kg")).toBe(30);
    expect(convert(100, "lb", "lb")).toBe(100);
    expect(convert(30, "kg", "lb")).toBeCloseTo(30 / LB_TO_KG, 10);
    expect(convert(66, "lb", "kg")).toBeCloseTo(66 * LB_TO_KG, 10);
  });
});

describe("roundHalf / roundWhole", () => {
  it("kg to lbs single loads: 30 kg -> 66 lbs, 28 kg -> 61.5, 95 kg -> 209.5", () => {
    expect(roundHalf(convert(30, "kg", "lb"))).toBe(66);
    expect(roundHalf(convert(28, "kg", "lb"))).toBe(61.5);
    expect(roundHalf(convert(95, "kg", "lb"))).toBe(209.5);
    // Same expectations via the display helper.
    expect(kgToDisplayHalf(30, "lb")).toBe(66);
    expect(kgToDisplayHalf(28, "lb")).toBe(61.5);
    expect(kgToDisplayHalf(95, "lb")).toBe(209.5);
  });

  it("exact .25/.75 boundaries round up (half away from zero for positives)", () => {
    expect(roundHalf(0.25)).toBe(0.5);
    expect(roundHalf(0.75)).toBe(1);
    expect(roundHalf(2.25)).toBe(2.5);
    expect(roundHalf(2.75)).toBe(3);
    expect(roundHalf(61.25)).toBe(61.5);
    expect(roundHalf(61.75)).toBe(62);
  });

  it("values just below a boundary round down", () => {
    expect(roundHalf(0.24)).toBe(0);
    expect(roundHalf(0.74)).toBe(0.5);
    expect(roundHalf(66.24)).toBe(66);
    expect(roundHalf(66.26)).toBe(66.5);
  });

  it("whole totals: 18,420 kg -> 40,609 lbs and 220 kg -> 485 lbs", () => {
    expect(kgToDisplayWhole(18420, "lb")).toBe(40609);
    expect(kgToDisplayWhole(220, "lb")).toBe(485);
    expect(roundWhole(40609.148)).toBe(40609);
    expect(roundWhole(485.017)).toBe(485);
    expect(roundWhole(2.5)).toBe(3);
  });
});

describe("formatAmount", () => {
  it("groups thousands and drops a trailing .0", () => {
    expect(formatAmount(66)).toBe("66");
    expect(formatAmount(61.5)).toBe("61.5");
    expect(formatAmount(1250)).toBe("1,250");
    expect(formatAmount(40609)).toBe("40,609");
  });
});

describe("displayLoad", () => {
  it("same unit: not approx, exact amount, no ≈ in text", () => {
    const d = displayLoad({ amount: 30, unit: "kg" }, "kg");
    expect(d.amount).toBe(30);
    expect(d.unit).toBe("kg");
    expect(d.approx).toBe(false);
    expect(d.loggedIn).toBe("kg");
    expect(d.text).toBe("30 kg");
  });

  it("different unit: approx true, loggedIn is the stored unit, text has ≈ and lbs", () => {
    const d = displayLoad({ amount: 30, unit: "kg" }, "lb");
    expect(d.amount).toBe(66);
    expect(d.unit).toBe("lb");
    expect(d.approx).toBe(true);
    expect(d.loggedIn).toBe("kg");
    expect(d.text).toBe("≈66 lbs");
  });

  it("lb stored shown in kg rounds the converted load to 0.5", () => {
    const d = displayLoad({ amount: 100, unit: "lb" }, "kg");
    expect(d.amount).toBe(45.5); // 45.359 kg -> 45.5
    expect(d.approx).toBe(true);
    expect(d.loggedIn).toBe("lb");
    expect(d.text).toBe("≈45.5 kg");
  });

  it("never mutates the input load (deep-frozen input)", () => {
    const load: TypedLoad = deepFreeze({ amount: 28, unit: "kg" });
    const before = JSON.stringify(load);
    const d = displayLoad(load, "lb");
    expect(d.amount).toBe(61.5);
    expect(JSON.stringify(load)).toBe(before);
    expect(load).toEqual({ amount: 28, unit: "kg" });
  });
});

describe("loggedInNote", () => {
  it("is empty when everything matches the display unit", () => {
    expect(loggedInNote(["kg", "kg"], "kg")).toBe("");
    expect(loggedInNote([], "lb")).toBe("");
  });

  it('names the other unit: "logged in kg"', () => {
    expect(loggedInNote(["kg", "lb"], "lb")).toBe("logged in kg");
    expect(loggedInNote(["lb"], "kg")).toBe("logged in lbs");
  });

  it("deduplicates repeated units", () => {
    expect(loggedInNote(["kg", "kg", "lb"], "lb")).toBe("logged in kg");
  });
});

describe("volumeIn", () => {
  it("converts each set at full precision before summing (no per-set rounding)", () => {
    // 1 kg x 1 rep three times. Full precision: 3 x 2.20462... = 6.61387...
    // Rounding each set to 0.5 first would give 3 x 2.0 = 6.
    const sets = [
      { load: { amount: 1, unit: "kg" as const }, reps: 1 },
      { load: { amount: 1, unit: "kg" as const }, reps: 1 },
      { load: { amount: 1, unit: "kg" as const }, reps: 1 },
    ];
    const total = volumeIn(sets, "lb");
    expect(total).toBeCloseTo(3 / LB_TO_KG, 10);
    expect(total).not.toBe(6);
  });

  it("example: 220 kg total in lbs is 485.017 unrounded, rounding only at the end", () => {
    const total = volumeIn([{ load: { amount: 220, unit: "kg" }, reps: 1 }], "lb");
    expect(total).toBeCloseTo(220 / LB_TO_KG, 10);
    expect(roundWhole(total)).toBe(485);
  });

  it("sums mixed units and multiplies by reps; null loads contribute nothing", () => {
    const sets = [
      { load: { amount: 100, unit: "kg" as const }, reps: 5 },
      { load: { amount: 220, unit: "lb" as const }, reps: 5 },
      { load: null, reps: 10 },
    ];
    expect(volumeIn(sets, "kg")).toBeCloseTo(500 + 220 * LB_TO_KG * 5, 10);
    expect(volumeIn(sets, "lb")).toBeCloseTo(500 / LB_TO_KG + 1100, 10);
  });

  it("empty input is 0", () => {
    expect(volumeIn([], "kg")).toBe(0);
  });
});
