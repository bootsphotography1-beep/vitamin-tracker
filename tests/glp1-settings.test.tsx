import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The reminder planner's native bridge is replaced with a recorder. The meal-reminder
// gate is switched on for this file only, so the Settings change has something to re-sync.
const nativeCalls = vi.hoisted(() => ({
  sync: vi.fn(async (_options: { items: Array<Record<string, unknown>> }) => ({ scheduled: 0, skipped: false })),
  clear: vi.fn(async () => undefined),
}));

vi.mock("../src/lib/mealCheckInNotifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/mealCheckInNotifications")>()),
  MEAL_REMINDERS_ENABLED: true,
}));

vi.mock("../src/lib/nativeNotifications", () => ({
  isNativeNotificationsAvailable: () => true,
  getNotificationAccessStatus: async () => ({ supported: true, status: "authorized", widgetKitAvailable: false }),
  requestNotificationAccess: async () => ({ supported: true, status: "authorized", widgetKitAvailable: false }),
  syncMealCheckInReminders: (options: { items: Array<Record<string, unknown>> }) => nativeCalls.sync(options),
  clearMealReminders: () => nativeCalls.clear(),
  sendTestMealNotification: async () => true,
  syncWidgetSnapshot: async () => undefined,
}));

const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider } = await import("../src/state/AppStateContext");
const { ReminderProvider } = await import("../src/state/ReminderContext");
const { Glp1Settings } = await import("../src/components/v7/Glp1Settings");
const { getBuddyPrefs, setBuddyPrefs } = await import("../src/state/buddyStore");
const { REMINDERS_STORAGE_KEY, defaultPersistedReminders, defaultSchedule } = await import("../src/lib/reminderSchedule");
const { NOTIFICATION_PRIVACY_KEY } = await import("../src/lib/mealCheckInNotifications");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Thursday 10 Dec 2026, 09:00 UTC. The next Sunday is 13 Dec.
const NOW = new Date("2026-12-10T09:00:00Z");
const SUNDAY_ID = "weekly@2026-12-13";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted = { root, host };
  act(() => root.render(node));
  return host;
}

/** The app's real provider stack around the Settings screen. */
function withProviders(node: ReactNode) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)));
}

async function settle() {
  // Let the access check, the clear and the sync resolve.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function radio(host: HTMLElement, group: string, text: string): HTMLButtonElement {
  const el = Array.from(host.querySelectorAll<HTMLButtonElement>(`[aria-label="${group}"] [role="radio"]`))
    .find((button) => button.textContent?.includes(text));
  if (!el) throw new Error(`no ${text} radio in ${group}`);
  return el;
}

async function press(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await settle();
}

/** The items the latest native sync was given. */
function lastItems(): Array<Record<string, unknown>> {
  const calls = nativeCalls.sync.mock.calls;
  return calls.length ? (calls[calls.length - 1][0].items as Array<Record<string, unknown>>) : [];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  window.localStorage.clear();
  nativeCalls.sync.mockClear();
  nativeCalls.clear.mockClear();
  setBuddyPrefs({ buddy: "cap", glp1: null, glp1Schedule: null, introDone: true });
  // Tailored wording only reaches the lock screen in progress mode. The owner's private default keeps the generic line.
  window.localStorage.setItem(NOTIFICATION_PRIVACY_KEY, "progress");
  window.localStorage.setItem(
    REMINDERS_STORAGE_KEY,
    JSON.stringify({ ...defaultPersistedReminders(), schedule: { ...defaultSchedule("UTC"), revision: 1, savedAt: 1 } }),
  );
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("GLP-1 Settings: changing the answer reschedules reminders", () => {
  it("unanswered schedules today's meal check-ins in Mike's voice", async () => {
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    const items = lastItems();
    expect(items.map((item) => item.id)).toEqual(["lunch@2026-12-10", "dinner@2026-12-10", "breakfast@2026-12-11", "lunch@2026-12-11", "dinner@2026-12-11"]);
    expect(items.every((item) => item.title === "Mike")).toBe(true);
    expect(nativeCalls.clear).toHaveBeenCalled();
  });

  it("walks through Yes, Weekly, Daily, No and clear, and each step re-syncs the right reminders", async () => {
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    const before = nativeCalls.sync.mock.calls.length;

    // Yes: no frequency yet, so the daily meal check-ins are tailored for Cap.
    await press(radio(host, "GLP-1 medications", "Yes"));
    expect(getBuddyPrefs()).toMatchObject({ glp1: "yes", glp1Schedule: null });
    expect(nativeCalls.sync.mock.calls.length).toBeGreaterThan(before);
    expect(lastItems().map((item) => item.id)).toEqual(["lunch@2026-12-10", "dinner@2026-12-10", "breakfast@2026-12-11", "lunch@2026-12-11", "dinner@2026-12-11"]);
    expect(lastItems().every((item) => item.title === "Cap")).toBe(true);

    // Weekly: the meal check-ins are replaced by one weekly check-in.
    await press(radio(host, "How often", "Weekly"));
    expect(getBuddyPrefs()).toMatchObject({ glp1: "yes", glp1Schedule: "weekly" });
    expect(lastItems()).toEqual([
      expect.objectContaining({ id: SUNDAY_ID, kind: "weekly", title: "Cap", fireAt: "2026-12-13T18:00:00.000Z" }),
    ]);
    expect(lastItems().some((item) => item.mealSlot !== undefined)).toBe(false);

    // Daily: back to meal check-ins.
    await press(radio(host, "How often", "Daily"));
    expect(getBuddyPrefs()).toMatchObject({ glp1Schedule: "daily" });
    expect(lastItems().map((item) => item.id)).toEqual(["lunch@2026-12-10", "dinner@2026-12-10", "breakfast@2026-12-11", "lunch@2026-12-11", "dinner@2026-12-11"]);

    // No: the frequency is dropped and today's copy and timing return.
    await press(radio(host, "GLP-1 medications", "No"));
    expect(getBuddyPrefs()).toMatchObject({ glp1: "no", glp1Schedule: null });
    expect(lastItems().every((item) => item.title === "Mike")).toBe(true);
    expect(lastItems().find((item) => item.id === "lunch@2026-12-10")?.subtitle).toBe("Lunch window is passing");
    expect(host.querySelector('[aria-label="How often"]')).toBeNull();

    // Clear: unanswered again, and the frequency group is hidden.
    await press(Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "Clear answer")!);
    expect(getBuddyPrefs()).toMatchObject({ glp1: null, glp1Schedule: null });
    expect(lastItems().every((item) => item.title === "Mike")).toBe(true);
  });

  it("Clear answer is disabled while unanswered", async () => {
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    const clear = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "Clear answer")!;
    expect(clear.disabled).toBe(true);
  });

  it("in the default private lock-screen mode, Yes keeps the generic copy and the weekly timing", async () => {
    window.localStorage.removeItem(NOTIFICATION_PRIVACY_KEY);
    setBuddyPrefs({ glp1: "yes", glp1Schedule: "daily" });
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(lastItems().length).toBeGreaterThan(0);
    expect(lastItems().every((item) => item.title === "Mike" && item.privacyMode === "private")).toBe(true);
  });

  it("a stored Yes and Weekly, set outside Settings, is what the planner sees on mount", async () => {
    setBuddyPrefs({ glp1: "yes", glp1Schedule: "weekly" });
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(lastItems().map((item) => item.id)).toEqual([SUNDAY_ID]);
  });
});
