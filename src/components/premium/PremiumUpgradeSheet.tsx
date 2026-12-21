import { useEffect, useState } from "react";
import { PRIVACY_POLICY_URL } from "../../lib/aiConsent";
import { haptic } from "../../lib/haptics";
import { TERMS_URL } from "../../lib/legalLinks";
import { PREMIUM_BENEFITS, type PaywallDismissMethod } from "../../lib/premiumOffer";
import type { RevenueCatPackage, RevenueCatPackageKind } from "../../lib/revenueCat";
import "../../styles/premium-paywall.css";
import { BenefitIcon, PaywallSheet } from "./PaywallSheet";

export interface PremiumUpgradeSheetProps {
  open: boolean;
  /** Why it opened (a feature's free allowance, the 5th session, Settings…). */
  trigger: string;
  packages: readonly RevenueCatPackage[];
  loading: boolean;
  /** A purchase or restore is in progress. */
  busy: boolean;
  statusMessage?: string | null;
  onPurchase: (pkg: RevenueCatPackage) => void;
  onRestore: () => void;
  onRetry: () => void;
  onDismiss: (method: PaywallDismissMethod) => void;
}

const PLAN_ORDER: readonly RevenueCatPackageKind[] = ["annual", "monthly", "lifetime"];
const PLAN_NAMES: Record<RevenueCatPackageKind, string> = { annual: "Yearly", monthly: "Monthly", lifetime: "Lifetime" };
const PLAN_PERIODS: Record<RevenueCatPackageKind, string> = { annual: "per year", monthly: "per month", lifetime: "once" };

const LEADS: Record<string, string> = {
  ask_mike: "You've used today's free Ask Mike questions.",
  ai_food_scan: "Photo logging is part of Premium.",
  coach: "Coach is part of Premium.",
  quick_log: "Quick Log is part of Premium.",
};

function trialDays(pkg: RevenueCatPackage): number | null {
  return pkg.introIsFreeTrial && typeof pkg.introPeriodDays === "number" && pkg.introPeriodDays > 0 ? pkg.introPeriodDays : null;
}

/** "About $2.50 / month" under the yearly plan, from the store's own price and currency. */
function monthlyEquivalent(pkg: RevenueCatPackage): string | null {
  if (pkg.kind !== "annual" || pkg.price === null || !pkg.currencyCode) return null;
  try {
    const perMonth = new Intl.NumberFormat(undefined, { style: "currency", currency: pkg.currencyCode }).format(pkg.price / 12);
    return `About ${perMonth} / month`;
  } catch {
    return null;
  }
}

/**
 * Mike's own upgrade paywall for RevenueCat's `default` offering (monthly, yearly, lifetime).
 * Prices, currency and trial length come from the App Store through RevenueCat; nothing is
 * hard-coded. Shows the auto-renewal terms Apple requires, Restore purchases, Terms and Privacy.
 */
export function PremiumUpgradeSheet({
  open,
  trigger,
  packages,
  loading,
  busy,
  statusMessage,
  onPurchase,
  onRestore,
  onRetry,
  onDismiss,
}: PremiumUpgradeSheetProps) {
  const plans = PLAN_ORDER.map((kind) => packages.find((pkg) => pkg.kind === kind)).filter(
    (pkg): pkg is RevenueCatPackage => Boolean(pkg),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = plans.find((pkg) => pkg.identifier === selectedId) ?? plans[0] ?? null;

  useEffect(() => {
    if (!open) setSelectedId(null);
  }, [open]);

  const trial = selected ? trialDays(selected) : null;
  const kind = selected?.kind ?? "annual";
  const ctaLabel = !selected
    ? "Subscribe"
    : kind === "lifetime"
      ? `Buy lifetime for ${selected.priceString}`
      : trial
        ? `Start ${trial}-day free trial`
        : `Subscribe for ${selected.priceString}`;
  const renewal = !selected
    ? null
    : kind === "lifetime"
      ? `One payment of ${selected.priceString}. Nothing renews.`
      : `${trial ? `Free for ${trial} days, then ` : ""}${selected.priceString} ${PLAN_PERIODS[kind]}. Renews automatically until you cancel, at least 24 hours before the period ends, in Settings › Apple Account › Subscriptions.`;

  const handlePurchase = () => {
    if (!selected || busy) return;
    haptic("light");
    onPurchase(selected);
  };

  return (
    <PaywallSheet
      open={open}
      variant="subscribe"
      ariaLabel="Get Mike Premium"
      onDismiss={onDismiss}
      className="pw-upgrade"
      footer={
        <>
          <button
            type="button"
            className="pw-cta"
            disabled={busy || loading || !selected}
            onClick={handlePurchase}
            data-testid="upgrade-purchase"
          >
            {busy ? "One moment…" : ctaLabel}
          </button>
          {statusMessage ? (
            <div className="pw-status" role="status">
              {statusMessage}
            </div>
          ) : null}
          {renewal ? <div className="pw-micro">{renewal}</div> : null}
          <div className="pw-links">
            <button type="button" className="pw-link-btn" disabled={busy} onClick={onRestore} data-testid="upgrade-restore">
              Restore purchases
            </button>
            <span aria-hidden="true">·</span>
            <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
              Terms
            </a>
            <span aria-hidden="true">·</span>
            <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
              Privacy
            </a>
          </div>
        </>
      }
    >
      <h1 className="pw-f-h pw-stagger">Get Mike Premium</h1>
      <p className="pw-f-sub pw-stagger">
        {LEADS[trigger] ? `${LEADS[trigger]} ` : ""}
        Premium unlocks photo logging and Coach, removes the daily limits, and adds every new Premium feature.
      </p>

      <div className="pw-chips pw-stagger">
        {PREMIUM_BENEFITS.slice(0, 4).map((benefit) => (
          <span key={benefit.id} className="pw-chip">
            <span className="pw-ic">
              <BenefitIcon id={benefit.id} size={13} />
            </span>
            <span>{benefit.shortLabel ?? benefit.label}</span>
          </span>
        ))}
      </div>

      {loading ? (
        <div className="pw-plans" aria-busy="true" data-testid="upgrade-loading">
          <div className="pw-plan pw-plan-skeleton" />
          <div className="pw-plan pw-plan-skeleton" />
          <span className="pw-sr-only">Loading plans</span>
        </div>
      ) : plans.length === 0 ? (
        <div className="pw-plans-empty" role="status">
          <p>Plans couldn't load. Check your connection, then try again.</p>
          <button type="button" className="pw-link-btn" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : (
        <div className="pw-plans" role="radiogroup" aria-label="Choose a plan">
          {plans.map((pkg) => {
            const planKind = pkg.kind ?? "annual";
            const checked = selected?.identifier === pkg.identifier;
            const days = trialDays(pkg);
            const note = monthlyEquivalent(pkg) ?? (days ? `${days} days free` : null);
            return (
              <button
                key={pkg.identifier}
                type="button"
                role="radio"
                aria-checked={checked}
                className="pw-plan"
                data-testid={`upgrade-plan-${planKind}`}
                onClick={() => setSelectedId(pkg.identifier)}
              >
                <span className="pw-plan-name">
                  {PLAN_NAMES[planKind]}
                  {planKind === "annual" && plans.length > 1 ? <span className="pw-plan-badge">Best value</span> : null}
                </span>
                <span className="pw-plan-price">
                  {pkg.priceString}
                  <small>{PLAN_PERIODS[planKind]}</small>
                </span>
                {note ? <span className="pw-plan-note">{note}</span> : null}
              </button>
            );
          })}
        </div>
      )}
    </PaywallSheet>
  );
}
