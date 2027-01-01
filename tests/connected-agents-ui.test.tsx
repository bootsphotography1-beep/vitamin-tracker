import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { PremiumPaywallContext } from "../src/state/PremiumPaywallContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { QuickLogScreen } from "../src/components/QuickLogScreen";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { ConnectedAgentsScreen } from "../src/components/ConnectedAgentsScreen";
import { haptic } from "../src/lib/haptics";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { STORAGE_KEY, type CustomFood, type DiaryEntry } from "../src/lib/storage";

vi.mock("../src/lib/haptics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/haptics")>();
  return { ...actual, haptic: vi.fn() };
});

const BASE = "http://localhost:8787";
const USER = "11111111-1111-4111-8111-111111111111";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  // The screen renders into a portal on document.body (the Settings stack is transformed).
  return document.body;
}

/** Let pending promises (the grants request) and React's updates settle. */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 0));
  });
  await act(async () => {
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 0));
  });
}

/** The v7 revoke button sits inside a `display: contents` span carrying the test id. */
function revokeButton(host: HTMLElement, id: string): Element | null {
  return host.querySelector(`[data-testid="agent-disconnect-${id}"] button`);
}

function click(el: Element | null): void {
  expect(el).not.toBeNull();
  act(() => {
    (el as HTMLElement).click();
  });
}

function withProviders(node: ReactNode): ReactNode {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null,
    createElement(PremiumProvider, null, createElement(ReminderProvider, null, node))));
}

function todayKey(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function seedDiary(entries: DiaryEntry[], customFoods: CustomFood[] = []): void {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      diary: entries,
      customFoods,
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }),
  );
  window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
}

/** A signed-in free account: connected agents are free for everyone (Fin, 2026-12-22). */
function seedSession(userId = USER, accessToken = "token-abc"): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({
      accessToken, refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000,
      user: { id: userId, email: "maya@example.invalid" },
    }),
  );
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

interface Route {
  method: string;
  path: string;
  respond: () => Response;
}

/** Answer only the routes listed; anything else is a 404 so a stray request cannot pass silently. */
function mockFetch(routes: Route[]) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const route = routes.find((r) => r.method === method && url === `${BASE}${r.path}`);
    return route ? route.respond() : json({ error: "not mocked" }, 404);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const HOUR = 3_600_000;
const GRANTS = {
  grants: [
    {
      id: "grant-1",
      clientName: "Claude",
      scopes: ["diary:write", "diary:read"],
      createdAt: new Date(Date.now() - 6 * 24 * HOUR).toISOString(),
      lastUsedAt: new Date(Date.now() - 2 * HOUR).toISOString(),
    },
    { id: "grant-2", clientName: "ChatGPT", scopes: [], createdAt: new Date(Date.now() - 2 * 24 * HOUR).toISOString(), lastUsedAt: null },
  ],
};

beforeEach(() => {
  vi.stubEnv("VITE_AGENT_MCP_URL", BASE);
  vi.mocked(haptic).mockClear();
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("MCP diary-only foods in the app", () => {
  beforeEach(() => {
    // A cached snapshot from an older build, plus the separate food the person can reuse.
    const foodId = "snap-agent:test:meal:0";
    const name = "Synthetic bowl";
    const serving = { servingGrams: 100, servingLabel: "100 g", perServing: { energy: 120 }, createdAt: 1 };
    seedDiary([
      { id: "old", foodId, name, date: todayKey(), grams: 450, amount: 1.5, unit: "bowl", meal: "lunch", addedAt: 2, agent: { client: "Test", grantId: "test" } },
      { id: "other", foodId: "agent:test:saved:0", name: "Saved example", date: todayKey(), grams: 100, meal: "lunch", addedAt: 1 },
    ], [
      { id: foodId, name, ...serving, quickMacro: true },
      { id: "agent:test:saved:0", name: "Saved example", ...serving },
    ]);
  });

  it("renders a legacy log with its serving and calories in Today", () => {
    const host = mount(withProviders(createElement(DiaryScreen)));
    const row = host.querySelector('[data-testid="diary-swipe-row-old"]');
    expect(row?.textContent).toContain("Synthetic bowl");
    expect(row?.textContent).toContain("540");
    expect(row?.textContent).toMatch(/(?:1.5|1 ?\u00bd).*bowl/);
    expect(row?.textContent).not.toContain("Custom meal");
  });

  it("omits the snapshot from quick log and keeps the saved food", () => {
    const host = mount(withProviders(createElement(QuickLogScreen)));
    expect(host.textContent).toContain("Saved example");
    expect(host.textContent).not.toContain("Synthetic bowl");
  });

  it("keeps snapshots out of search, custom foods and custom meals", () => {
    const host = mount(withProviders(createElement(UndoToastProvider, null, createElement(SearchScreen))));
    for (const tab of ["all", "my", "meals"]) {
      click(host.querySelector(`[data-testid="search-chip-${tab}"]`));
      expect(host.textContent).not.toContain("Synthetic bowl");
      if (tab === "my") expect(host.textContent).toContain("Saved example");
    }
  });
});

describe("Today: the 'via <agent>' tag", () => {
  it("tags an entry an agent logged and leaves the entries the person logged untagged", () => {
    const today = todayKey();
    seedDiary([
      { id: "agent-1", date: today, foodId: "usda-173904", grams: 80, name: "Rolled oats, dry", meal: "breakfast", addedAt: 100, agent: { client: "Claude", grantId: "grant-1" } },
      { id: "plain-1", date: today, foodId: "usda-173904", grams: 40, name: "Banana", meal: "breakfast", addedAt: 200 },
    ]);

    const host = mount(withProviders(createElement(DiaryScreen)));

    const tag = host.querySelector('[data-testid="diary-agent-tag-agent-1"]');
    expect(tag?.textContent).toBe("via Claude");
    expect(host.querySelector('[data-testid="diary-agent-tag-plain-1"]')).toBeNull();
    expect(host.querySelector('[data-testid="diary-swipe-row-agent-1"]')?.textContent).toContain("via Claude");
    const row = host.querySelector('button.mike-food-row[aria-label*="Rolled oats"]');
    expect(row?.getAttribute("aria-label")).toContain("via Claude");
  });

  it("is styled as 12px secondary text in the app's tokens, with no rule divider", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/connected-agents.css"), "utf8");
    expect(css).toMatch(/\.mike-food-agent-tag \{[^}]*color: var\(--mike-text-2\);[^}]*font-size: 12px;/);
    expect(css).not.toContain("--mike-rule");
    expect(css).toMatch(/\.mike-agents-subpage \.mike-agents-title \{[^}]*font-family: var\(--font-display\);/);
  });
});

