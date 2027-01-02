import { useEffect, useState } from "react";
import { t, useT } from "../i18n";
import {
  AI_CONSENT_EVENT,
  AI_CONSENT_KEY,
  AI_PROVIDER_NAME,
  PHOTO_CONSENT_KEY,
  PRIVACY_POLICY_URL,
  getAiConsent,
  getPhotoConsent,
  setAiConsent,
  setPhotoConsent,
  type AiConsent,
} from "../lib/aiConsent";
import { haptic } from "../lib/haptics";
import { usePhotoLogging } from "../lib/usePhotoLogging";
import { AI_GOOGLE_USE, AI_NOT_SENT, AI_SENT_ITEMS, PHOTO_SHEET_POINTS } from "./AiConsentSheet";
import { MoCard, MoPageHead, MoSection, MoToggleRow } from "./more/MoreUi";
import { Icon } from "./ui/Icon";
import { PRIVACY_HEADING, privacyLines } from "../lib/foodVerification/status";
import { readFoodVerifyEnabled, readVerificationProvidersCopy } from "../lib/foodVerification/config";
import "../styles/ai-consent.css";

function aiDetail(consent: AiConsent): string {
  if (consent === "granted") return t("On · sends what Mike needs to {provider}", { provider: AI_PROVIDER_NAME });
  if (consent === "declined") return t("Off · Mike stays on your iPhone");
  return t("Food logs stay local. You can send package photos when scanning.");
}

/** Profile › Privacy: the cloud AI switch (revocable consent, App Review 5.1.2(i)),
 *  what leaves the device, and the privacy policy link. */
export function PrivacyPanel({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [consent, setConsent] = useState<AiConsent>(getAiConsent);
  const [photos, setPhotos] = useState<AiConsent>(getPhotoConsent);
  // Photos have their own switch, for accounts that can log them. Cloud AI off covers both.
  const photoRow = usePhotoLogging() && consent !== "declined";

  // Open at the top, not at the More page's scroll position.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const viewport = document.querySelector<HTMLElement>(".scroll-viewport");
      if (viewport && typeof viewport.scrollTo === "function") viewport.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const sync = () => {
      setConsent(getAiConsent());
      setPhotos(getPhotoConsent());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === AI_CONSENT_KEY || event.key === PHOTO_CONSENT_KEY) sync();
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
    <div className="mo-page" data-testid="privacy-panel">
      <MoPageHead
        title={t("Privacy")}
        onBack={() => {
          haptic("light");
          onBack();
        }}
        intro={t("Mike doesn’t track you. It shows no ads, never reads your advertising identifier, and never shares your data with advertisers or data brokers. Apple Health data stays on your iPhone.")}
      />

      <MoSection>
        <MoCard label={t("Cloud AI")}>
          <MoToggleRow
            icon="spark"
            title={t("Cloud AI ({provider})", { provider: AI_PROVIDER_NAME })}
            detail={aiDetail(consent)}
            on={on}
            testId="ai-consent-toggle"
            onToggle={toggle}
          />
          {photoRow && <MoToggleRow
            icon="camera"
            title={t("Meal photos")}
            detail={photos === "granted" ? t("On · sends meal photos you take or choose") : photos === "declined" ? t("Off · meal photos stay on your iPhone") : t("Mike asks before the first photo.")}
            on={photos === "granted"}
            testId="photo-consent-toggle"
            onToggle={() => {
              setPhotoConsent(photos === "granted" ? "declined" : "granted");
              haptic("selection");
            }}
          />}
        </MoCard>
      </MoSection>

      <MoSection label={t("When cloud AI is on, Mike sends")}>
        <MoCard>
          <ul className="mo-prose">
            <li>{t("Package photos you choose to scan")}</li>
            {AI_SENT_ITEMS.map((item) => <li key={item}>{t(item)}</li>)}
          </ul>
        </MoCard>
        <p className="mo-footnote">
          {t(AI_NOT_SENT)} {t("Mike uses Google’s free Gemini tier: {googleUse}", { googleUse: t(AI_GOOGLE_USE) })}
        </p>
        <p className="mo-footnote">
          {t("With cloud AI off, Mike matches the foods you log on your iPhone, and you type label numbers in yourself.")}
        </p>
      </MoSection>

      {photoRow && (
        <MoSection label={t("When meal photos are on")} testId="privacy-meal-photos">
          <MoCard>
            <ul className="mo-prose">
              {PHOTO_SHEET_POINTS.map((item) => <li key={item}>{t(item)}</li>)}
            </ul>
          </MoCard>
        </MoSection>
      )}

      {readFoodVerifyEnabled() ? (
        <MoSection label={t(PRIVACY_HEADING)} testId="privacy-custom-foods">
          <MoCard>
            <ul className="mo-prose">
              {privacyLines(readVerificationProvidersCopy()).map((line) => <li key={line}>{t(line)}</li>)}
            </ul>
          </MoCard>
        </MoSection>
      ) : null}

      <MoSection label={t("Other services Mike uses")}>
        <MoCard>
          <ul className="mo-prose">
            <li>{t("Supabase: your account, and your diary, goals and preferences backed up when you sign in. Also your Premium status, and crash reports with personal details removed")}</li>
            <li>{t("RevenueCat and Apple: subscriptions and purchases, linked to your account ID, never your email")}</li>
            <li>{t("PostHog: which screens and buttons are used, rough loading times, and crash reports with personal details removed. Never food names, typed text or health values")}</li>
            <li>{t("USDA FoodData Central and Open Food Facts: the foods and barcodes you search for")}</li>
            <li>{t("Agents you connect yourself (Claude, ChatGPT and others) see the diary access you approve")}</li>
          </ul>
        </MoCard>
        <MoCard>
          <a className="mo-row" href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" data-testid="privacy-policy-link">
            <span className="mo-row-icon" data-icon="lock"><Icon name="lock" size={20} /></span>
            <span className="mo-row-copy"><span className="mo-row-title">{t("Read the full privacy policy")}</span></span>
            <span className="mo-row-arrow" aria-hidden="true"><Icon name="external" size={20} /></span>
          </a>
        </MoCard>
      </MoSection>
    </div>
  );
}
