// @vitest-environment happy-dom
/* Photo logging is for Mike Pro and founding members (Fin, 2027-01-01). Everyone else sees barcode only, and nothing that
 * could start a purchase. Premium resolves through the real PremiumProvider from Supabase `user_entitlements` rows. */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchScreen } from "../src/components/SearchScreen";
import { PhoneScanner } from "../src/components/scan/PhoneScanner";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import * as entitlements from "../src/lib/entitlements";
import { PAYWALLS_LIVE } from "../src/lib/featureFlags";
import { MEAL_PHOTOS_ENABLED, setMealPhotosEnabled } from "../src/lib/mikeFeatures";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";

const user = { id: "710e490c-0710-468c-bcb7-000000000001", email: "fixture@example.com", createdAt: "2026-12-02T12:00:00Z" };
vi.mock("../src/state/AuthContext", async (original) => ({
  ...(await original<typeof import("../src/state/AuthContext")>()),
  useAuthOptional: () => ({ status: "authenticated", user }),
}));

const row = (source: string, more = {}) => ({ entitlement_id: "mike_pro", status: "active", source, expires_at: null, ...more });
let root: Root;
let host: HTMLElement;

function Open() {
  const { dispatch } = useAppState();
  useEffect(() => { dispatch({ type: "openSearch" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

async function search(rows: entitlements.EntitlementRow[]) {
  vi.spyOn(entitlements, "fetchServerEntitlements").mockResolvedValue({ ok: true, rows });
  await act(async () => root.render(<UndoToastProvider><PremiumProvider><AppStateProvider><SearchScreen /><Open /></AppStateProvider></PremiumProvider></UndoToastProvider>));
  await act(async () => { await Promise.resolve(); });
}
const tools = () => [...host.querySelectorAll(".search-field button")].map((el) => el.getAttribute("aria-label"));
const tap = async (label: string) => {
  await act(async () => { host.querySelector<HTMLButtonElement>(`.search-field [aria-label="${label}"]`)!.click(); });
  await vi.waitFor(() => expect(document.querySelector(".sc-dialog")).not.toBeNull(), { timeout: 20_000 });
};
const modes = () => [...document.querySelectorAll(".sc-modes button")].map((el) => el.textContent);

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  // The scanner grows out of its button with the Web Animations API, which happy-dom lacks.
  Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as never;
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  setMealPhotosEnabled(MEAL_PHOTOS_ENABLED);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("photo logging", () => {
  it("ships on, with paywalls off", () => {
    expect(MEAL_PHOTOS_ENABLED).toBe(true);
    expect(PAYWALLS_LIVE).toBe(false);
  });

  it.each(["grandfathered", "revenuecat", "manual"])("a %s Pro account gets the camera, which opens the food scan", async (source) => {
    await search([row(source)]);
    expect(tools()).toEqual(["Take photo", "Scan barcode"]);
    await tap("Take photo");
    expect(document.querySelector(".sc-dialog")!.getAttribute("data-mode")).toBe("Food");
    expect(modes()).toEqual(["Food", "Barcode"]);
    expect(document.querySelector('[aria-label="Take food photo"]')).not.toBeNull();
  }, 30_000);

  it.each([
    ["no Pro row", []],
    ["a revoked row", [row("grandfathered", { status: "revoked" })]],
    ["an expired row", [row("manual", { expires_at: "2026-01-01T00:00:00Z" })]],
  ])("an account with %s sees barcode only, and the scanner has no food mode or upsell", async (_name, rows) => {
    await search(rows);
    expect(tools()).toEqual(["Scan barcode"]);
    await tap("Scan barcode");
    expect(document.querySelector(".sc-dialog")!.getAttribute("data-mode")).toBe("Barcode");
    expect(modes()).toEqual([]);
    expect(document.querySelector('[aria-label="Take food photo"], .mike-pro, .pw-upgrade')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Mike Pro|Upgrade|photo/i);
  }, 30_000);

  it("Pro loses the camera too when the switch is off", async () => {
    setMealPhotosEnabled(false);
    await search([row("grandfathered")]);
    expect(tools()).toEqual(["Scan barcode"]);
  });

  it("a shutter press without Pro sends nothing, even if Food mode were open", async () => {
    vi.spyOn(entitlements, "fetchServerEntitlements").mockResolvedValue({ ok: true, rows: [] });
    const entry = { current: document.body.appendChild(document.createElement("button")) };
    await act(async () => root.render(<PremiumProvider><AppStateProvider>
      <PhoneScanner entry={entry} startMode="Food" food preview={false} when={{ date: "2027-01-01", meal: "lunch", time: "" }}
        onClose={() => {}} onCreate={() => {}} onLabel={() => {}} onSelect={() => {}} />
    </AppStateProvider></PremiumProvider>));
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Take food photo"]')!.click(); });
    expect(document.querySelector(".sc-frame [role=status]")!.textContent).toBe("Photo logging requires Mike Pro.");
    expect(vi.mocked(fetch).mock.calls.some(([url]) => /photo-log|mike-chat/.test(String(url)))).toBe(false);
  });
});
