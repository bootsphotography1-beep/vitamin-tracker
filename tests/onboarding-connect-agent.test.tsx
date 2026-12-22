import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { PREMIUM_PAYWALL_STORAGE_KEY } from "../src/lib/premiumOffer";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { FirstMealConnectAgent } from "../src/components/firstmeal/FirstMealConnectAgent";
import { haptic } from "../src/lib/haptics";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { STORAGE_KEY } from "../src/lib/storage";

vi.mock("../src/lib/haptics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/haptics")>();
  return { ...actual, haptic: vi.fn() };
});

// Sound cues play their own haptic beats on timers. One from the sign-in step can land after a
// later tap, so they stay silent here and `haptic` records only what the page itself asks for.
vi.mock("../src/lib/sfx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/sfx")>();
  return { ...actual, cue: vi.fn() };
});

/* "Connect your AI agent": the optional step after the account. It opens on a Yes / Not right now
 * choice, and Yes shows how to connect. It is offered only when VITE_AGENT_MCP_URL is set, the
 * person has Premium and the walkthrough is a first run (not a replay from You). Every
 * other way out of the walkthrough (guest, deferred, unset URL) must behave as it always did. */

const MCP_BASE = "https://mike-mcp.example.workers.dev";
const MCP_LINK = `${MCP_BASE}/mcp`;
const EMAIL = "fin@example.com";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { host: HTMLElement; unmount: () => void } | undefined;

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  const handle = {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
  mounted = handle;
  return handle;
}

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(PremiumProvider, null, createElement(ReminderProvider, null, node))),
  );
}


/** Connecting your own AI is Premium-only (owner, 2026-12-09). These tests cover the page itself,
 *  so the device carries a founding claim: once the account signs in, it is Premium. */
function seedFoundingClaim(): void {
  window.localStorage.setItem(PREMIUM_PAYWALL_STORAGE_KEY, JSON.stringify({
    variant: "claim", firstShownAt: null, dismissedAt: null, claimedAt: null, pendingClaimAt: "2026-12-01T10:00:00.000Z",
  }));
}

/** Shows the view the app is on, so a test can see where the run landed. */
function ViewProbe() {
  const { state } = useAppState();
  return createElement("output", { "data-testid": "view-probe" }, state.view);
}

/** Puts the app on the You tab before the walkthrough mounts, so it is a replay. */
function ReplayFlow({ initialWelcomeAction }: { initialWelcomeAction?: "sign-in" }) {
  const { state, dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "navigate", view: "preferences" });
  }, [dispatch]);
  return state.view === "preferences"
    ? createElement(FirstMealFlow, { initialWelcomeAction: initialWelcomeAction ?? null })
    : createElement("div", { "data-testid": "not-yet" });
}

function firstRun(): ReactNode {
  return withProviders(createElement("div", null, createElement(FirstMealFlow, {}), createElement(ViewProbe, {})));
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

function setInputValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(host: HTMLElement, testId: string): void {
  const node = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(node, `missing ${testId}`).not.toBeNull();
  act(() => node!.click());
}

function fakeJwt(sub: string, email: string): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })).replace(/=/g, "");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = btoa(JSON.stringify({ sub, email, exp })).replace(/=/g, "");
  return `${header}.${payload}.sig`;
}

/** Stubs the Supabase password sign-in so the account step succeeds. */
function stubSignIn(): void {
  const jwt = fakeJwt("user-agent", EMAIL);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/auth/v1/token")) {
      return {
        ok: true,
        json: async () => ({
          access_token: jwt,
          refresh_token: "refresh-agent",
          expires_in: 3600,
          // A founding member: connecting your own AI is Premium-only (owner, 2026-12-09).
          user: { id: "user-agent", email: EMAIL, user_metadata: { founding_premium_claimed_at: "2026-12-01T10:00:00.000Z" } },
        }),
      } as Response;
    }
    return { ok: false, status: 400, json: async () => ({ msg: "Unexpected" }) } as Response;
  });
}

