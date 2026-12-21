import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { trackEvent } from "../../lib/analytics";
import { TERMS_URL } from "../../lib/legalLinks";
import { PRIVACY_POLICY_URL } from "../../lib/aiConsent";
import { annualSavings, proPlans, trialDays, type SellablePackage } from "../../lib/proPricing";
import { getRevenueCatOffering, hasNativeRevenueCat } from "../../lib/revenueCat";
import { useAuthOptional } from "../../state/AuthContext";
import { usePremium } from "../../state/PremiumContext";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { mealPhotosEnabled } from "../../lib/mikeFeatures";
import { Coach } from "../train/shared";
import bowl from "../../assets/food/salmon-bowl.webp";
import glint from "../../assets/onboarding/glint-orange.svg";
import leaf from "../../assets/onboarding/glint-green.svg";
import "../../styles/mike-pro.css";

type Placement = "offer" | "ai_food_scan" | "coach";
type ProPeriod = "yearly" | "monthly";
/** What RevenueCat and analytics hear as the paywall's `trigger` (never anything personal). */
const triggers: Record<Placement, string> = { offer: "session", ai_food_scan: "ai_food_scan", coach: "coach" };
const headlines: Record<Placement, string> = {
  offer: "Eat well. Lift smarter.",
  ai_food_scan: "Log a meal in one photo",
  coach: "Know what to lift next",
};
const benefits = {
  quick: ["Quick Log", "Type or dictate a meal and check the portions before saving."],
  ai_food_scan: ["Photo logging", "Snap your meal, check the portions, then save."],
  coach: ["Personal coaching", "Plan your next workout around your last one."],
} as const;

function ProArtwork({ placement }: { placement: Placement }) {
  return <div className="pro-art" aria-hidden="true">
    <img className="pro-glint" src={glint} alt="" />
    <img className="pro-glint" src={leaf} alt="" />
    {mealPhotosEnabled() && placement !== "coach" && <div className="pro-photo">
      <img src={bowl} alt="" />
      <i /><i /><i /><i />
      <span><Icon name="check" size={16} /> Salmon bowl</span>
    </div>}
    {placement !== "ai_food_scan" && <div className="pro-coach">
      <Coach size={placement === "coach" ? 104 : 76} />
      <div className="pro-workout">
        <span><Icon name="train" size={20} /> Next workout</span>
        <strong>Bench press</strong>
        <small>3 sets × 8 reps</small>
      </div>
    </div>}
  </div>;
}

function Benefit({ feature }: { feature: keyof typeof benefits }) {
  const [name, detail] = benefits[feature];
  return <div className="pro-benefit">
    <span className="pro-icon"><Icon name={feature === "coach" ? "train" : feature === "quick" ? "mic" : "camera"} size={24} /></span>
    <div><strong>{name}</strong><p>{detail}</p></div>
  </div>;
}

