import { describe, expect, it } from "vitest";
import { annualSavings, countProSession, hasPro, markProOfferShown, PRO_PRODUCTS } from "../src/lib/mikePro";

describe("Mike Pro", () => {
  it("recognizes only the active RevenueCat mike_pro entitlement", () => {
    const receipt = (active: Record<string, unknown>) => ({ customerInfo: { entitlements: { active } } });
    expect(hasPro(receipt({ mike_pro: {} }))).toBe(true);
    expect(hasPro(receipt({ unrelated: {}, pro: {} }))).toBe(false);
    expect(hasPro(receipt({}))).toBe(false);
  });

  it("counts each account independently and retires the offer after it actually opens", () => {
    for (let i = 0; i < 4; i++) expect(countProSession("one")).toBe(false);
    expect(countProSession("two")).toBe(false);
    expect(countProSession("one")).toBe(true);
    expect(countProSession("one")).toBe(true);
    markProOfferShown("one");
    expect(countProSession("one")).toBe(false);
    expect(countProSession("two")).toBe(false);
  });

  it("compares the localized annual price against twelve months only within the same storefront currency", () => {
    const year = { identifier: PRO_PRODUCTS.yearly, price: 29.99, currencyCode: "USD", priceString: "$29.99" };
    const month = { identifier: PRO_PRODUCTS.monthly, price: 4.99, currencyCode: "USD", priceString: "$4.99" };
    expect(annualSavings(year, month)).toBe(50);
    expect(annualSavings(year, { ...month, currencyCode: "CAD" })).toBe(0);
    expect(annualSavings(year)).toBe(0);
    expect(annualSavings({ ...year, price: 80 }, month)).toBe(0);
  });
});
