// @vitest-environment happy-dom
/* Build 218 (Fin, 2027-01-01): with the AI gateway set, it serves meal photos only, Coach chat is hidden, and nobody is
 * asked about cloud AI again unless a Pro account opens photo logging. */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiConsentHost } from "../src/components/AiConsentSheet";
import { PrivacyPanel } from "../src/components/PrivacyPanel";
import { PhoneScanner } from "../src/components/scan/PhoneScanner";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { TrainOverlays } from "../src/components/train/TrainOverlays";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { AI_CONSENT_KEY, PHOTO_CONSENT_KEY, getAiConsent, getPhotoConsent, requestAiConsent, setAiConsentDefaultForTests } from "../src/lib/aiConsent";
import * as entitlements from "../src/lib/entitlements";
import { coachStream, gatewayAvailable, labelScan, photoGatewayAvailable, photoLog, typeLog } from "../src/lib/llmGateway";
import { COACH_CHAT_ENABLED, GATEWAY_TEXT_ENABLED, setCoachChatEnabled } from "../src/lib/mikeFeatures";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";

const GATEWAY = "https://gateway.test.invalid";
const user = { id: "710e490c-0710-468c-bcb7-000000000002", email: "fixture@example.com", createdAt: "2026-12-02T12:00:00Z" };
vi.mock("../src/state/AuthContext", async (original) => ({
  ...(await original<typeof import("../src/state/AuthContext")>()),
  useAuthOptional: () => ({ status: "authenticated", user }),
}));

let host: HTMLElement;
let root: Root;
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("VITE_LLM_GATEWAY_URL", GATEWAY);
  fetcher = vi.fn(async () => Response.json({ items: [], captionItems: [], hidden: [] }));
  vi.stubGlobal("fetch", fetcher);
  Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as never;
  localStorage.clear();
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ accessToken: "a.b.c", refreshToken: "r", expiresAt: Date.now() + 3_600_000, user }));
  setAiConsentDefaultForTests("unset");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  setAiConsentDefaultForTests("granted");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  localStorage.clear();
});

const pro = (premium: boolean) => vi.spyOn(entitlements, "fetchServerEntitlements").mockResolvedValue({ ok: true, rows: premium
  ? [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }] : [] });
const sheet = () => document.querySelector("[data-testid='ai-consent-sheet']");
const press = async (selector: string) => {
  await act(async () => { document.querySelector<HTMLButtonElement>(selector)!.click(); });
};

async function scanner(startMode: "Food" | "Barcode", premium: boolean) {
  pro(premium);
  const entry = { current: document.body.appendChild(document.createElement("button")) };
  await act(async () => root.render(<PremiumProvider><AppStateProvider>
    <AiConsentHost />
    <PhoneScanner entry={entry} startMode={startMode} food={premium} preview={false} when={{ date: "2027-01-01", meal: "lunch", time: "" }}
      onClose={() => {}} onCreate={() => {}} onLabel={() => {}} onSelect={() => {}} />
  </AppStateProvider></PremiumProvider>));
  await act(async () => { await Promise.resolve(); });
}

describe("the gateway serves photos only", () => {
  it("sends photos there, but never typed logs, labels or Coach", async () => {
    localStorage.setItem(AI_CONSENT_KEY, "granted");
    localStorage.setItem(PHOTO_CONSENT_KEY, "granted");
    expect([GATEWAY_TEXT_ENABLED, COACH_CHAT_ENABLED]).toEqual([false, false]);
    expect(gatewayAvailable()).toBe(false);
    expect(photoGatewayAvailable()).toBe(true);
    expect(await typeLog("2 eggs")).toBeNull();
    expect(await labelScan({ panel: "data:image/jpeg;base64,AAAA" } as never)).toBeNull();
    expect(await coachStream({ message: "hi" } as never, { onDelta() {} } as never).catch(() => null)).toBeFalsy();
    expect(fetcher).not.toHaveBeenCalled();
    await photoLog({ image: "data:image/jpeg;base64,AAAA" });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([GATEWAY + "/photo-log"]);
  });
});

