// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoundingNoticeProvider } from "../src/components/premium/FoundingNoticeProvider";
import { useFoundingNotice } from "../src/state/FoundingNoticeContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import * as entitlements from "../src/lib/entitlements";
import * as analytics from "../src/lib/analytics";
import * as haptics from "../src/lib/haptics";
import * as auth from "../src/lib/supabaseAuth";
import * as notifications from "../src/lib/nativeNotifications";
import { foundingMemberSince } from "../src/lib/foundingNotice";
import { FOUNDING_CLAIMS_CLOSE_AT } from "../src/lib/premiumOffer";

const grant = { entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null };
const signup = "2026-12-02T12:00:00Z";
const claimed = "2026-12-07T12:00:00Z";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let user: auth.AuthUser;
let workout = false;
let index = 0;
const nextUser = () => ({
  id: `710e490c-0710-468c-bcb7-${String(++index).padStart(12, "0")}`,
  email: "fixture@example.com", createdAt: signup, foundingPremiumClaimedAt: claimed,
});

vi.mock("../src/state/AuthContext", () => ({
  useAuthOptional: () => ({ status: "authenticated", user }),
}));
vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => ({ data: { draft: workout ? {} : undefined }, page: null }),
}));

function Account() {
  const reopen = useFoundingNotice();
  return reopen ? <button id="reopen" onClick={reopen}>View pass</button> : null;
}

let root: Root;
let host: HTMLElement;
async function render() {
  await act(async () => root.render(
    <StrictMode>
      <PremiumProvider>
        <FoundingNoticeProvider suspended={false}><Account /></FoundingNoticeProvider>
      </PremiumProvider>
    </StrictMode>,
  ));
}
function unmount() {
  act(() => root.unmount());
  host.remove();
}
function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
}
const dialog = () => document.querySelector<HTMLElement>('[data-testid="founding-notice"]');
const events = () => vi.mocked(analytics.trackEvent).mock.calls.map(([name]) => name)
  .filter(name => name.startsWith("founding_notice_"));