export function MikeProPaywall({ placement, onClose }: { placement: Placement; onClose: () => void }) {
  const logging = mealPhotosEnabled() ? "ai_food_scan" : "quick";
  const dialog = useRef<HTMLDialogElement>(null);
  const reduced = useReducedMotion();
  const { isPremium, canPurchase, purchasePackage, restorePurchases } = usePremium();
  const userId = useAuthOptional()?.user?.id ?? null;
  const trigger = triggers[placement];
  const [period, select] = useState<ProPeriod>("yearly");
  const [products, setProducts] = useState<SellablePackage[]>();
  const [attempt, reload] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"purchase" | "restore" | null>(null);
  const [closing, setClosing] = useState(false);
  // Purchases need the iOS app with RevenueCat switched on (`revenuecat_enabled`).
  const available = canPurchase;
  const year = products?.find(p => p.kind === "annual");
  const month = products?.find(p => p.kind === "monthly");
  const chosen = period === "yearly" ? year : month;
  const saving = annualSavings(year, month);
  // A free trial is always spelled out before purchase (App Store intro offer via RevenueCat).
  const trial = trialDays(chosen);
  const close = () => { if (!busy) setClosing(true); };

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!closing && !isPremium) return;
    const timer = window.setTimeout(onClose, reduced ? 90 : 220);
    return () => window.clearTimeout(timer);
  }, [closing, isPremium, onClose, reduced]);
  useEffect(() => {
    trackEvent("premium_paywall_viewed", { variant: "purchase", trigger });
  }, [trigger]);
  useEffect(() => {
    if (!available) return;
    let active = true;
    setProducts(undefined);
    void getRevenueCatOffering().then(offering => {
      if (!active) return;
      const list = proPlans(offering);
      setProducts(list);
      if (!list.some(p => p.kind === "annual")) select("monthly");
    }).catch(() => { if (active) setProducts([]); });
    return () => { active = false; };
  }, [available, userId, attempt]);

  async function transact(action: "purchase" | "restore") {
    if (busy) return;
    setBusy(action);
    setMessage("");
    try {
      if (action === "restore") {
        const result = await restorePurchases(`pro_${trigger}`);
        if (!result.active) {
          setMessage(result.status === "restored" ? "No active subscription found."
            : result.status === "unavailable" ? "Restore purchases in the Mike iOS app."
            : "Couldn’t restore purchases. Try again.");
        }
      } else if (chosen) {
        trackEvent("premium_paywall_cta_tapped", { variant: "purchase", trigger });
        // RevenueCat never throws here: every outcome comes back as a status.
        const result = await purchasePackage(chosen, trigger);
        if (result.status === "purchased" && !result.active) setMessage("Your subscription isn’t active yet. Try restoring purchases.");
        else if (result.status === "pending") setMessage("Your purchase is waiting for approval.");
        else if (result.status === "failed" || result.status === "unavailable") setMessage("Couldn’t complete the purchase. Please try again.");
      }
    } catch {
      setMessage("Couldn’t complete the purchase. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return createPortal(
    <dialog ref={dialog} className="mike-pro" aria-labelledby="pro-headline" data-placement={placement}
      data-closing={closing || isPremium} onCancel={event => { event.preventDefault(); close(); }}>
      <div className="pro-inner">
        <header>
          <button type="button" disabled={!!busy} onClick={close} aria-label="Close"><Icon name="close" size={20} /></button>
          <span>Mike <b>Pro</b></span>
        </header>
        <ProArtwork placement={placement} />
        <h1 id="pro-headline" tabIndex={-1}>{headlines[placement]}</h1>
        <div className="pro-benefits">
          <Benefit feature={placement === "coach" ? "coach" : logging} />
          <Benefit feature={placement === "coach" ? logging : "coach"} />
        </div>
        <div className="pro-checkout">
          {chosen ? <>
            <div className="pro-plans" role="group" aria-label="Billing period">
              {(["yearly", "monthly"] as const).map(key => {
                const product = key === "yearly" ? year : month;
                if (!product) return null;
                return <button key={key} type="button" aria-pressed={period === key} disabled={!!busy}
                  onClick={() => { select(key); setMessage(""); }}>
                  <span className="pro-radio"><Icon name="check" size={16} /></span>
                  {key === "yearly" ? "Yearly" : "Monthly"}
                  {key === "yearly" && saving > 0 && <small>Save {saving}%</small>}
                  <strong>{product.priceString}<span> / {key === "yearly" ? "year" : "month"}</span></strong>
                </button>;
              })}
            </div>
            <button type="button" className="pro-cta" disabled={!!busy} onClick={() => void transact("purchase")}>
              {busy === "purchase" ? "Connecting to App Store…" : trial ? `Start ${trial}-day free trial` : "Get Mike Pro"}
            </button>
            <p className="pro-terms" key={period}>{trial ? `Free for ${trial} days, then ` : ""}{chosen.priceString} billed {period}. Auto-renews until canceled.<br />Cancel anytime in the App Store.</p>
          </> : <div className="pro-offline" role="status">
            <p>{!available ? (hasNativeRevenueCat() ? "Upgrades are paused right now. Check back soon." : "Subscriptions are available in the Mike iOS app.") : products ? "Couldn’t load App Store pricing." : "Getting App Store prices…"}</p>
            {available && products && <button type="button" className="pro-cta" onClick={() => reload(n => n + 1)}>Try again</button>}
          </div>}
          {message && <p className="pro-message" role="status">{message}</p>}
          <footer>
            <button type="button" disabled={!!busy} onClick={() => void transact("restore")}>{busy === "restore" ? "Restoring…" : "Restore purchases"}</button>
            <a href={TERMS_URL} target="_blank" rel="noreferrer">Terms</a>
            <a href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">Privacy</a>
          </footer>
        </div>
      </div>
    </dialog>, document.body,
  );
}