/** Fills and submits the account card. The sign-in card can start folded behind "Use email". */
async function signInWithEmail(host: HTMLElement): Promise<void> {
  const card = host.querySelector<HTMLElement>('[data-testid="signin-account-card"]');
  if (card?.hidden) click(host, "signin-use-email");
  const form = host.querySelector<HTMLFormElement>('[data-testid="signin-account-card"] form');
  expect(form, "sign-in form").not.toBeNull();
  setInputValue(form!.querySelector<HTMLInputElement>('input[type="email"]')!, EMAIL);
  setInputValue(form!.querySelector<HTMLInputElement>('input[type="password"]')!, "strongpass123");
  await act(async () => {
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

/** Welcome → "Already have an account? Sign in" → the account step → success. */
async function signInFromWelcome(host: HTMLElement): Promise<void> {
  await settle();
  click(host, "fm-welcome-signin");
  await settle();
  await signInWithEmail(host);
}

/** Welcome → "Log your first meal" → add one food → save → result. */
async function logFirstMealToResult(host: HTMLElement): Promise<void> {
  click(host, "fm-get-started");
  await settle();
  expect(host.querySelector('[data-testid="fm-add-food"]')).not.toBeNull();
  click(host, "fm-add-another-food");
  const search = host.querySelector<HTMLInputElement>('input[placeholder="Search foods"]');
  expect(search).not.toBeNull();
  setInputValue(search!, "oat");
  await settle();
  act(() => host.querySelector<HTMLButtonElement>(".food-row.search-result")!.click());
  act(() => host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button')!.click());
  click(host, "fm-save-meal");
  await settle();
  expect(host.querySelector('[data-testid="fm-result"]')).not.toBeNull();
}

/** Whether the walkthrough has closed (`deferred`, the same write the Continue exits make). The
 *  app unmounts the flow then; this harness keeps it mounted, so the run's stored state is the check. */
function runIsClosed(): boolean {
  const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
  return stored.firstMeal?.onboarding?.deferred === true;
}

function connectAgentPage(host: HTMLElement): Element | null {
  return host.querySelector('[data-testid="fm-connect-agent"]');
}

/** Taps "Connect my AI agent" and waits for the instructions to replace the choice. */
async function chooseYes(host: HTMLElement): Promise<void> {
  click(host, "fm-connect-agent-yes");
  await waitForPanel(host, "how");
}

/** The panel on screen leaves (180 ms) before the next one mounts. */
async function waitForPanel(host: HTMLElement, view: "choice" | "how"): Promise<void> {
  const panel = () => host.querySelector(`[data-testid="fm-connect-agent-${view}"]`);
  for (let tries = 0; tries < 40 && !panel(); tries += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  }
  expect(panel(), `${view} panel`).not.toBeNull();
}

function currentView(host: HTMLElement): string | null {
  return host.querySelector('[data-testid="view-probe"]')?.textContent ?? null;
}

let records: AnalyticsRecord[] = [];
let unsubscribe: (() => void) | undefined;
let originalClipboard: PropertyDescriptor | undefined;

function stubClipboard(writeText: (text: string) => Promise<void>): ReturnType<typeof vi.fn> {
  const spy = vi.fn(writeText);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: spy } });
  return spy;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  seedFoundingClaim();
  resetAnalyticsForTests();
  records = [];
  unsubscribe = onAnalyticsEvent((record) => records.push(record));
  originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  vi.stubEnv("VITE_SUPABASE_URL", "https://mock-project.supabase.co");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_testkey123456");
  vi.mocked(haptic).mockClear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  unsubscribe?.();
  window.localStorage.clear();
  resetAnalyticsForTests();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
});

