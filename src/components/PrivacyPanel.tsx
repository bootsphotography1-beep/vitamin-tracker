import { useEffect, useId, useState } from "react";
import {
  GATEWAY_CONSENT,
  AI_CONSENT_EVENT,
  AI_CONSENT_KEY,
  AI_PROVIDER_NAME,
  PRIVACY_POLICY_URL,
  getAiConsent,
  setAiConsent,
  type AiConsent,
} from "../lib/aiConsent";
import { haptic } from "../lib/haptics";
import { AI_GATEWAY_USE, AI_GOOGLE_USE, AI_NOT_SENT, AI_SENT_ITEMS } from "./AiConsentSheet";
import { Icon } from "./ui/Icon";
import { PRIVACY_HEADING, privacyLines } from "../lib/foodVerification/status";
import { readFoodVerifyEnabled, readVerificationProvidersCopy } from "../lib/foodVerification/config";
import "../styles/ai-consent.css";
import "../styles/connected-agents.css";

function aiDetail(consent: AiConsent): string {
  if (consent === "granted") return `On · sends what Mike needs to ${AI_PROVIDER_NAME}`;
  if (consent === "declined") return "Off · Mike stays on your iPhone";
  return "Mike asks before the first request";
}

/** More › Privacy: the cloud AI switch (revocable consent, App Review 5.1.2(i)),
 *  what leaves the device, and the privacy policy link. */
export function PrivacyPanel({ onBack }: { onBack: () => void }) {
  const [consent, setConsent] = useState<AiConsent>(getAiConsent);
  const detailId = useId();

  // Open at the top, not at the More page's scroll position.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const viewport = document.querySelector<HTMLElement>(".scroll-viewport");
      if (viewport && typeof viewport.scrollTo === "function") viewport.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const sync = () => setConsent(getAiConsent());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === AI_CONSENT_KEY) sync();
    };
    window.addEventListener(AI_CONSENT_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(AI_CONSENT_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const on = consent === "granted";
  const toggle = () => {
    const next = on ? "declined" : "granted";
    setAiConsent(next);
    setConsent(next);
    haptic("selection");
  };

  return (
    <div className="mike-agents-subpage mike-privacy-page" data-testid="privacy-panel">
      <div className="screen-head">
        <h1 className="mike-agents-title" tabIndex={-1}>Privacy</h1>
        <button
          type="button"
          className="text-link"
          onClick={() => {
            haptic("light");
            onBack();
          }}
        >
          Back
        </button>
      </div>
      <p className="mike-agents-intro">
        Mike doesn’t track you. It shows no ads, never reads your advertising identifier, and never shares your data
        with advertisers or data brokers. Apple Health data stays on your iPhone.
      </p>

      <section className="mike-more-list-card" aria-label="Cloud AI">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className="settings-row"
          data-testid="ai-consent-toggle"
          aria-describedby={detailId}
          onClick={toggle}
        >
          <span className="settings-row-icon" data-icon="spark"><Icon name="spark" size={20} /></span>
          <span className="settings-row-copy">
            <strong>Cloud AI ({AI_PROVIDER_NAME})</strong>
            <span id={detailId}>{aiDetail(consent)}</span>
          </span>
          <span className="settings-row-state" data-on={on ? "true" : undefined} aria-hidden="true">{on ? "On" : "Off"}</span>
        </button>
      </section>

      <div className="mike-privacy-section">
        <h2>When cloud AI is on, Mike sends</h2>
        <ul>
          {AI_SENT_ITEMS.map((item) => <li key={item}>{item}</li>)}
        </ul>
        <p className="mike-ai-consent-hint">
          {AI_NOT_SENT} {GATEWAY_CONSENT ? AI_GATEWAY_USE : `Mike uses Google’s free Gemini tier: ${AI_GOOGLE_USE}`}
        </p>
        <p className="mike-ai-consent-hint">
          With cloud AI off, Mike matches the foods you log on your iPhone, and you type label numbers in yourself.
        </p>
      </div>

      {readFoodVerifyEnabled() ? (
        <div className="mike-privacy-section" data-testid="privacy-custom-foods">
          <h2>{PRIVACY_HEADING}</h2>
          <ul>
            {privacyLines(readVerificationProvidersCopy()).map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      ) : null}

      <div className="mike-privacy-section">
        <h2>Other services Mike uses</h2>
        <ul>
          <li>Supabase: your account, and your diary, goals and preferences backed up when you sign in. Also your Premium status, and crash reports with personal details removed</li>
          <li>RevenueCat and Apple: subscriptions and purchases, linked to your account ID, never your email</li>
          <li>PostHog: which screens and buttons are used, rough loading times, and crash reports with personal details removed. Never food names, typed text or health values</li>
          <li>USDA FoodData Central and Open Food Facts: the foods and barcodes you search for</li>
          <li>Agents you connect yourself (Claude, ChatGPT and others) see the diary access you approve</li>
        </ul>
      </div>

      <p>
        <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" data-testid="privacy-policy-link">
          Read the full privacy policy
        </a>
      </p>
    </div>
  );
}
