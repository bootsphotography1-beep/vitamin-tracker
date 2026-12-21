import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

/* GLP-1 answers stay on this device. They are never sent to product analytics
 * (PostHog), crash reports, RevenueCat, the AI services, or the account sync. The analytics wrapper is
 * mocked so every event the Settings flow emits is recorded, and a static scan checks
 * that no outbound module can even see the GLP-1 fields. */

const recorded = vi.hoisted(() => ({
  events: [] as Array<{ event: string; props: Record<string, unknown> }>,
}));

vi.mock("../src/lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/analytics")>();
  return {
    ...actual,
    trackEvent: (event: Parameters<typeof actual.trackEvent>[0], properties: Record<string, unknown> = {}) => {
      recorded.events.push({ event, props: { ...properties } });
      actual.trackEvent(event, properties);
    },
  };
});

const { Glp1Settings } = await import("../src/components/v7/Glp1Settings");
const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider } = await import("../src/state/AppStateContext");
const { ReminderProvider } = await import("../src/state/ReminderContext");
const { setBuddyPrefs, getBuddyPrefs } = await import("../src/state/buddyStore");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = join(__dirname, "..");
const GLP1_MENTION = /glp-?1/i;

/** The only files allowed to know about the GLP-1 answers. Each is on-device logic or UI. */
const ALLOWED = new Set([
  "src/App.tsx", // a comment about onboarding order
  "src/components/PreferencesScreen.tsx", // the More row
  "src/components/v7/DevGallery.tsx", // the dev-only gallery
  "src/components/v7/Glp1Choice.tsx", // the Yes/No control
  "src/components/v7/Glp1Settings.tsx", // the Settings screen
  "src/components/v7/V7Intro.tsx", // onboarding's GLP-1 step
  "src/lib/glp1Copy.ts", // copy
  "src/lib/glp1Profile.ts", // the single source of truth
  "src/lib/mealCheckInNotifications.ts", // the reminder scheduler
  "src/lib/nutrientNudges.ts", // nutrient nudges skip around GLP-1 check-ins (on-device planner)
  "src/lib/privacyScrub.ts", // REDACTS GLP-1 medication words from crash reports before anything is sent
  "src/state/NutrientNudgeContext.tsx", // passes the GLP-1 cadence to the nudge planner
  "src/state/ReminderContext.tsx", // re-plans reminders when the answer changes
  "src/state/buddyStore.ts", // on-device storage
]);

/** Outbound code: analytics, crash reporting, RevenueCat, entitlements, the AI services, account sync and the backend. */
const OUTBOUND = [
  "src/lib/analytics.ts",
  "src/lib/crashReporting.ts",
  "src/lib/revenueCat.ts",
  "src/lib/entitlements.ts",
  "src/lib/geminiVision.ts",
  "src/lib/mikeChat.ts",
  "src/lib/mikeConversation.ts",
  "src/lib/supabaseAuth.ts",
  "src/lib/agentsRequest.ts",
  "src/state/SyncContext.tsx",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return [".ts", ".tsx"].includes(extname(path)) ? [path] : [];
  });
}

describe("GLP-1 data never leaves the device", () => {
  it("is mentioned only by the on-device files on the allowlist", () => {
    const offenders = sourceFiles(join(ROOT, "src"))
      .map((file) => relative(ROOT, file).split(sep).join("/"))
      .filter((file) => GLP1_MENTION.test(readFileSync(join(ROOT, file), "utf8")))
      .filter((file) => !ALLOWED.has(file));
    expect(offenders).toEqual([]);
  });

  it("is absent from analytics, crash reporting, RevenueCat, the AI services, sync and the backend", () => {
    for (const file of OUTBOUND) {
      expect(GLP1_MENTION.test(readFileSync(join(ROOT, file), "utf8")), file).toBe(false);
    }
    const backend = [...sourceFiles(join(ROOT, "services")), ...sourceFiles(join(ROOT, "backend"))];
    for (const file of backend) {
      expect(GLP1_MENTION.test(readFileSync(file, "utf8")), relative(ROOT, file)).toBe(false);
    }
  });

  it("emits no analytics event and no network request when the answers change", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    setBuddyPrefs({ buddy: "cap", glp1: null, glp1Schedule: null });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, createElement(Glp1Settings, { onBack: () => undefined }))))));

    const press = (predicate: (el: HTMLButtonElement) => boolean) => {
      const el = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(predicate);
      if (!el) throw new Error("button not found");
      act(() => el.click());
    };
    const radio = (group: string, text: string) =>
      press((el) => el.getAttribute("role") === "radio" && el.closest(`[aria-label="${group}"]`) !== null && el.textContent!.includes(text));

    radio("GLP-1 medications", "Yes");
    press((el) => el.getAttribute("data-testid") === "lock-screen-details-toggle");
    press((el) => el.getAttribute("data-testid") === "lock-screen-details-toggle");
    radio("How often", "Weekly");
    radio("How often", "Not sure");
    radio("GLP-1 medications", "No");
    radio("GLP-1 medications", "Yes");
    press((el) => el.textContent === "Clear answer");

    expect(getBuddyPrefs()).toMatchObject({ glp1: null, glp1Schedule: null });
    expect(recorded.events).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});

describe("analytics recorder check", () => {
  beforeEach(() => {
    window.localStorage.clear();
    recorded.events.length = 0;
  });
  afterEach(() => window.localStorage.clear());

  it("records a probe event, so the no-events assertion above cannot pass by accident", async () => {
    const { trackEvent } = await import("../src/lib/analytics");
    trackEvent("app_opened" as Parameters<typeof trackEvent>[0], { probe: true });
    expect(recorded.events).toEqual([expect.objectContaining({ event: "app_opened", props: { probe: true } })]);
  });
});