describe("Connect your AI: hidden until VITE_AGENT_MCP_URL is set", () => {
  it("does not show the page when the URL is unset, and finishing the account completes the run as before", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "");
    stubSignIn();
    mounted = mount(firstRun());
    const { host } = mounted;

    await signInFromWelcome(host);

    expect(connectAgentPage(host)).toBeNull();
    expect(host.textContent).not.toContain("Connect your AI agent");
    expect(currentView(host)).toBe("diary");
    expect(runIsClosed()).toBe(true);
    expect(records.some((r) => r.event === "onboarding_step_viewed" && r.properties.step === "connect_agent")).toBe(false);
  });

  it("opens on a plain choice after the account step, without the link or the setup steps", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    mounted = mount(firstRun());
    const { host } = mounted;

    await signInFromWelcome(host);

    const page = connectAgentPage(host);
    expect(page?.getAttribute("data-view")).toBe("choice");
    expect(page?.querySelector("h1")?.textContent).toBe("Connect your AI agent");
    for (const promise of ["Log meals from a photo", "Quick-log in a chat", "Get coaching on your day", "Read your nutrition and workouts", "at no extra cost"]) {
      expect(page?.textContent).toContain(promise);
    }
    expect(host.querySelector('[data-testid="fm-connect-agent-yes"]')?.textContent).toBe("Connect my AI agent");
    expect(host.querySelector('[data-testid="fm-connect-agent-skip"]')?.textContent).toBe("Not right now");
    expect(host.querySelector('[data-testid="fm-connect-agent-link"]')).toBeNull();
    expect(host.querySelector(".fmca-back")?.hasAttribute("inert")).toBe(true);
    expect(records.some((r) => r.event === "onboarding_step_viewed" && r.properties.step === "connect_agent")).toBe(true);
  });

  it("Not right now closes the run in one tap", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    mounted = mount(firstRun());
    const { host } = mounted;
    await signInFromWelcome(host);

    click(host, "fm-connect-agent-skip");
    await settle();

    expect(currentView(host)).toBe("diary");
    expect(runIsClosed()).toBe(true);
    const done = records.filter((r) => r.event === "onboarding_step_completed" && r.properties.step === "connect_agent");
    expect(done).toHaveLength(1);
    expect(done[0].properties).toMatchObject({ skipped: true, copied: false, opened_steps: false });
  });

  it("Yes shows the link, the setup guide and steps for each app, and Back returns to the choice", async () => {
    mounted = mount(createElement(FirstMealConnectAgent, { baseUrl: MCP_BASE, onContinue: () => undefined }));
    const { host } = mounted;
    await chooseYes(host);

    expect(host.querySelector("h1")?.textContent).toBe("How to connect");
    expect(document.activeElement).toBe(host.querySelector("h1"));
    expect(host.querySelector('[data-testid="fm-connect-agent-link"]')?.textContent).toBe(MCP_LINK);
    const guide = host.querySelector<HTMLAnchorElement>('[data-testid="fm-connect-agent-guide"]');
    expect(guide?.textContent).toBe("Open setup guide");
    expect(guide?.getAttribute("href")).toBe(`${MCP_BASE}/`);
    expect(guide?.getAttribute("target")).toBe("_blank");
    expect(guide?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(host.querySelector('[data-testid="fm-connect-agent-continue"]')?.textContent).toBe("Continue");

    const steps = (id: string) => host.querySelector<HTMLElement>(`[data-testid="fm-connect-agent-steps-${id}"]`)!;
    expect(steps("claude").textContent).toContain("Choose Add custom connector and paste your Mike link");
    expect(steps("chatgpt").textContent).toContain("Developer mode");
    expect(steps("grok").textContent).toContain("grok.com/connectors");
    expect(steps("other").textContent).toContain("Add a remote MCP server");
    for (const id of ["claude", "chatgpt", "grok", "other"]) expect(steps(id).querySelectorAll("li")).toHaveLength(4);
    expect(steps("claude").hasAttribute("inert")).toBe(false);
    expect(steps("chatgpt").hasAttribute("inert")).toBe(true);

    click(host, "fm-connect-agent-tab-chatgpt");
    expect(host.querySelector('[data-testid="fm-connect-agent-tab-chatgpt"]')?.getAttribute("aria-selected")).toBe("true");
    expect(steps("chatgpt").hasAttribute("inert")).toBe(false);
    expect(steps("claude").hasAttribute("inert")).toBe(true);

    const press = (key: string) => act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
    host.querySelector<HTMLElement>('[data-testid="fm-connect-agent-tab-chatgpt"]')!.focus();
    press("End");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("fm-connect-agent-tab-other");
    press("ArrowRight");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("fm-connect-agent-tab-claude");

    click(host, "fm-connect-agent-back");
    await waitForPanel(host, "choice");
    expect(host.querySelector("h1")?.textContent).toBe("Connect your AI agent");
  });

  it("switches panels at once under Reduce Motion", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query.includes("reduce"), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => true,
    }) as unknown as MediaQueryList);
    mounted = mount(createElement(FirstMealConnectAgent, { baseUrl: MCP_BASE, onContinue: () => undefined }));
    click(mounted.host, "fm-connect-agent-yes");
    expect(mounted.host.querySelector('[data-testid="fm-connect-agent-how"]')).not.toBeNull();
  });

  it("copies the link, shows Copied with a light haptic, and Continue lands on the diary", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    const writeText = stubClipboard(async () => undefined);
    mounted = mount(firstRun());
    const { host } = mounted;
    await signInFromWelcome(host);
    await chooseYes(host);

    vi.mocked(haptic).mockClear();
    click(host, "fm-connect-agent-copy");
    await settle();

    expect(writeText).toHaveBeenCalledWith(MCP_LINK);
    expect(host.querySelector('[data-testid="fm-connect-agent-copy"]')?.textContent).toBe("Copied");
    expect(haptic).toHaveBeenCalledWith("light");
    expect(host.querySelector('[data-testid="fm-connect-agent-copy"]')?.getAttribute("data-copied")).toBe("true");
    expect(host.querySelector('[data-testid="fm-connect-agent"]')?.getAttribute("data-copy")).toBe("copied");

    click(host, "fm-connect-agent-continue");
    await settle();

    expect(currentView(host)).toBe("diary");
    expect(runIsClosed()).toBe(true);
    const done = records.find((r) => r.event === "onboarding_step_completed" && r.properties.step === "connect_agent");
    expect(done?.properties).toMatchObject({ step: "connect_agent", skipped: false, copied: true, opened_steps: false });
    expect(records.some((r) => r.event === "onboarding_step_viewed" && r.properties.step === "connect_agent")).toBe(true);
  });

  it("records that the setup guide was opened when Continue is tapped", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    mounted = mount(firstRun());
    const { host } = mounted;
    await signInFromWelcome(host);
    await chooseYes(host);

    // A link that opens in a new tab: the click is recorded, the navigation itself is not followed here.
    const guide = host.querySelector<HTMLAnchorElement>('[data-testid="fm-connect-agent-guide"]')!;
    guide.addEventListener("click", (event) => event.preventDefault(), { once: true });
    act(() => guide.click());
    click(host, "fm-connect-agent-continue");
    await settle();

    const done = records.find((r) => r.event === "onboarding_step_completed" && r.properties.step === "connect_agent");
    expect(done?.properties).toMatchObject({ step: "connect_agent", copied: false, opened_steps: true });
  });

  it("shows the fallback message when the clipboard rejects, and keeps the link selectable", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    stubClipboard(() => Promise.reject(new Error("denied")));
    mounted = mount(firstRun());
    const { host } = mounted;
    await signInFromWelcome(host);
    await chooseYes(host);

    vi.mocked(haptic).mockClear();
    click(host, "fm-connect-agent-copy");
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t copy. Press and hold the link to copy it.");
    expect(host.querySelector('[data-testid="fm-connect-agent-copy"]')?.textContent).toBe("Copy link");
    expect(host.querySelector('[data-testid="fm-connect-agent"]')?.getAttribute("data-copy")).toBe("failed");
    expect(haptic).not.toHaveBeenCalledWith("light");
  });

  it("shows the fallback message when the browser has no clipboard API", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    mounted = mount(firstRun());
    const { host } = mounted;
    await signInFromWelcome(host);
    await chooseYes(host);

    click(host, "fm-connect-agent-copy");
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t copy. Press and hold the link to copy it.");
  });

  it("resets Copied back to Copy link after two seconds", async () => {
    vi.useFakeTimers();
    try {
      stubClipboard(async () => undefined);
      mounted = mount(createElement(FirstMealConnectAgent, { baseUrl: MCP_BASE, onContinue: () => undefined }));
      const { host } = mounted;
      click(host, "fm-connect-agent-yes");
      act(() => {
        vi.advanceTimersByTime(180);
      });

      click(host, "fm-connect-agent-copy");
      // Let the clipboard promise settle before reading the label.
      await act(async () => {
        await Promise.resolve();
      });
      expect(host.querySelector('[data-testid="fm-connect-agent-copy"]')?.textContent).toBe("Copied");

      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(host.querySelector('[data-testid="fm-connect-agent-copy"]')?.textContent).toBe("Copied");

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(host.querySelector('[data-testid="fm-connect-agent-copy"]')?.textContent).toBe("Copy link");
    } finally {
      vi.useRealTimers();
    }
  });

  /** A signed-in person who has just logged a meal: skipping targets takes the already-signed-in path. */
  function seedSignedIn(): void {
    window.localStorage.setItem(
      AUTH_SESSION_KEY,
      JSON.stringify({
        accessToken: "token-agent",
        refreshToken: "refresh-agent",
        expiresAt: Date.now() + 3_600_000,
        user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: EMAIL, foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
      }),
    );
    // Founding Premium now comes from the Supabase mike_pro row, not account metadata.
    window.localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => ({ ok: false, status: 400, json: async () => ({}) }) as Response,
    );
  }

  it("signed in: skipping targets shows the page, and Continue closes the run", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    seedSignedIn();
    mounted = mount(firstRun());
    const { host } = mounted;
    await settle();
    await logFirstMealToResult(host);

    click(host, "fm-skip-account");
    await settle();

    expect(connectAgentPage(host)).not.toBeNull();
    await chooseYes(host);
    expect(host.querySelector('[data-testid="fm-connect-agent-link"]')?.textContent).toBe(MCP_LINK);
    expect(records.some((r) => r.event === "onboarding_step_viewed" && r.properties.step === "connect_agent")).toBe(true);

    click(host, "fm-connect-agent-continue");
    await settle();

    expect(currentView(host)).toBe("diary");
    expect(runIsClosed()).toBe(true);
  });
    window.localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));

  it("signed in with the URL unset: skipping targets closes the run straight away", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "");
    seedSignedIn();
    mounted = mount(firstRun());
    const { host } = mounted;
    await settle();
    await logFirstMealToResult(host);

    click(host, "fm-skip-account");
    await settle();

    expect(connectAgentPage(host)).toBeNull();
    expect(currentView(host)).toBe("diary");
    expect(runIsClosed()).toBe(true);
  });

  it("never shows the page after 'Continue as guest' from the account step", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    mounted = mount(firstRun());
    const { host } = mounted;
    await settle();
    await logFirstMealToResult(host);

    click(host, "fm-skip-account");
    await settle();
    expect(host.querySelector("h1")?.textContent).toBe("Create your account");
    // In onboarding, "Skip for now" continues as a guest straight away.
    click(host, "signin-skip-account");
    await settle();

    expect(connectAgentPage(host)).toBeNull();
    expect(host.textContent).not.toContain("Connect your AI agent");
    expect(currentView(host)).toBe("diary");
  });

  it("never shows the page for a replay opened from You, even with the URL set", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", MCP_BASE);
    stubSignIn();
    // A replay from You hides the welcome's sign-in link, so open the account step directly.
    mounted = mount(withProviders(createElement(ReplayFlow, { initialWelcomeAction: "sign-in" })));
    const { host } = mounted;
    await settle();
    expect(host.querySelector("form")).not.toBeNull();

    await signInWithEmail(host);

    expect(connectAgentPage(host)).toBeNull();
    expect(host.textContent).not.toContain("Connect your AI agent");
  });
});
