/**
 * Mike Pro plan pricing helpers for the redesigned paywall (MikeProPaywall).
 *
 * Prices only ever come from the App Store through RevenueCat (`default` offering);
 * a plan without a real localized price is never shown, and nothing here invents one.
 */
import { findPackage, type RevenueCatOffering, type RevenueCatPackage } from "./revenueCat";

export type SellablePackage = RevenueCatPackage & { price: number; currencyCode: string; kind: "annual" | "monthly" };

/** A plan Mike can show honestly: a positive App Store price with its currency. */
export function isSellable(pkg: RevenueCatPackage | null | undefined): pkg is RevenueCatPackage & { price: number; currencyCode: string } {
  return Boolean(
    pkg && pkg.priceString && pkg.currencyCode
      && typeof pkg.price === "number" && Number.isFinite(pkg.price) && pkg.price > 0,
  );
}

/** The yearly and monthly plans of an offering that have real prices (yearly first). */
export function proPlans(offering: RevenueCatOffering): SellablePackage[] {
  const plans: SellablePackage[] = [];
  const annual = findPackage(offering, "annual");
  const monthly = findPackage(offering, "monthly");
  if (isSellable(annual)) plans.push({ ...annual, kind: "annual" });
  if (isSellable(monthly)) plans.push({ ...monthly, kind: "monthly" });
  return plans;
}

/** Percent saved by paying yearly instead of 12 months, in the same currency. 0 when unknown. */
export function annualSavings(year?: RevenueCatPackage | null, month?: RevenueCatPackage | null): number {
  if (!isSellable(year) || !isSellable(month) || year.currencyCode !== month.currencyCode) return 0;
  return Math.max(0, Math.round(100 * (1 - year.price / (12 * month.price))));
}

/** Days of App Store free trial on this plan (RevenueCat intro offer), or null when none. */
export function trialDays(pkg: RevenueCatPackage | null | undefined): number | null {
  return pkg?.introIsFreeTrial && typeof pkg.introPeriodDays === "number" && pkg.introPeriodDays > 0
    ? pkg.introPeriodDays
    : null;
}
