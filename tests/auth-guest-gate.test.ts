import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { SigninScreen } from "../src/components/SigninScreen";
import { FOOD_MAP } from "../src/data/foods";
import { addDays } from "../src/lib/dates";
import {
  AUTH_SESSION_KEY,
  isConfiguredSupabaseEnv,
  readStoredSession,
  readSupabaseConfig,
  signInWithEmail,
  signOut,
  signUpWithEmail,
} from "../src/lib/supabaseAuth";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import {
  AppStateProvider,
  initialAppState,
  reducer,
  useAppState,
  type AppState,
} from "../src/state/AppStateContext";
import { NO_SELECTION } from "../src/lib/quickLog";
import { appCss } from "./cssSection";

/* Round 35 — required account sign-up (no guest bypass), persisted local
 * salted accounts when cloud Supabase is not configured, and Quick Log
 * stepping safety (R3-F01). */

function renderInto(node: ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      environment.IS_REACT_ACT_ENVIRONMENT = previous;
    },
  };
}

function withProviders(node: ReactNode): ReactNode {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, node));
}

function AuthProbe() {
  const auth = useAuth();
  return createElement(
    "p",
    { "data-testid": "auth-probe" },
    JSON.stringify({ status: auth.status, user: auth.user, configured: auth.configured, busy: auth.busy, error: auth.error }),
  );
}

let captured: AppState | undefined;
function StateProbe() {
  captured = useAppState().state;
  return createElement(
    "p",
    { "data-testid": "state-probe" },
    JSON.stringify({ view: captured.view, customOpen: captured.customOpen }),
  );
}

