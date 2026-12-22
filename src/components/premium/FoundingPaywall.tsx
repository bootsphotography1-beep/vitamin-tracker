import { useLayoutEffect, useRef } from "react";
import { haptic } from "../../lib/haptics";
import {
  PAYWALL_CTA_LABELS,
  PREMIUM_BENEFITS,
  PREMIUM_PRICES,
  type PaywallDismissMethod,
  type PaywallVariant,
} from "../../lib/premiumOffer";
import "../../styles/premium-paywall.css";
import { BenefitIcon, PaywallSheet, useOfferCountdown } from "./PaywallSheet";
import { SegmentedRing } from "./SegmentedRing";
import { useT } from "../../i18n";

export interface FoundingPaywallProps {
  open: boolean;
  variant: PaywallVariant;
  firstName?: string | null;
  busy?: boolean;
  statusMessage?: string | null;
  nowOverride?: number | Date;
  onClaim: () => void;
  onDismiss: (method: PaywallDismissMethod) => void;
}

/**
 * The single round-12 founding paywall: round-11 Variant A's pass card plus
 * Variant B's timeline, with the countdown reduced to the timeline's amber pill.
 * `variant` changes only the CTA text.
 */
export function FoundingPaywall({
  open,
  variant,
  firstName,
  busy = false,
  statusMessage,
  nowOverride,
  onClaim,
  onDismiss,
}: FoundingPaywallProps) {
  const t = useT();
  const countdown = useOfferCountdown(nowOverride);
  const timelineRef = useRef<HTMLDivElement>(null);
  const lastNodeRef = useRef<HTMLDivElement>(null);
  const trimmedName = firstName?.trim() || null;
  const chipBenefits = PREMIUM_BENEFITS.filter((benefit) => benefit.shortLabel);

  // Stop the gradient at the centre of the final 28px dot, never past the node.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const timeline = timelineRef.current;
    const last = lastNodeRef.current;
    if (!timeline || !last) return undefined;
    const measure = () => {
      const offset = Math.max(0, last.offsetHeight - 14);
      timeline.style.setProperty("--pw-tl-last", `${offset}px`);
    };
    measure();
    const rafId = requestAnimationFrame(measure);
    if (typeof ResizeObserver === "undefined") {
      return () => cancelAnimationFrame(rafId);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(last);
    observer.observe(timeline);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [open]);

  const handleClaim = () => {
    haptic("light");
    onClaim();
  };

  return (
    <PaywallSheet
      open={open}
      variant={variant}
      ariaLabel={t("Free Founding Member Premium")}
      onDismiss={onDismiss}
      footer={
        <>
          <button type="button" className="pw-cta" disabled={busy} onClick={handleClaim}>
            {t(PAYWALL_CTA_LABELS[variant])}
          </button>
          {statusMessage ? (
            <div className="pw-status" role="status">
              {t(statusMessage)}
            </div>
          ) : null}
          <div className="pw-micro">{t("No card. No trial. Nothing ever renews.")}</div>
        </>
      }
    >
      <div className="pw-pass pw-stagger">
        <div className="pw-pass-row">
          <div>
            <div className="pw-pass-brand">Mike</div>
            <div className="pw-pass-kind">{t("Founding member")}</div>
          </div>
          <SegmentedRing size={46} radius={18} strokeWidth={4.5} segments={14} gapDeg={10} />
        </div>
        {trimmedName ? (
          <div className="pw-pass-meta">
            <div className="pw-pass-label">{t("Member")}</div>
            <div className="pw-pass-value">{trimmedName}</div>
          </div>
        ) : null}
        <div className="pw-pass-meta2">
          <div className="pw-pass-label">Premium</div>
          <div className="pw-pass-value is-green">{t("Free forever")}</div>
        </div>
      </div>

      <h1 className="pw-f-h pw-stagger">
        {t("Thanks for downloading.")}
        <br />
        {t("Premium is yours, for good.")}
      </h1>
      <p className="pw-f-sub pw-stagger">{t("Claim it once and you'll never pay for Mike.")}</p>
      <div className="pw-f-sig pw-stagger">{t("— Fin, who makes Mike")}</div>

      <div className="pw-sr-only" aria-live="polite" aria-atomic="true">
        {countdown.screenReaderLabel}
      </div>

      <div ref={timelineRef} className="pw-tl pw-stagger">
        <div className="pw-node">
          <span className="pw-dot" aria-hidden="true">
            <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
          </span>
          <div>
            <b>{t("Today")}</b>
            <span className="pw-node-desc">{t("Claim Premium. No card, no trial, nothing to cancel.")}</span>
          </div>
        </div>
        <div className="pw-node">
          <span className="pw-dot" aria-hidden="true">
            <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="8" r="5.5" />
              <path d="M8 5v3l2 1.5" />
            </svg>
          </span>
          <div>
            <b>Dec 20, 11:59 PM PT</b>
            <span className="pw-node-desc">{t("Claiming closes.")}</span>
            <span className="pw-live" aria-hidden="true">
              <span className="pw-live-dot" />
              <span>{countdown.variantBLabel}</span>
            </span>
          </div>
        </div>
        <div ref={lastNodeRef} className="pw-node">
          <span className="pw-dot" aria-hidden="true">
            ∞
          </span>
          <div>
            <b>Dec 21 onward</b>
            <span className="pw-node-desc">
              {t.rich("Premium becomes <em>{monthly} or {yearly}</em> for new people. You keep it free, for life.", { em: (s) => <em>{s}</em> }, { monthly: PREMIUM_PRICES.monthly, yearly: PREMIUM_PRICES.yearly })}
            </span>
          </div>
        </div>
      </div>

      <div className="pw-chips pw-stagger">
        {chipBenefits.map((benefit) => {
          const label = benefit.shortLabel ?? benefit.label;
          return (
          <span key={benefit.id} className="pw-chip">
            <span className="pw-ic">
              <BenefitIcon id={benefit.id} size={13} />
            </span>
            <span>{t(label)}</span>
          </span>
          );
        })}
      </div>
    </PaywallSheet>
  );
}