describe("existing answers", () => {
  it.each(["granted", "declined"] as const)("a saved %s still stands and is never asked again", async (answer) => {
    localStorage.setItem("mike:cloud-ai-consent:v1", answer);
    await act(async () => root.render(createElement(AiConsentHost)));
    expect(getAiConsent()).toBe(answer);
    for (const scope of ["ask", "foodLog", "confirmedScan"] as const) expect(await requestAiConsent(scope)).toBe(answer === "granted");
    expect(sheet()).toBeNull();
  });

  it("cloud AI turned off covers photos too, without a question", async () => {
    localStorage.setItem(AI_CONSENT_KEY, "declined");
    await scanner("Food", true);
    expect(sheet()).toBeNull();
    expect(await photoLog({ image: "data:image/jpeg;base64,AAAA" })).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => String(url).startsWith(GATEWAY))).toBe(false);
  });
});

describe("the photo question", () => {
  it("appears once, when a Pro account first opens photo logging", async () => {
    localStorage.setItem(AI_CONSENT_KEY, "granted");
    await scanner("Barcode", true);
    expect(sheet()).toBeNull();
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".sc-modes button")].find((b) => b.textContent === "Food")!.click(); });
    expect(sheet()?.getAttribute("data-topic")).toBe("photo");
    for (const text of ["meal photos", "Google Gemini", "Cloudflare Workers AI", "doesn’t save the photo", "limited time"]) expect(sheet()!.textContent).toContain(text);
    expect(sheet()!.textContent).not.toMatch(/Coach/);
    await press("[data-testid='ai-consent-allow']");
    expect(sheet()).toBeNull();
    expect([getAiConsent(), getPhotoConsent()]).toEqual(["granted", "granted"]);
    act(() => root.unmount());
    root = createRoot(host);
    await scanner("Food", true);
    expect(sheet()).toBeNull();
  });

  it("a no is kept, sends nothing and leaves the food answer alone", async () => {
    localStorage.setItem(AI_CONSENT_KEY, "granted");
    await scanner("Food", true);
    await press("[data-testid='ai-consent-decline']");
    expect([getAiConsent(), getPhotoConsent()]).toEqual(["granted", "declined"]);
    expect(await requestAiConsent("mealPhoto")).toBe(false);
    expect(await photoLog({ image: "data:image/jpeg;base64,AAAA" })).toBeNull();
    expect(sheet()).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => String(url).startsWith(GATEWAY))).toBe(false);
  });

  it("never appears for an account without Pro", async () => {
    await scanner("Barcode", false);
    expect(sheet()).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    await scanner("Food", false);
    expect(sheet()).toBeNull();
  });

  it("can be changed in Profile › Privacy, by Pro accounts only", async () => {
    localStorage.setItem(AI_CONSENT_KEY, "granted");
    localStorage.setItem(PHOTO_CONSENT_KEY, "declined");
    pro(true);
    const panel = () => root.render(<PremiumProvider><PrivacyPanel onBack={() => {}} /></PremiumProvider>);
    await act(async () => panel());
    await press("[data-testid='photo-consent-toggle']");
    expect([getAiConsent(), getPhotoConsent()]).toEqual(["granted", "granted"]);
    await press("[data-testid='ai-consent-toggle']");
    expect(document.querySelector("[data-testid='photo-consent-toggle']")).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    localStorage.setItem(AI_CONSENT_KEY, "granted");
    pro(false);
    await act(async () => panel());
    expect(document.querySelector("[data-testid='ai-consent-toggle']")).not.toBeNull();
    expect(document.querySelector("[data-testid='photo-consent-toggle'], [data-testid='privacy-meal-photos']")).toBeNull();
  });
});

describe("Coach chat is hidden", () => {
  it.each([true, false])("no Coach button on Train, and the chat page can't open (Pro: %s)", async (premium) => {
    pro(premium);
    let show: ReturnType<typeof useTraining>["show"];
    const Grab = () => { show = useTraining().show; return null; };
    const open = async () => {
      await act(async () => root.render(<PremiumProvider><AppStateProvider><TrainingProvider>
        <Grab /><TrainScreen /><TrainOverlays />
      </TrainingProvider></AppStateProvider></PremiumProvider>));
      await act(async () => { await Promise.resolve(); });
    };
    await open();
    expect(document.querySelector("h1, h2")).not.toBeNull();
    expect(document.querySelector("[aria-label='Coach']")).toBeNull();
    await act(async () => show!("chat"));
    expect(document.querySelector(".coach-chat, .tr-composer, textarea")).toBeNull();
    // The same screen with the switch on does have the button, so the check above means something.
    act(() => root.unmount());
    root = createRoot(host);
    setCoachChatEnabled(true);
    await open();
    expect(document.querySelector("[aria-label='Coach']")).not.toBeNull();
    setCoachChatEnabled(COACH_CHAT_ENABLED);
  });
});