describe("Connected agents screen", () => {
  it("lists each connected agent with when it connected and when it was last used", async () => {
    const fetchMock = mockFetch([{ method: "GET", path: "/api/grants", respond: () => json(GRANTS) }]);
    seedSession();

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();

    expect(host.querySelector("h1")?.textContent).toBe("Connect an agent");
    const claude = host.querySelector('[data-testid="agent-grant-grant-1"]')!;
    expect(claude.textContent).toContain("Claude");
    expect(claude.textContent).toMatch(/Connected · last active /);
    const chatgpt = host.querySelector('[data-testid="agent-grant-grant-2"]')!;
    expect(chatgpt.textContent).toContain("ChatGPT");
    expect(chatgpt.textContent).toContain("Connected · not used yet");
    expect(host.querySelector('[data-testid="connected-agents-empty"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchMock).mock.calls[0][1]).toMatchObject({ method: "GET" });

    // The connection card shows the MCP server address.
    expect(host.textContent).toContain(`${BASE}/mcp`);
  });

  it("shows 'No agents yet' when nothing is connected", async () => {
    mockFetch([{ method: "GET", path: "/api/grants", respond: () => json({ grants: [] }) }]);
    seedSession();

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();

    expect(host.querySelector('[data-testid="connected-agents-empty"]')?.textContent).toContain("No agents yet");
    expect(host.querySelector('[data-testid="agent-grant-grant-1"]')).toBeNull();
  });

  it("asks to sign in again when there is no session, without calling the server", async () => {
    const fetchMock = mockFetch([{ method: "GET", path: "/api/grants", respond: () => json(GRANTS) }]);

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();

    expect(host.querySelector('[data-testid="connected-agents-error"]')?.textContent).toContain("Sign in again");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows an error when the list fails, and Try again loads it", async () => {
    let attempts = 0;
    mockFetch([
      {
        method: "GET",
        path: "/api/grants",
        respond: () => {
          attempts += 1;
          return attempts === 1 ? json({ error: "boom" }, 500) : json(GRANTS);
        },
      },
    ]);
    seedSession();

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();
    expect(host.querySelector('[data-testid="connected-agents-error"]')?.textContent).toContain("Couldn’t load your connected agents");

    click(host.querySelector('[data-testid="connected-agents-error"] button'));
    await flush();
    expect(host.querySelector('[data-testid="agent-grant-grant-1"]')).not.toBeNull();
    expect(attempts).toBe(2);
  });

  it("asks before revoking, then removes the agent and buzzes with a warning", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/grants", respond: () => json(GRANTS) },
      { method: "DELETE", path: "/api/grants/grant-1", respond: () => new Response(null, { status: 204 }) },
    ]);
    seedSession();

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();

    click(revokeButton(host, "grant-1"));
    expect(host.querySelector('[data-testid="agent-confirm-grant-1"]')?.textContent).toContain("Claude stops logging food");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);

    click(host.querySelector('[data-testid="agent-confirm-disconnect-grant-1"]'));
    await flush();

    expect(vi.mocked(haptic)).toHaveBeenCalledWith("warning");
    const deletes = fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes).toHaveLength(1);
    expect(String(deletes[0][0])).toBe(`${BASE}/api/grants/grant-1`);
    expect(host.querySelector('[data-testid="agent-grant-grant-1"]')).toBeNull();
    expect(host.querySelector('[data-testid="agent-grant-grant-2"]')).not.toBeNull();
  });

  it("cancelling the confirmation revokes nothing", async () => {
    const fetchMock = mockFetch([{ method: "GET", path: "/api/grants", respond: () => json(GRANTS) }]);
    seedSession();

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();
    click(revokeButton(host, "grant-1"));
    click(Array.from(host.querySelectorAll('[data-testid="agent-confirm-grant-1"] button')).find((b) => b.textContent === "Cancel") ?? null);

    expect(host.querySelector('[data-testid="agent-confirm-grant-1"]')).toBeNull();
    expect(host.querySelector('[data-testid="agent-grant-grant-1"]')).not.toBeNull();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
  });

  it("keeps the agent listed and says so when revoking fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/grants", respond: () => json(GRANTS) },
      { method: "DELETE", path: "/api/grants/grant-1", respond: () => json({ error: "boom" }, 500) },
    ]);
    seedSession();

    const host = mount(withProviders(createElement(ConnectedAgentsScreen, { onBack: () => {} })));
    await flush();
    click(revokeButton(host, "grant-1"));
    click(host.querySelector('[data-testid="agent-confirm-disconnect-grant-1"]'));
    await flush();

    expect(host.querySelector('[data-testid="agent-grant-grant-1"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="agent-confirm-grant-1"]')?.textContent).toContain("Couldn’t revoke this agent");
  });
});

