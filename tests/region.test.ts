/* The app region (src/lib/region.ts) and every region check routed through it.
 * With no override set, each consumer must behave exactly as it did before
 * the override existed; with an override, the override wins except where the
 * person made an explicit per-item choice. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REGION_CODES,
  REGION_STORAGE_KEY,
  appRegion,
  detectedRegion,
  isRegionCode,
  regionDisplayName,
  regionFromLocaleTag,
  regionOverride,
  setRegionOverride,
} from "../src/lib/region";
import {
  appLabelRegion,
  deviceLabelRegion,
  labelRegionForCountry,
  preferredLabelRegion,
  rememberLabelRegion,
} from "../src/lib/labelRegion";
import { GLUCOSE_UNIT_KEY, defaultGlucoseUnit, loadGlucoseUnit, saveGlucoseUnit } from "../src/lib/glucose";
import {
  deviceDefaultUnit,
  deviceRegion,
  followedUnitForRegionChange,
  localeRegion,
  unitForRegion,
} from "../src/lib/train/units";
import {
  loadHeightUnitSystem,
  loadUnitSystem,
  saveHeightUnitSystem,
  saveUnitSystem,
  unitSystemForRegion,
} from "../src/components/nutrition-setup/units";

function mockLanguage(language: string, languages?: string[]) {
  Object.defineProperty(navigator, "language", { value: language, configurable: true });
  Object.defineProperty(navigator, "languages", { value: languages ?? (language ? [language] : []), configurable: true });
}

/** Mock the Intl fallback locale and time zone (the last-resort detection). */
function mockIntl(locale: string, timeZone = "America/New_York") {
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
    (() => ({ resolvedOptions: () => ({ locale, timeZone }) })) as never,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  mockLanguage("en-US");
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("region detection", () => {
  it("reads the region from a locale tag, and only an explicit region counts", () => {
    expect(regionFromLocaleTag("en-US")).toBe("US");
    expect(regionFromLocaleTag("de-DE")).toBe("DE");
    expect(regionFromLocaleTag("es-419")).toBe("419");
    expect(regionFromLocaleTag("en")).toBe("");
    expect(regionFromLocaleTag("fr")).toBe("");
    expect(regionFromLocaleTag("")).toBe("");
    expect(regionFromLocaleTag(null)).toBe("");
  });

  it("detectedRegion prefers navigator.languages, then navigator.language, then Intl", () => {
    mockLanguage("en-US", ["fr-FR", "en-US"]);
    expect(detectedRegion()).toBe("FR");
    mockLanguage("en-GB", ["en-GB"]);
    expect(detectedRegion()).toBe("GB");
    mockLanguage("", []);
    mockIntl("en-AU");
    expect(detectedRegion()).toBe("AU");
    mockIntl("en");
    expect(detectedRegion()).toBe("");
  });

  it("keeps train's localeRegion and deviceRegion behaviour identical", () => {
    expect(localeRegion("en-US")).toBe("US");
    expect(localeRegion("en")).toBe("");
    mockLanguage("en-GB");
    expect(deviceRegion()).toBe("GB");
  });
});

describe("the override", () => {
  it("is null by default and appRegion follows the detected region", () => {
    mockLanguage("en-GB");
    expect(regionOverride()).toBeNull();
    expect(appRegion()).toBe("GB");
  });

  it("stores a validated code and wins over the detected region", () => {
    mockLanguage("en-GB");
    setRegionOverride("DE");
    expect(regionOverride()).toBe("DE");
    expect(window.localStorage.getItem(REGION_STORAGE_KEY)).toBe("DE");
    expect(appRegion()).toBe("DE");
  });

  it("clears with null and with an invalid code", () => {
    setRegionOverride("DE");
    setRegionOverride(null);
    expect(regionOverride()).toBeNull();
    expect(window.localStorage.getItem(REGION_STORAGE_KEY)).toBeNull();
    setRegionOverride("XX");
    expect(regionOverride()).toBeNull();
  });

  it("ignores an invalid stored value", () => {
    mockLanguage("en-GB");
    window.localStorage.setItem(REGION_STORAGE_KEY, "ZZ");
    expect(regionOverride()).toBeNull();
    expect(appRegion()).toBe("GB");
    window.localStorage.setItem(REGION_STORAGE_KEY, "de");
    expect(regionOverride()).toBeNull();
  });

  it("validates ISO alpha-2 codes", () => {
    expect(isRegionCode("US")).toBe(true);
    expect(isRegionCode("DE")).toBe(true);
    expect(isRegionCode("XX")).toBe(false);
    expect(isRegionCode("de")).toBe(false);
    expect(isRegionCode("USA")).toBe(false);
    expect(isRegionCode(null)).toBe(false);
    expect(REGION_CODES.length).toBe(249);
    expect(REGION_CODES).toContain("US");
    expect(REGION_CODES).toContain("DE");
    expect(REGION_CODES).toContain("GB");
  });

  it("survives blocked storage for the session", () => {
    const real = window.localStorage;
    const blocked = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    Object.defineProperty(window, "localStorage", { value: blocked, configurable: true });
    try {
      setRegionOverride("FR");
      expect(regionOverride()).toBe("FR");
      expect(appRegion()).toBe("FR");
      setRegionOverride(null);
      expect(regionOverride()).toBeNull();
    } finally {
      Object.defineProperty(window, "localStorage", { value: real, configurable: true });
    }
  });

  it("keeps the new choice for the session when storage is full", () => {
    setRegionOverride("DE");
    const real = window.localStorage;
    const full = { getItem: () => "DE", setItem: () => { throw new Error("quota"); }, removeItem: () => {} };
    Object.defineProperty(window, "localStorage", { value: full, configurable: true });
    try {
      setRegionOverride("FR");
      expect(appRegion()).toBe("FR");
    } finally {
      Object.defineProperty(window, "localStorage", { value: real, configurable: true });
      setRegionOverride(null);
    }
  });

  it("reads a change another tab made (storage event)", () => {
    setRegionOverride("DE");
    window.localStorage.setItem(REGION_STORAGE_KEY, "FR");
    const event = new Event("storage");
    Object.defineProperty(event, "key", { value: REGION_STORAGE_KEY });
    window.dispatchEvent(event);
    expect(regionOverride()).toBe("FR");
    expect(appRegion()).toBe("FR");
  });
});

describe("label region routing", () => {
  it("matches deviceLabelRegion exactly with no override, time-zone fallback included", () => {
    const cases: [string, string, string][] = [
      // navigator.language, Intl time zone, expected label region
      ["en-US", "America/New_York", "US"],
      ["fr-CA", "America/Toronto", "CA"],
      ["en-GB", "Europe/London", "EU"],
      ["de-DE", "Europe/Berlin", "EU"],
      ["en-NZ", "Pacific/Auckland", "AU"],
      ["en-AU", "Australia/Sydney", "AU"],
      ["es-US", "America/New_York", "US"],
      ["", "Europe/Berlin", "EU"],
      ["", "America/Toronto", "CA"],
      ["", "Australia/Sydney", "AU"],
      ["", "America/New_York", "US"],
    ];
    for (const [language, timeZone, expected] of cases) {
      mockLanguage(language);
      mockIntl("en-US", timeZone);
      expect(deviceLabelRegion()).toBe(expected);
      expect(appLabelRegion()).toBe(expected);
      expect(preferredLabelRegion()).toBe(expected);
    }
  });

  it("maps an override country to a label region explicitly", () => {
    mockLanguage("en-US");
    expect(labelRegionForCountry("US")).toBe("US");
    expect(labelRegionForCountry("CA")).toBe("CA");
    expect(labelRegionForCountry("AU")).toBe("AU");
    expect(labelRegionForCountry("NZ")).toBe("AU");
    expect(labelRegionForCountry("GB")).toBe("EU");
    expect(labelRegionForCountry("de")).toBe("EU");
    expect(labelRegionForCountry("JP")).toBeNull();
    setRegionOverride("DE");
    expect(appLabelRegion()).toBe("EU");
    setRegionOverride("AU");
    expect(appLabelRegion()).toBe("AU");
    setRegionOverride("CA");
    expect(appLabelRegion()).toBe("CA");
  });

  it("keeps the device detection for countries outside the four formats", () => {
    mockLanguage("en-US");
    mockIntl("en-US", "America/New_York");
    setRegionOverride("JP");
    expect(appLabelRegion()).toBe("US");
    setRegionOverride("BR");
    expect(appLabelRegion()).toBe("US");
  });

  it("lets an explicit per-item label choice win over the override", () => {
    mockLanguage("en-US");
    setRegionOverride("DE");
    expect(preferredLabelRegion()).toBe("EU");
    rememberLabelRegion("US");
    expect(preferredLabelRegion()).toBe("US");
    rememberLabelRegion(null);
    expect(preferredLabelRegion()).toBe("EU");
  });
});

describe("glucose unit routing", () => {
  it("matches the old locale detection with no override, maximize included", () => {
    mockLanguage("en-GB");
    expect(defaultGlucoseUnit()).toBe("mmol/L");
    mockLanguage("en-US");
    expect(defaultGlucoseUnit()).toBe("mg/dL");
    // A language-only tag still maximizes to its likely region, as before.
    mockLanguage("ms");
    expect(defaultGlucoseUnit()).toBe("mmol/L");
    mockLanguage("fr");
    expect(defaultGlucoseUnit()).toBe("mg/dL");
  });

  it("follows the override when one is set", () => {
    mockLanguage("en-GB");
    setRegionOverride("US");
    expect(defaultGlucoseUnit()).toBe("mg/dL");
    setRegionOverride("GB");
    expect(defaultGlucoseUnit()).toBe("mmol/L");
    mockLanguage("en-US");
    setRegionOverride("AU");
    expect(defaultGlucoseUnit()).toBe("mmol/L");
  });

  it("lets a stored unit win over the override", () => {
    setRegionOverride("GB");
    saveGlucoseUnit("mg/dL");
    expect(loadGlucoseUnit()).toBe("mg/dL");
    expect(window.localStorage.getItem(GLUCOSE_UNIT_KEY)).toBe("mg/dL");
  });
});

describe("train weight unit routing", () => {
  it("matches the old device default with no override", () => {
    mockLanguage("en-GB");
    expect(deviceDefaultUnit()).toBe("kg");
    mockLanguage("en-US");
    expect(deviceDefaultUnit()).toBe("lb");
  });

  it("follows the override when one is set", () => {
    mockLanguage("en-GB");
    setRegionOverride("US");
    expect(deviceDefaultUnit()).toBe("lb");
    setRegionOverride("DE");
    expect(deviceDefaultUnit()).toBe("kg");
    mockLanguage("en-US");
    setRegionOverride("GB");
    expect(deviceDefaultUnit()).toBe("kg");
  });

  it("applies the follow rule only while the stored unit equals the old default", () => {
    expect(followedUnitForRegionChange("lb", "US", "DE")).toBe("kg");
    expect(followedUnitForRegionChange("kg", "US", "DE")).toBeNull(); // explicit choice
    expect(followedUnitForRegionChange("lb", "US", "LR")).toBeNull(); // same default
    expect(followedUnitForRegionChange("lb", "US", "US")).toBeNull(); // no change
    expect(followedUnitForRegionChange("kg", "", "US")).toBe("lb");
    expect(followedUnitForRegionChange("kg", "DE", "US")).toBe("lb");
    expect(unitForRegion("US")).toBe("lb");
    expect(unitForRegion("LR")).toBe("lb");
    expect(unitForRegion("MM")).toBe("lb");
    expect(unitForRegion("GB")).toBe("kg");
  });
});

describe("body unit system routing", () => {
  it("keeps the imperial default with no override, whatever the device region", () => {
    mockLanguage("en-GB");
    expect(loadUnitSystem()).toBe("imperial");
    mockLanguage("de-DE");
    expect(loadUnitSystem()).toBe("imperial");
  });

  it("follows the override only when no unit was ever saved", () => {
    setRegionOverride("DE");
    expect(loadUnitSystem()).toBe("metric");
    expect(loadHeightUnitSystem()).toBe("metric");
    setRegionOverride("US");
    expect(loadUnitSystem()).toBe("imperial");
    setRegionOverride("LR");
    expect(loadUnitSystem()).toBe("imperial");
    setRegionOverride("MM");
    expect(loadUnitSystem()).toBe("imperial");
    setRegionOverride("GB");
    expect(loadUnitSystem()).toBe("metric");
  });

  it("lets a saved body unit win over the override", () => {
    setRegionOverride("DE");
    saveUnitSystem("imperial");
    expect(loadUnitSystem()).toBe("imperial");
    saveHeightUnitSystem("imperial");
    expect(loadHeightUnitSystem()).toBe("imperial");
    setRegionOverride("US");
    saveUnitSystem("metric");
    expect(loadUnitSystem()).toBe("metric");
  });

  it("maps countries to unit systems like Train does", () => {
    expect(unitSystemForRegion("US")).toBe("imperial");
    expect(unitSystemForRegion("lr")).toBe("imperial");
    expect(unitSystemForRegion("DE")).toBe("metric");
    expect(unitSystemForRegion("GB")).toBe("metric");
  });
});

describe("regionDisplayName", () => {
  it("localizes the country name in the given language", () => {
    expect(regionDisplayName("DE", "en-US")).toBe("Germany");
    expect(regionDisplayName("DE", "de")).toBe("Deutschland");
    expect(regionDisplayName("GB", "en-US")).toBe("United Kingdom");
  });

  it("falls back to the code when the name cannot be resolved", () => {
    expect(regionDisplayName("XX", "en-US")).toBe("XX");
  });
});
