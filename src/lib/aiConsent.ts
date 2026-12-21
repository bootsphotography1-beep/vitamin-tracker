/**
 * Consent for Mike's cloud AI (App Review Guideline 5.1.2(i)).
 *
 * Logging food by text or voice and reading nutrition labels send data
 * through Mike's server to a third-party AI (Google Gemini). Ask Mike's chat
 * answers and recipe search would too, but they are off in this build
 * (src/lib/mikeFeatures.ts). Nothing is sent until the person says yes:
 *
 *  - "unset"    never asked. The first cloud request opens the consent sheet
 *               and waits for the answer.
 *  - "granted"  cloud AI on.
 *  - "declined" cloud AI off. Mike answers on the device, matches foods
 *               itself, and asks for label numbers to be typed in.
 *
 * The answer is kept on the device and can be changed in Profile › Privacy.
 * If the AI provider ever changes, bump AI_CONSENT_KEY so everyone is asked
 * again (the privacy policy promises this).
 */

// A food-text-only grant does not authorize photos, Coach context or outage providers.
export const GATEWAY_CONSENT = Boolean(import.meta.env.VITE_LLM_GATEWAY_URL?.trim());
const LEGACY_CONSENT_KEY = "mike:cloud-ai-consent:v1";
export const AI_CONSENT_KEY = GATEWAY_CONSENT ? "mike:cloud-ai-consent:v2" : LEGACY_CONSENT_KEY;
/** Window event fired whenever the stored answer changes. */
export const AI_CONSENT_EVENT = "mike:cloud-ai-consent";
/** The provider named in the consent sheet, Settings and the privacy policy. */
export const AI_PROVIDER_NAME = "Google Gemini";
export const PRIVACY_POLICY_URL = "https://mike-beta.pages.dev/privacy";

export type AiConsent = "granted" | "declined" | "unset";

/** Unit tests exercise the cloud paths with a mocked fetch, so in Vitest the
 *  default answer is "granted". `import.meta.env.MODE` is replaced at build
 *  time, so app builds always start from "unset". */
let defaultConsent: AiConsent = import.meta.env.MODE === "test" ? "granted" : "unset";

export function getAiConsent(): AiConsent {
  try {
    const stored = window.localStorage.getItem(AI_CONSENT_KEY);
    if (stored === "granted" || stored === "declined") return stored;
    if (GATEWAY_CONSENT && window.localStorage.getItem(LEGACY_CONSENT_KEY) === "declined") return "declined";
  } catch {
    // Storage unavailable: fall through to the default (ask again next time).
  }
  return defaultConsent;
}

export function setAiConsent(value: "granted" | "declined"): void {
  try {
    window.localStorage.setItem(AI_CONSENT_KEY, value);
  } catch {
    // Keep the in-memory answer for this session at least.
    defaultConsent = value;
  }
  try {
    window.dispatchEvent(new CustomEvent(AI_CONSENT_EVENT, { detail: value }));
  } catch {
    // Non-browser environments have no window events.
  }
}

type ConsentAsker = () => Promise<boolean>;

let asker: ConsentAsker | null = null;
let pending: Promise<boolean> | null = null;

/** The consent sheet registers itself here while it is mounted. */
export function registerAiConsentAsker(next: ConsentAsker | null): () => void {
  asker = next;
  return () => {
    if (asker === next) asker = null;
  };
}

/**
 * Resolve to true only when the person has allowed cloud AI. When they have
 * not been asked yet, open the consent sheet (one sheet for concurrent
 * requests) and wait. With no sheet mounted, nothing is sent.
 */
export async function requestAiConsent(): Promise<boolean> {
  const current = getAiConsent();
  if (current === "granted") return true;
  if (current === "declined") return false;
  if (!asker) return false;
  if (!pending) {
    const ask = asker;
    pending = (async () => {
      try {
        const allowed = await ask();
        setAiConsent(allowed ? "granted" : "declined");
        return allowed;
      } catch {
        return false;
      } finally {
        pending = null;
      }
    })();
  }
  return pending;
}

/** Thrown by cloud features when the person turned cloud AI off. */
export const AI_CONSENT_DECLINED = "ai_consent_declined";

/** Test hook: the answer used when nothing is stored. */
export function setAiConsentDefaultForTests(value: AiConsent): void {
  defaultConsent = value;
  asker = null;
  pending = null;
}