describe("Settings: the Connected agents row", () => {
  const ROW = '[data-testid="open-connected-agents"]';

  it("shows for a signed-in account when the server is configured", () => {
    seedSession();
    const host = mount(withProviders(createElement(PreferencesScreen)));
    const row = host.querySelector(ROW);
    expect(row?.textContent).toContain("Connected agents");
    expect(row?.textContent).toContain("Log food from Claude, ChatGPT and more");
  });

  // Figma 299:5875: the row is always listed under Help and extras, with the same copy. Where the
  // feature can't work yet, the tap goes where it can be unlocked instead of hiding the row.
  it("opens for a signed-in account without Premium: using your own agent is not behind Pro", () => {
    seedSession();
    const openPaywall = vi.fn();
    const host = mount(withProviders(createElement(PremiumPaywallContext.Provider,
      { value: { isOfferOpen: false, showTodayBanner: false, openPaywall } }, createElement(PreferencesScreen))));
    const row = host.querySelector(ROW);
    expect(row?.textContent).toContain("Log food from Claude, ChatGPT and more");
    click(row);
    expect(openPaywall).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="connected-agents-screen"]')).not.toBeNull();
  });

  it("is listed when signed out and goes to sign in", () => {
    let view = "";
    function ViewProbe() {
      view = useAppState().state.view;
      return null;
    }
    const host = mount(withProviders(createElement("div", null, createElement(PreferencesScreen), createElement(ViewProbe))));
    const row = host.querySelector(ROW);
    expect(row?.textContent).toContain("Connected agents");
    click(row);
    expect(view).toBe("account");
    expect(host.querySelector('[data-testid="connected-agents-screen"]')).toBeNull();
  });

  it("is listed when VITE_AGENT_MCP_URL is not set, and its page says the build has no agents", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "");
    seedSession();
    const host = mount(withProviders(createElement(PreferencesScreen)));
    click(host.querySelector(ROW));
    await flush();
    const screen = host.querySelector('[data-testid="connected-agents-screen"]');
    expect(screen).not.toBeNull();
    expect(screen?.textContent).toContain("Connected agents aren’t available in this build.");
  });

  it("is listed for an on-device account, which has no server identity, and goes to sign in", () => {
    seedSession("acct-local-1", "local-token");
    let view = "";
    function ViewProbe() {
      view = useAppState().state.view;
      return null;
    }
    const host = mount(withProviders(createElement("div", null, createElement(PreferencesScreen), createElement(ViewProbe))));
    // Signed in on this device (no "Sign in" row), and the agents row is still listed.
    const signIn = Array.from(host.querySelectorAll("button.settings-row")).find((b) => b.textContent?.startsWith("Sign in"));
    expect(signIn).toBeUndefined();
    click(host.querySelector(ROW));
    expect(view).toBe("account");
  });

  it("opens the Connected agents screen from Settings", async () => {
    mockFetch([{ method: "GET", path: "/api/grants", respond: () => json({ grants: [] }) }]);
    seedSession();
    const host = mount(withProviders(createElement(PreferencesScreen)));

    click(host.querySelector(ROW));
    await flush();

    expect(host.querySelector('[data-testid="connected-agents-screen"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="connected-agents-empty"]')?.textContent).toContain("No agents yet");
  });
});

describe("Quick Log: the Log with your agent row", () => {
  it("shows for a free signed-in account", async () => {
    mockFetch([{ method: "GET", path: "/api/grants", respond: () => json({ grants: [] }) }]);
    seedSession();
    const host = mount(withProviders(createElement(QuickLogScreen)));
    await flush();
    expect(host.querySelector('[data-testid="ql-agent-dismiss"]')).not.toBeNull();
  });

  it("stays hidden when signed out", async () => {
    const host = mount(withProviders(createElement(QuickLogScreen)));
    await flush();
    expect(host.querySelector('[data-testid="ql-agent-dismiss"]')).toBeNull();
  });
});
