import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

/* Round 11 — guest mode is the default, custom foods are the sign-up gate,
 * and stepping Quick Log back to Today must restore a usable CTA (R3-F01). */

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
    // A service-role key is never accepted as a browser key.
    expect(isConfiguredSupabaseEnv("https://abc.supabase.co", "service_role_secret")).toBe(false);
    // A real-looking public pair is accepted.
    expect(isConfiguredSupabaseEnv("https://abc.supabase.co", "sb_publishable_realkey123")).toBe(true);
    expect(isConfiguredSupabaseEnv("ftp://abc.supabase.co", "sb_publishable_realkey123")).toBe(false);
  });

  it("this build is honestly unconfigured", () => {
    expect(readSupabaseConfig().configured).toBe(false);
  });
});

describe("guest mode", () => {
  it("defaults to guest with no user, no error and no busy state", () => {
    render(withProviders(createElement(AuthProbe)));
    expect(JSON.parse(text(mounted!.host, '[data-testid="auth-probe"]'))).toEqual({
      status: "guest",
      user: null,
      configured: false,
      busy: false,
      error: null,
    });
  });

  it("discards malformed or expired stored sessions instead of pretending to be signed in", () => {
    window.localStorage.setItem(AUTH_SESSION_KEY, "{not-json");
    expect(readStoredSession()).toBeNull();
    render(withProviders(createElement(AuthProbe)));
    expect(JSON.parse(text(mounted!.host, '[data-testid="auth-probe"]')).status).toBe("guest");
  });
});

describe("Custom Food sign-up gate", () => {
  it("renders the gate for guests with both honest paths forward", () => {
    render(withProviders(createElement("div", null, createElement(CustomFoodScreen), createElement(StateProbe))));
    const gate = mounted!.host.querySelector('[data-testid="custom-food-auth-gate"]');
    expect(gate).not.toBeNull();
    const gateText = gate!.textContent ?? "";
    expect(gateText).toContain("Sign up to create custom foods");
    expect(gateText).toContain("Guest mode lets you log from the full USDA and packaged food catalogue without an account.");
    expect(gateText).toContain("Sign up or sign in");
    expect(gateText).toContain("Continue as guest");
    expect(gateText).toContain("Cloud accounts aren’t available yet.");
    // The label-entry form is not shown before sign-up.
    expect(mounted!.host.querySelector("#custom-energy")).toBeNull();

    click(mounted!.host, '[data-testid="custom-food-go-signup"]');
    expect(captured!.view).toBe("signin");
    expect(captured!.customOpen).toBe(false);
  });

  it("lets a guest close the gate and stay a guest", () => {
    render(withProviders(createElement("div", null, createElement(CustomFoodScreen), createElement(StateProbe))));
    click(mounted!.host, '[data-testid="custom-food-continue-guest"]');
    expect(captured!.customOpen).toBe(false);
    expect(captured!.view).toBe("diary");
  });

  it("renders the full label-entry form when authenticated", () => {
    window.localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
      accessToken: "test-access-token",
      refreshToken: "test-refresh-token",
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

describe("Sign-in screen", () => {
  it("offers Continue as guest and honest unconfigured messaging", () => {
    render(withProviders(createElement("div", null, createElement(SigninScreen), createElement(StateProbe))));
    const guest = mounted!.host.querySelector('[data-testid="signin-continue-guest"]');
    expect(guest).not.toBeNull();
    expect(guest!.textContent).toContain("Continue as guest");
    const body = mounted!.host.textContent ?? "";
    expect(body).toContain("You don’t need an account to track meals, scan barcodes, or view nutrients.");
    expect(body).toContain("Cloud sign-in isn’t available yet. You can continue as a guest right now.");
    expect(buttonByText(mounted!.host, "Create account").disabled).toBe(true);
    expect(buttonByText(mounted!.host, "Continue with Apple").disabled).toBe(true);
    expect(buttonByText(mounted!.host, "Continue with Google").disabled).toBe(true);

    click(mounted!.host, '[data-testid="signin-continue-guest"]');
    expect(captured!.view).toBe("diary");
  });
});

describe("Quick Log R3-F01 — stepping days", () => {
  it("restores Today's preselection when stepping back from yesterday, which stays safe/unselected", () => {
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

    const opened = reducer({ ...state, diary }, { type: "openQuickLog" });
    expect(opened.quickLog.selection).toEqual({ kind: "recent", foodId: OATS, grams: 40 });

    const onYesterday = reducer(opened, { type: "setQuickLogDate", date: yesterday });
    expect(onYesterday.quickLog.date).toBe(yesterday);
    expect(onYesterday.quickLog.selection).toEqual(NO_SELECTION);

    const backToToday = reducer(onYesterday, { type: "setQuickLogDate", date: today });
    expect(backToToday.quickLog.date).toBe(today);
    expect(backToToday.quickLog.selection).toEqual({ kind: "recent", foodId: OATS, grams: 40 });
  });
});