beforeEach(() => {
  user = nextUser();
  workout = false;
  vi.spyOn(entitlements, "fetchServerEntitlements").mockResolvedValue({ ok: true, rows: [grant] });
  vi.spyOn(analytics, "trackEvent").mockImplementation(() => {});
  vi.spyOn(haptics, "haptic").mockImplementation(() => {});
  vi.spyOn(auth, "saveFoundingNoticeSeen").mockResolvedValue(true);
  vi.spyOn(notifications, "sendFoundingNotice").mockResolvedValue(true);
  mount();
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "hidden");
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("founding notice", () => {
  it("shows once per user, syncs on display and remains available from Account", async () => {
    await render();
    expect(dialog()?.textContent).toContain("Member since December 7, 2026");
    expect(dialog()?.querySelector("a")?.href).toBe("https://x.com/BootsFin");
    expect(auth.saveFoundingNoticeSeen).toHaveBeenCalledWith(user.id);
    expect(notifications.sendFoundingNotice).not.toHaveBeenCalled();
    act(() => dialog()!.querySelector("button")!.click());
    expect(events()).toEqual(["founding_notice_shown", "founding_notice_dismissed"]);
    unmount();
    mount();
    await render();
    expect(dialog()).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>("#reopen")!.click());
    expect(dialog()).not.toBeNull();
    expect(auth.saveFoundingNoticeSeen).toHaveBeenCalledTimes(1);
    user = nextUser();
    await render();
    expect(auth.saveFoundingNoticeSeen).toHaveBeenCalledTimes(2);
  });

  it("waits behind the launch splash without marking the notice shown", async () => {
    const splash = document.createElement("div");
    splash.dataset.testid = "cold-start-splash";
    document.body.appendChild(splash);
    try {
      await render();
      expect(dialog()).toBeNull();
      expect(auth.saveFoundingNoticeSeen).not.toHaveBeenCalled();
      await act(async () => {
        splash.remove();
        await new Promise(resolve => setTimeout(resolve, 10));
      });
      expect(dialog()).not.toBeNull();
    } finally {
      splash.remove();
    }
  });

  it("honors the account receipt on a clean install and defers a manual open during training", async () => {
    user.foundingNoticeSeen = true;
    await render();
    expect(dialog()).toBeNull();
    workout = true;
    await render();
    act(() => host.querySelector<HTMLButtonElement>("#reopen")!.click());
    expect(dialog()).toBeNull();
    workout = false;
    await render();
    expect(dialog()).not.toBeNull();
    expect(auth.saveFoundingNoticeSeen).not.toHaveBeenCalled();
  });

  it("waits for the workout to end, then gives just one light impact at 600 ms", async () => {
    vi.useFakeTimers();
    workout = true;
    await render();
    expect(dialog()).toBeNull();
    expect(events()).toEqual([]);
    expect(auth.saveFoundingNoticeSeen).not.toHaveBeenCalled();
    workout = false;
    await render();
    expect(dialog()).not.toBeNull();
    act(() => vi.advanceTimersByTime(599));
    expect(haptics.haptic).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(3000));
    expect(haptics.haptic).toHaveBeenCalledWith("light");
    expect(haptics.haptic).toHaveBeenCalledTimes(1);
  });

  it("only requests one background alert, leaving the sheet for the next foreground", async () => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    await render();
    expect(notifications.sendFoundingNotice).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    unmount();
    mount();
    await render();
    expect(notifications.sendFoundingNotice).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(document, "hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(dialog()).not.toBeNull();
  });

  it("resolves immediately with no impact for reduced motion", async () => {
    vi.useFakeTimers();
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    vi.spyOn(window, "matchMedia").mockReturnValue({ ...query, matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as MediaQueryList);
    await render();
    expect(dialog()?.closest("[data-motion]")?.getAttribute("data-motion")).toBe("reduced");
    act(() => vi.advanceTimersByTime(1000));
    expect(haptics.haptic).not.toHaveBeenCalled();
  });

  it.each([
    ["metadata only", []], ["paid", [{ ...grant, source: "revenuecat" }]],
    ["manual", [{ ...grant, source: "manual" }]], ["revoked", [{ ...grant, status: "revoked" }]],
    ["expired", [{ ...grant, expires_at: signup }]], ["other product", [{ ...grant, entitlement_id: "other" }]],
  ] as const)("never opens or offers a pass for %s", async (_, rows) => {
    vi.mocked(entitlements.fetchServerEntitlements).mockResolvedValue({ ok: true, rows: [...rows] });
    await render();
    expect(dialog()).toBeNull();
    expect(host.querySelector("#reopen")).toBeNull();
    expect(events()).toEqual([]);
    expect(auth.saveFoundingNoticeSeen).not.toHaveBeenCalled();
    expect(notifications.sendFoundingNotice).not.toHaveBeenCalled();
  });

  it("rejects stale cached rows, including on an account change", async () => {
    await render();
    expect(dialog()).not.toBeNull();
    vi.mocked(entitlements.fetchServerEntitlements).mockResolvedValue({ ok: false, rows: [grant] });
    user = nextUser();
    await render();
    expect(dialog()).toBeNull();
    expect(host.querySelector("#reopen")).toBeNull();
    expect(events()).toEqual(["founding_notice_shown"]);
  });

  it("uses real signup for missing or late claims and excludes signups at the cutoff", () => {
    expect(foundingMemberSince({ ...user, foundingPremiumClaimedAt: null }, grant)).toBe(signup);
    expect(foundingMemberSince({ ...user, foundingPremiumClaimedAt: FOUNDING_CLAIMS_CLOSE_AT }, grant)).toBe(signup);
    expect(foundingMemberSince({ ...user, createdAt: FOUNDING_CLAIMS_CLOSE_AT }, grant)).toBeNull();
  });
});
