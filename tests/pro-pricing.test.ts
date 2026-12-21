import { describe, expect, it } from "vitest";
import { annualSavings, isSellable, proPlans, trialDays } from "../src/lib/proPricing";
import type { RevenueCatPackage } from "../src/lib/revenueCat";

function pkg(overrides: Partial<RevenueCatPackage>): RevenueCatPackage {
  return {
    identifier: "$rc_annual",
    packageType: "ANNUAL",
    kind: "annual",
    productId: "mike_premium_yearly",
    title: "Mike Pro yearly",
    priceString: "$29.99",
    price: 29.99,
    currencyCode: "USD",
    introPriceString: null,
    introPeriodDays: null,
    introIsFreeTrial: false,
    ...overrides,
  };
}

const year = pkg({});
const month = pkg({
  identifier: "$rc_monthly",
  packageType: "MONTHLY",
  kind: "monthly",
  productId: "mike_premium_monthly",
  priceString: "$4.99",
  price: 4.99,
});

describe("Mike Pro pricing (RevenueCat default offering)", () => {
  it("compares the localized annual price against twelve months only within the same storefront currency", () => {
    expect(annualSavings(year, month)).toBe(50);
    expect(annualSavings(year, { ...month, currencyCode: "CAD" })).toBe(0);
    expect(annualSavings(year)).toBe(0);
    expect(annualSavings({ ...year, price: 80 }, month)).toBe(0);
  });

  it("never shows a plan without a real App Store price", () => {
    expect(isSellable(year)).toBe(true);
    expect(isSellable({ ...year, price: null })).toBe(false);
    expect(isSellable({ ...year, price: 0 })).toBe(false);
    expect(isSellable({ ...year, price: Number.NaN })).toBe(false);
    expect(isSellable({ ...year, currencyCode: null })).toBe(false);
    expect(isSellable({ ...year, priceString: "" })).toBe(false);
    expect(isSellable(null)).toBe(false);
  });

  it("lists yearly then monthly from the offering, dropping unpriced or unknown packages", () => {
    const lifetime = pkg({ identifier: "$rc_lifetime", packageType: "LIFETIME", kind: "lifetime", price: 99 });
    expect(proPlans({ offeringId: "default", packages: [month, lifetime, year] }).map(p => p.kind)).toEqual(["annual", "monthly"]);
    expect(proPlans({ offeringId: "default", packages: [{ ...year, price: null }, month] }).map(p => p.kind)).toEqual(["monthly"]);
    expect(proPlans({ offeringId: null, packages: [] })).toEqual([]);
  });
});

describe("Mike Pro free trial disclosure", () => {
  it("reads the trial length only from a real RevenueCat free-trial intro offer", () => {
    expect(trialDays(pkg({ introIsFreeTrial: true, introPeriodDays: 7, introPriceString: "Free" }))).toBe(7);
    expect(trialDays(pkg({ introIsFreeTrial: false, introPeriodDays: 7 }))).toBeNull();
    expect(trialDays(pkg({ introIsFreeTrial: true, introPeriodDays: 0 }))).toBeNull();
    expect(trialDays(pkg({ introIsFreeTrial: true, introPeriodDays: null }))).toBeNull();
    expect(trialDays(null)).toBeNull();
  });
});
