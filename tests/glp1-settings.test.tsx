import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The native bridge is replaced with a recorder. `queue` mirrors what the native side would
// hold: each sync replaces it, and a clear empties it.
const native = vi.hoisted(() => ({
  queue: [] as Array<Record<string, unknown>>,
  syncs: 0,
  clears: 0,
  permissionRequests: 0,
}));

vi.mock("../src/lib/nativeNotifications", () => ({
  isNativeNotificationsAvailable: () => true,
  getNotificationAccessStatus: async () => ({ supported: true, status: "authorized", widgetKitAvailable: false }),
  requestNotificationAccess: async () => {
    native.permissionRequests++;
    return { supported: true, status: "authorized", widgetKitAvailable: false };
  },
  syncMealCheckInReminders: async (options: { items: Array<Record<string, unknown>> }) => {
    native.syncs++;
    native.queue = options.items;
    return { scheduled: options.items.length, skipped: false };
  },
  clearMealReminders: async () => {
    native.clears++;
    native.queue = [];
  },
  sendTestMealNotification: async () => true,
  syncWidgetSnapshot: async () => undefined,
  syncTodayWidgetSnapshot: async () => undefined,
}));

const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider } = await import("../src/state/AppStateContext");
const { ReminderProvider } = await import("../src/state/ReminderContext");
const { Glp1Settings } = await import("../src/components/v7/Glp1Settings");
const { getDevicePrefs, setDevicePrefs } = await import("../src/state/devicePrefs");
const { REMINDERS_STORAGE_KEY, defaultPersistedReminders, defaultSchedule } = await import("../src/lib/reminderSchedule");
const { NOTIFICATION_PRIVACY_KEY } = await import("../src/lib/mealCheckInNotifications");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Thursday 10 Dec 2026, 09:00 UTC. The next Sunday is 13 Dec.
const NOW = new Date("2026-12-10T09:00:00Z");
const MEAL_IDS = ["lunch@2026-12-10", "dinner@2026-12-10", "breakfast@2026-12-11", "lunch@2026-12-11", "dinner@2026-12-11"];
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

function buttonWith(host: HTMLElement, text: string): HTMLButtonElement {
  const el = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.includes(text));
  if (!el) throw new Error(`no button with ${text}`);
  return el;
}

async function press(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await settle();
}