function text(host: HTMLElement, selector: string): string {
  const el = host.querySelector(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el.textContent ?? "";
}

function click(host: HTMLElement, selector: string) {
  const el = host.querySelector(selector) as HTMLElement | null;
  if (!el) throw new Error(`Missing element: ${selector}`);
  act(() => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function buttonByText(host: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll("button")).find((el) => (el.textContent ?? "").trim() === label);
  if (!button) throw new Error(`Missing button: ${label}`);
  return button as HTMLButtonElement;
}

let mounted: ReturnType<typeof renderInto> | null = null;
function render(node: ReactNode) {
  mounted = renderInto(node);
  return mounted;
}

beforeEach(() => {
  window.localStorage.clear();
  captured = undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe("Supabase public configuration", () => {
  it("treats the placeholder .env.example keys as unconfigured", () => {
    const example = readFileSync(resolve(process.cwd(), ".env.example"), "utf8");
    const value = (name: string) => {
      const match = example.match(new RegExp(`^${name}=(.*)$`, "m"));
      return match ? match[1].trim() : "";
    };
    const url = value("VITE_SUPABASE_URL");
    const key = value("VITE_SUPABASE_ANON_KEY");
    expect(url).toBe("http://127.0.0.1:54321");
    expect(key).toBe("your-anon-publishable-key");
    expect(isConfiguredSupabaseEnv(url, key)).toBe(false);
    expect(isConfiguredSupabaseEnv("https://abc.supabase.co", "service_role_secret")).toBe(false);
    expect(isConfiguredSupabaseEnv("https://abc.supabase.co", "sb_publishable_realkey123")).toBe(true);
    expect(isConfiguredSupabaseEnv("ftp://abc.supabase.co", "sb_publishable_realkey123")).toBe(false);
  });

  it("this build is honestly unconfigured for cloud OAuth", () => {
    expect(readSupabaseConfig().configured).toBe(false);
  });
});

describe("on-device account sign-up and sign-in", () => {
  it("starts signed out, discards corrupt sessions, and persists real salted local accounts", async () => {
    window.localStorage.setItem(AUTH_SESSION_KEY, "{not-json");
    expect(readStoredSession()).toBeNull();

    const created = await signUpWithEmail("Maya@Example.com", "strongpass123");
    expect(created.ok).toBe(true);
    expect(created.session?.user.email).toBe("maya@example.com");
    expect(readStoredSession()?.user.email).toBe("maya@example.com");

    // Plaintext password is never persisted.
    const rawAccounts = window.localStorage.getItem("mike:local-accounts:v1") ?? "";
    expect(rawAccounts).not.toContain("strongpass123");

    // Duplicate sign-up is rejected cleanly.
    const dup = await signUpWithEmail("maya@example.com", "anotherpass123");
    expect(dup.ok).toBe(false);
    expect(dup.message).toMatch(/already exists/i);

    await signOut();
    expect(readStoredSession()).toBeNull();

    // Wrong password rejected; matching password restores session.
    const bad = await signInWithEmail("maya@example.com", "wrongpassword");
    expect(bad.ok).toBe(false);
    const good = await signInWithEmail("maya@example.com", "strongpass123");
    expect(good.ok).toBe(true);
    expect(good.session?.user.email).toBe("maya@example.com");
  });
});

describe("Custom Food local access", () => {
  it("renders the label-entry form for signed-out guests and reassures local privacy", () => {
    render(withProviders(createElement("div", null, createElement(CustomFoodScreen), createElement(StateProbe))));
    expect(mounted!.host.querySelector('[data-testid="custom-food-auth-gate"]')).toBeNull();
    expect(text(mounted!.host, ".screen-head h1")).toBe("Create a food");
    expect(mounted!.host.querySelector("#custom-energy")).not.toBeNull();
    expect(buttonByText(mounted!.host, "Save custom food")).toBeTruthy();
    expect(mounted!.host.textContent).toContain("Saved privately on this device. Sign in anytime to sync.");
  });

  it("renders the full label-entry form when authenticated", () => {
    window.localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
      accessToken: "local-user-1",
      refreshToken: "local-refresh-user-1",
      expiresAt: Date.now() + 3_600_000,
      user: { id: "user-1", email: "mike@example.test" },
    }));
    expect(readStoredSession()?.user.email).toBe("mike@example.test");

    render(withProviders(createElement("div", null, createElement(CustomFoodScreen), createElement(AuthProbe))));
    expect(JSON.parse(text(mounted!.host, '[data-testid="auth-probe"]')).status).toBe("authenticated");
    expect(mounted!.host.querySelector('[data-testid="custom-food-auth-gate"]')).toBeNull();
    expect(text(mounted!.host, ".screen-head h1")).toBe("Create a food");
    expect(mounted!.host.querySelector("#custom-energy")).not.toBeNull();
    expect(buttonByText(mounted!.host, "Save custom food")).toBeTruthy();
  });
});

describe("Sign-in screen (optional onboarding skip, zero dead OAuth)", () => {
  it("shows Skip for now only when onContinueAsGuest is supplied, and omits unconfigured OAuth buttons", () => {
    render(withProviders(createElement("div", null, createElement(SigninScreen), createElement(StateProbe))));
    expect(mounted!.host.querySelector('[data-testid="signin-skip-account"]')).toBeNull();
    const body = mounted!.host.textContent ?? "";
    expect(body).not.toMatch(/continue as guest/i);
    expect(body).not.toMatch(/Continue with Apple/i);
    expect(body).not.toMatch(/Continue with Google/i);
    expect(buttonByText(mounted!.host, "Create account").disabled).toBe(false);

    const onSkip = vi.fn();
    render(withProviders(createElement(SigninScreen, { onboarding: true, onContinueAsGuest: onSkip })));
    expect(mounted!.host.textContent).toContain("Signing up is optional.");
    click(mounted!.host, '[data-testid="signin-skip-account"]');
    // Skipping asks first and spells out what a guest gives up (owner, 2026-12-04).
    expect(onSkip).not.toHaveBeenCalled();
    const confirm = mounted!.host.querySelector('[data-testid="signin-skip-confirm"]');
    expect(confirm).not.toBeNull();
    expect(mounted!.host.textContent).toContain("Are you sure?");
    expect(confirm!.textContent).toMatch(/saved only on this device/i);
    expect(confirm!.textContent).toMatch(/won't sync across your devices/i);
    expect(confirm!.textContent).toMatch(/can't talk to Mike/i);
    // Create account goes back to the form without skipping.
    click(mounted!.host, '[data-testid="signin-skip-create-account"]');
    expect(mounted!.host.querySelector('[data-testid="signin-skip-confirm"]')).toBeNull();
    expect(mounted!.host.querySelector('[data-testid="signin-account-card"]')).not.toBeNull();
    expect(onSkip).not.toHaveBeenCalled();
    // Continue as guest skips.
    click(mounted!.host, '[data-testid="signin-skip-account"]');
    click(mounted!.host, '[data-testid="signin-skip-continue"]');
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("keeps the same Back link in the heading row across Sign up / Sign in, with the sign-in password placeholder", () => {
    render(withProviders(createElement("div", null, createElement(SigninScreen))));
    const back = mounted!.host.querySelector<HTMLButtonElement>(".screen-head .text-link");
    expect(back?.textContent).toBe("Back");
    expect(mounted!.host.querySelector<HTMLInputElement>('input[type="password"]')!.placeholder).toBe("At least 8 characters");

    act(() => buttonByText(mounted!.host, "Sign in").click());
    expect(mounted!.host.querySelector("h1")?.textContent).toBe("Sign in");
    expect(mounted!.host.querySelector(".screen-head .text-link")).toBe(back);
    expect(mounted!.host.querySelector<HTMLInputElement>('input[type="password"]')!.placeholder).toBe("Your password");

    act(() => buttonByText(mounted!.host, "Sign up").click());
    expect(mounted!.host.querySelector(".screen-head .text-link")).toBe(back);
    expect(mounted!.host.querySelector<HTMLInputElement>('input[type="password"]')!.placeholder).toBe("At least 8 characters");
  });

  it("reserves the subtitle line in onboarding when there is no subtitle text, so sign-up and sign-in share a layout", () => {
    render(withProviders(createElement(SigninScreen, { onboarding: true, subtitle: "" })));
    expect(mounted!.host.querySelector(".signin-sub-slot")).not.toBeNull();
    expect(mounted!.host.querySelector(".screen-sub")).toBeNull();

    act(() => buttonByText(mounted!.host, "Sign in").click());
    expect(mounted!.host.querySelector(".signin-sub-slot")).not.toBeNull();
    expect(mounted!.host.querySelector(".screen-sub")).toBeNull();

    mounted!.unmount();
    render(withProviders(createElement(SigninScreen, { onboarding: true, subtitle: "Sign in to pick up where you left off." })));
    expect(mounted!.host.querySelector(".signin-sub-slot")).toBeNull();
    expect(mounted!.host.querySelector(".screen-sub")?.textContent).toBe("Sign in to pick up where you left off.");
  });

  it("stylesheet holds the stable-header rules (Back never wraps; title and subtitle reserve their lines)", () => {
    const css = appCss();
    expect(css).toMatch(/\.signin \.screen-head \{\s*align-items: center;\s*flex-wrap: nowrap;\s*\}/);
    expect(css).toMatch(/\.signin \.screen-head > \.heading,\s*\.signin \.screen-head > \.fm-title \{[^}]*min-height: 1\.98em;/);
    expect(css).toMatch(/\.signin-onboarding \.screen-sub,\s*\.signin-sub-slot \{[^}]*min-height: 42px;/);
  });
});

describe("Quick Log R3-F01 — stepping days", () => {
  it("opens with nothing selected and keeps the person's own pick across date changes", () => {
    const OATS = "usda-173904";
    expect(FOOD_MAP[OATS]).toBeTruthy();
    const state = initialAppState();
    const today = state.selectedDate;
    const yesterday = addDays(today, -1);
    const diary = [{
      id: "yesterday-oats",
      date: yesterday,
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast" as const,
      addedAt: 1,
    }];

    // Nothing is chosen for the person: the list is a menu, not a preselection.
    const opened = reducer({ ...state, diary }, { type: "openQuickLog" });
    expect(opened.quickLog.selection).toEqual(NO_SELECTION);

    const onYesterday = reducer(opened, { type: "setQuickLogDate", date: yesterday });
    expect(onYesterday.quickLog.date).toBe(yesterday);
    expect(onYesterday.quickLog.selection).toEqual(NO_SELECTION);

    const backToToday = reducer(onYesterday, { type: "setQuickLogDate", date: today });
    expect(backToToday.quickLog.date).toBe(today);
    expect(backToToday.quickLog.selection).toEqual(NO_SELECTION);

    // An explicit pick is the person's batch and survives stepping days both ways.
    const pick = { kind: "recent" as const, foodId: OATS, grams: 40 };
    const picked = reducer(opened, { type: "selectQuickLog", selection: [pick] });
    expect(picked.quickLog.selection).toEqual([pick]);
    const pickedYesterday = reducer(picked, { type: "setQuickLogDate", date: yesterday });
    expect(pickedYesterday.quickLog.selection).toEqual([pick]);
    const pickedBack = reducer(pickedYesterday, { type: "setQuickLogDate", date: today });
    expect(pickedBack.quickLog.date).toBe(today);
    expect(pickedBack.quickLog.selection).toEqual([pick]);
  });
});
