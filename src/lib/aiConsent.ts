/**
 * Consent for Mike's cloud AI (App Review Guideline 5.1.2(i)).
 *
 * Logging food by text or voice and reading nutrition labels send data
 * through Mike's server to a third-party AI (Google Gemini). Ask Mike's chat
 * answers and recipe search would too, but they are off in this build
 * (src/lib/mikeFeatures.ts).
 *
 *  - "unset"    food logs stay local. The package camera explains the upload
 *               before its final capture, which authorizes only that scan.
 *               Other AI features still ask before their first request.
 *  - "granted"  cloud AI on.
 *  - "declined" cloud AI off. Mike answers on the device, matches foods
 *               itself, and asks for label numbers to be typed in.
 *
 * The answer is kept on the device and can be changed in Profile › Privacy.
 * If the AI provider ever changes, bump AI_CONSENT_KEY so everyone is asked
 * again (the privacy policy promises this).
 */

/** The answer for food text and package labels. Builds since December use this key, so nobody is asked again. */
export const AI_CONSENT_KEY = "mike:cloud-ai-consent:v1";
/** Meal photos have their own answer: a yes to food text or labels never covered them. It is asked once, when a
 *  Pro account first opens photo logging, and can be changed in Profile › Privacy. */
export const PHOTO_CONSENT_KEY = "mike:meal-photo-consent:v1";
/** Window event fired whenever the stored answer changes. */
export const AI_CONSENT_EVENT = "mike:cloud-ai-consent";
/** The provider named in the consent sheet, Settings and the privacy policy. */
export const AI_PROVIDER_NAME = "Google Gemini";
export const PRIVACY_POLICY_URL = "https://mike-beta.pages.dev/privacy";

export type AiRequestScope = "ask" | "foodLog" | "confirmedScan" | "mealPhoto";
export type AiConsent = "granted" | "declined" | "unset";

/** Unit tests exercise the cloud paths with a mocked fetch, so in Vitest the
 *  default answer is "granted". `import.meta.env.MODE` is replaced at build
 *  time, so app builds always start from "unset". */
let defaultConsent: AiConsent = import.meta.env.MODE === "test" ? "granted" : "unset";

export function getAiConsent(): AiConsent {
  try {
    const stored = window.localStorage.getItem(AI_CONSENT_KEY);
    if (stored === "granted" || stored === "declined") return stored;
  } catch {
    // Storage unavailable: fall through to the default (ask again next time).
  }
  return defaultConsent;
}

function announce(value: string): void {
  try {
    window.dispatchEvent(new CustomEvent(AI_CONSENT_EVENT, { detail: value }));
  } catch {
    // Non-browser environments have no window events.
  }
}

export function setAiConsent(value: "granted" | "declined"): void {
  try {
    window.localStorage.setItem(AI_CONSENT_KEY, value);
  } catch {
    // Keep the in-memory answer for this session at least.
    defaultConsent = value;
  }
  announce(value);
}

/** This session's answer when storage is unavailable, and the "granted" test default. */
let sessionPhotoConsent: AiConsent | null = import.meta.env.MODE === "test" ? "granted" : null;

/** The meal-photo answer. Cloud AI turned off in Profile turns photos off too. */
export function getPhotoConsent(): AiConsent {
  if (getAiConsent() === "declined") return "declined";
  try {
    const stored = window.localStorage.getItem(PHOTO_CONSENT_KEY);
    if (stored === "granted" || stored === "declined") return stored;
  } catch {
    // Storage unavailable: use this session's answer.
  }
  return sessionPhotoConsent ?? "unset";
}

export function setPhotoConsent(value: "granted" | "declined"): void {
  sessionPhotoConsent = value;
  try {
    window.localStorage.setItem(PHOTO_CONSENT_KEY, value);
    sessionPhotoConsent = null;
  } catch {
    // Keep the in-memory answer for this session at least.
  }
  announce(value);
}

export type ConsentTopic = "food" | "photo";
type ConsentAsker = (topic: ConsentTopic) => Promise<boolean>;

let asker: ConsentAsker | null = null;
const pending: Partial<Record<ConsentTopic, Promise<boolean>>> = {};

/** The consent sheet registers itself here while it is mounted. */
export function registerAiConsentAsker(next: ConsentAsker | null): () => void {
  asker = next;
  return () => {
    if (asker === next) asker = null;
  };
}

/** Respect saved choices first. Only meal photos and non-logging features may open a sheet. */
export async function requestAiConsent(scope: AiRequestScope = "ask"): Promise<boolean> {
  const topic: ConsentTopic = scope === "mealPhoto" ? "photo" : "food";
  const current = topic === "photo" ? getPhotoConsent() : getAiConsent();
  if (current === "granted") return true;
  if (current === "declined") return false;
  // A camera action never changes the saved choice or authorizes other features.
  if (scope === "foodLog" || scope === "confirmedScan") return scope === "confirmedScan";
  if (!asker) return false;
  const ask = asker;
  return pending[topic] ??= (async () => {
    try {
      const allowed = await ask(topic);
      (topic === "photo" ? setPhotoConsent : setAiConsent)(allowed ? "granted" : "declined");
      return allowed;
    } catch {
      return false;
    } finally {
      delete pending[topic];
    }
  })();
}

/** Thrown by cloud features when the person turned cloud AI off. */
export const AI_CONSENT_DECLINED = "ai_consent_declined";

/** Test hook: the answer used when nothing is stored. */
export function setAiConsentDefaultForTests(value: AiConsent): void {
  defaultConsent = value;
  asker = null;
  sessionPhotoConsent = value;
  delete pending.food;
  delete pending.photo;
}