const ids = () => native.queue.map((item) => item.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  window.localStorage.clear();
  native.queue = [];
  native.syncs = 0;
  native.clears = 0;
  native.permissionRequests = 0;
  setDevicePrefs({ glp1: null, glp1Schedule: null });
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

describe("GLP-1 Settings: only Yes gets meal reminders, and changes reschedule them", () => {
  it("unanswered schedules nothing and clears the native queue, as today", async () => {
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(native.queue).toEqual([]);
    expect(native.syncs).toBe(0);
    expect(native.clears).toBeGreaterThan(0);
  });

  it("No schedules nothing", async () => {
    setDevicePrefs({ glp1: "no", glp1Schedule: null });
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(native.queue).toEqual([]);
    expect(native.syncs).toBe(0);
  });

  it("walks through Yes, Weekly, Daily, No and clear, and each step re-syncs the right reminders", async () => {
    // Tailored wording shows in progress mode, so this walk opts in.
    window.localStorage.setItem(NOTIFICATION_PRIVACY_KEY, "progress");
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();

    // Yes: no frequency yet, so the daily meal check-ins are tailored. Permission is requested.
    await press(radio(host, "GLP-1 medications", "Yes"));
    expect(getDevicePrefs()).toMatchObject({ glp1: "yes", glp1Schedule: null });
    expect(native.permissionRequests).toBe(1);
    expect(ids()).toEqual(MEAL_IDS);
    expect(native.queue.every((item) => item.title === "Mike")).toBe(true);

    // Weekly: the meal check-ins are replaced by one weekly check-in.
    await press(radio(host, "How often", "Weekly"));
    expect(getDevicePrefs()).toMatchObject({ glp1: "yes", glp1Schedule: "weekly" });
    expect(native.queue).toEqual([
      expect.objectContaining({ id: SUNDAY_ID, kind: "weekly", title: "Mike", fireAt: "2026-12-13T18:00:00.000Z" }),
    ]);
    expect(native.queue.some((item) => item.mealSlot !== undefined)).toBe(false);

    // Daily: back to meal check-ins.
    await press(radio(host, "How often", "Daily"));
    expect(getDevicePrefs()).toMatchObject({ glp1Schedule: "daily" });
    expect(ids()).toEqual(MEAL_IDS);

    // No: the frequency is dropped and the native queue is cleared.
    await press(radio(host, "GLP-1 medications", "No"));
    expect(getDevicePrefs()).toMatchObject({ glp1: "no", glp1Schedule: null });
    expect(native.queue).toEqual([]);
    expect(host.querySelector('[aria-label="How often"]')).toBeNull();
    expect(host.querySelector('[data-testid="lock-screen-details-toggle"]')).toBeNull();

    // Yes again, then clear: unanswered, nothing scheduled.
    await press(radio(host, "GLP-1 medications", "Yes"));
    expect(ids()).toEqual(MEAL_IDS);
    await press(buttonWith(host, "Clear answer"));
    expect(getDevicePrefs()).toMatchObject({ glp1: null, glp1Schedule: null });
    expect(native.queue).toEqual([]);
  });

  it("Clear answer is disabled while unanswered", async () => {
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(buttonWith(host, "Clear answer").disabled).toBe(true);
  });

  it("a stored Yes and Weekly, set outside Settings, is what the planner sees on mount", async () => {
    setDevicePrefs({ glp1: "yes", glp1Schedule: "weekly" });
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(ids()).toEqual([SUNDAY_ID]);
  });
});

describe("GLP-1 Settings: Show details on lock screen", () => {
  it("is shown only for Yes, and is off by default", async () => {
    window.localStorage.removeItem(NOTIFICATION_PRIVACY_KEY);
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(host.querySelector('[data-testid="lock-screen-details-toggle"]')).toBeNull();

    await press(radio(host, "GLP-1 medications", "Yes"));
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="lock-screen-details-toggle"]')!;
    expect(toggle.getAttribute("role")).toBe("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    // Off: the private copy.
    expect(native.queue.every((item) => item.title === "Mike" && item.privacyMode === "private")).toBe(true);
  });

  it("on: uses progress mode, so the tailored copy shows; off again: the private copy returns", async () => {
    window.localStorage.removeItem(NOTIFICATION_PRIVACY_KEY);
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    await press(radio(host, "GLP-1 medications", "Yes"));

    await press(host.querySelector<HTMLButtonElement>('[data-testid="lock-screen-details-toggle"]')!);
    expect(window.localStorage.getItem(NOTIFICATION_PRIVACY_KEY)).toBe("progress");
    expect(host.querySelector('[data-testid="lock-screen-details-toggle"]')!.getAttribute("aria-checked")).toBe("true");
    expect(native.queue.every((item) => item.title === "Mike" && item.privacyMode === "progress")).toBe(true);
    expect(native.queue.find((item) => item.id === "lunch@2026-12-10")?.subtitle).toBe("Sip some water with lunch, whenever it feels right.");

    await press(host.querySelector<HTMLButtonElement>('[data-testid="lock-screen-details-toggle"]')!);
    expect(window.localStorage.getItem(NOTIFICATION_PRIVACY_KEY)).toBe("private");
    expect(native.queue.every((item) => item.title === "Mike" && item.privacyMode === "private")).toBe(true);
  });

  it("previews the next reminder on a Lock Screen only while details are on", async () => {
    window.localStorage.removeItem(NOTIFICATION_PRIVACY_KEY);
    const host = mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    const preview = () => host.querySelector('[data-testid="glp1-lock-preview"]');
    const toggle = () => host.querySelector<HTMLButtonElement>('[data-testid="lock-screen-details-toggle"]')!;
    expect(preview()).toBeNull();

    // Details are off by default, so Yes alone shows no preview.
    await press(radio(host, "GLP-1 medications", "Yes"));
    expect(preview()).toBeNull();

    // On: the very item the phone will deliver next.
    await press(toggle());
    expect(preview()!.textContent).toContain(String(native.queue[0].subtitle));
    expect(preview()!.textContent).toContain(String(native.queue[0].body));

    // It follows the choice.
    await press(radio(host, "How often", "Weekly"));
    expect(preview()!.textContent).toContain("A gentle weekly check-in.");
    // The date and time as this device's own Lock Screen would show them.
    const at = new Date("2026-12-13T18:00:00.000Z");
    expect(preview()!.textContent).toContain(at.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }));
    expect(preview()!.textContent).toContain(`${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, "0")}`);

    // Off again: gone.
    await press(toggle());
    expect(preview()).toBeNull();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("in private mode, a Weekly user gets the weekly private line, not the meal line", async () => {
    window.localStorage.removeItem(NOTIFICATION_PRIVACY_KEY);
    setDevicePrefs({ glp1: "yes", glp1Schedule: "weekly" });
    mount(withProviders(createElement(Glp1Settings, { onBack: () => undefined })));
    await settle();
    expect(native.queue).toEqual([
      expect.objectContaining({
        id: SUNDAY_ID,
        title: "Mike",
        subtitle: "Your weekly check-in is ready.",
        body: "Open Mike when you're ready.",
        privacyMode: "private",
      }),
    ]);
  });
});
