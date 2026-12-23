import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { AppStateProvider } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { SyncProvider } from "../src/state/SyncContext";
import { ReminderProvider, useReminders } from "../src/state/ReminderContext";
import { NutrientNudgeProvider } from "../src/state/NutrientNudgeContext";
import { WaterReminderProvider } from "../src/state/WaterReminderContext";
import { addWater, removeWater, setWaterGoal } from "../src/lib/hydration";
import type { NativeWaterReminder } from "../src/lib/nativeNotifications";
import { NotificationSettings } from "../src/components/nudges/NotificationSettings";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { setGlp1Profile } from "../src/state/devicePrefs";
import { clearMealReminders } from "../src/lib/nativeNotifications";

/* From the switch in the app to the call iOS receives, through the real providers and a fake plugin.
 * What iOS then does with the request can only be checked on an iPhone. */

type Status = "not_determined" | "authorized" | "denied" | "provisional";
interface Item { id: string; kind: string; fireAt: string; title: string; subtitle: string; body: string; privacyMode: string }

describe("notifications, from the app to the iOS queue", () => {
  let host: HTMLDivElement;
  let root: Root;
  let status: Status;
  let reminders: ReturnType<typeof useReminders>;
  const sync = vi.fn(async ({ items }: { items: Item[] }) =>
    status === "authorized" || status === "provisional" ? { scheduled: items.length, skipped: false } : { scheduled: 0, skipped: true });
  const clear = vi.fn(async () => undefined);
  const syncWater = vi.fn(async ({ items }: { items: NativeWaterReminder[] }) => ({ scheduled: items.length, skipped: false }));
  const clearWater = vi.fn(async () => undefined);
  const test = vi.fn(async (_options: Record<string, unknown>) => ({ success: true }));
  const access = () => ({ supported: true, status, widgetKitAvailable: true });

  function Probe() {
    reminders = useReminders();
    return null;
  }
  const mount = async (node: React.ReactNode = null) => {
    await act(async () => {
      root.render(
        <AuthProvider><AppStateProvider><SyncProvider><ReminderProvider><WaterReminderProvider><NutrientNudgeProvider>
          <Probe />{node}
        </NutrientNudgeProvider></WaterReminderProvider></ReminderProvider></SyncProvider></AppStateProvider></AuthProvider>,
      );
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  };
  const queued = () => sync.mock.calls.at(-1)?.[0].items ?? [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 7, 0, 0)); // a Thursday
    localStorage.clear();
    setGlp1Profile({ onGlp1: null, frequency: null });
    status = "authorized";
    for (const spy of [sync, clear, test, syncWater, clearWater]) spy.mockClear();
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        MikeNotifications: {
          getNotificationAccessStatus: async () => access(),
          requestNotificationAccess: async () => access(),
          syncMealCheckInReminders: sync,
          clearMealReminders: clear,
          syncWaterReminders: syncWater,
          clearWaterReminders: clearWater,
          sendTestMealNotification: test,
          syncWidgetSnapshot: async () => undefined,
          syncNutrientNudges: async () => ({ scheduled: 1, skipped: false }),
          clearNutrientNudges: async () => undefined,
        },
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    setGlp1Profile({ onGlp1: null, frequency: null });
    vi.useRealTimers();
  });

  it("a Yes to GLP-1 schedules meal check-ins with no saved meal schedule", async () => {
    await mount();
    expect(sync).not.toHaveBeenCalled();
    await act(async () => { setGlp1Profile({ onGlp1: true, frequency: "daily" }); });
    expect(queued().map((item) => item.id)).toEqual([
      "breakfast@2026-12-10", "lunch@2026-12-10", "dinner@2026-12-10",
      "breakfast@2026-12-11", "lunch@2026-12-11", "dinner@2026-12-11",
    ]);
    expect(queued().every((item) => Date.parse(item.fireAt) > Date.now())).toBe(true);
  });

  it("weekly gets one Sunday check-in, and No clears the queue", async () => {
    await mount();
    await act(async () => { setGlp1Profile({ onGlp1: true, frequency: "weekly" }); });
    expect(queued().map((item) => item.id)).toEqual(["weekly@2026-12-13"]);
    sync.mockClear();
    clear.mockClear();
    await act(async () => { setGlp1Profile({ onGlp1: false, frequency: null }); });
    expect(clear).toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it("quiet hours set in Settings apply to the check-ins", async () => {
    await mount();
    await act(async () => { setGlp1Profile({ onGlp1: true, frequency: "daily" }); });
    expect(queued().some((item) => item.id.startsWith("dinner@"))).toBe(true);
    await act(async () => { reminders.setQuietHours({ quietFrom: "18:00", quietUntil: "07:00" }); });
    expect(queued().some((item) => item.id.startsWith("dinner@"))).toBe(false);
  });

  it("Show details on lock screen rewrites what is already queued, both ways", async () => {
    await mount();
    await act(async () => { setGlp1Profile({ onGlp1: true, frequency: "daily" }); });
    expect(queued().every((item) => item.privacyMode === "private" && item.title === "Mike" && item.subtitle === "Time to log a meal.")).toBe(true);
    await act(async () => { reminders.setPrivacyMode("progress"); });
    expect(queued().every((item) => item.privacyMode === "progress")).toBe(true);
    expect(queued()[0].body).not.toBe("Open Mike when you're ready.");
    await act(async () => { reminders.setPrivacyMode("private"); });
    expect(queued().every((item) => item.body === "Open Mike when you're ready.")).toBe(true);
  });

  it("a refused queue is not retried on every tick, and syncs once access is given", async () => {
    status = "denied";
    await mount();
    await act(async () => { setGlp1Profile({ onGlp1: true, frequency: "daily" }); });
    const tries = sync.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(sync.mock.calls.length).toBe(tries);
    status = "authorized";
    await act(async () => { await reminders.refreshNativeNotificationAccess(); });
    expect(sync.mock.calls.length).toBe(tries + 1);
    expect(queued()).toHaveLength(6);
  });

  it("the streak reminder reads as off while iOS blocks it, and tapping it asks again", async () => {
    await mount(<PreferencesScreen />);
    const toggle = () => host.querySelector('[data-testid="daily-reminder-toggle"]') as HTMLButtonElement;
    await act(async () => { toggle().click(); });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    status = "denied";
    await act(async () => { await reminders.refreshNativeNotificationAccess(); });
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle().click(); });
    // Still wanted: turning notifications back on in iOS Settings brings it back.
    expect(reminders.dailyReminder.enabled).toBe(true);
    status = "authorized";
    await act(async () => { await reminders.refreshNativeNotificationAccess(); });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("the test notification follows the lock-screen choice and says when it is sent", async () => {
    await mount(<NotificationSettings onBack={() => undefined} />);
    const row = host.querySelector('[data-testid="notification-test"]') as HTMLButtonElement;
    await act(async () => { row.click(); });
    expect(test).toHaveBeenCalledWith(expect.objectContaining({ title: "Mike", privacyMode: "private" }));
    expect(row.textContent).toContain("On its way");
    status = "denied";
    await act(async () => { await reminders.refreshNativeNotificationAccess(); });
    expect(host.querySelector('[data-testid="notification-test"]')).toBeNull();
  });

  it("asks for water access, pauses at the goal, and restores today's reminders on Undo", async () => {
    status = "not_determined";
    setWaterGoal(1000);
    await mount(<NotificationSettings onBack={() => undefined} />);
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="water-reminder-master"]')!;
    const items = () => syncWater.mock.calls.at(-1)?.[0].items ?? [];
    expect(syncWater).not.toHaveBeenCalled();
    status = "authorized"; // The request triggered by the switch will grant permission.
    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    const original = items();
    expect(original.length).toBeGreaterThan(0);
    expect(Object.keys(original[0]).sort()).toEqual(["body", "fireAt", "id", "title"]);
    await act(async () => { addWater(1000, undefined, { id: "glass" }); });
    const tomorrow = original.filter(item => new Date(item.fireAt).getDate() !== new Date().getDate());
    expect(tomorrow.length).toBeGreaterThan(0);
    expect(tomorrow.length).toBeLessThan(original.length);
    expect(items().map(item => item.fireAt)).toEqual(tomorrow.map(item => item.fireAt));
    await act(async () => { removeWater("glass"); });
    expect(items()).toEqual(original);
    clearWater.mockClear();
    await act(async () => { toggle.click(); });
    expect(clearWater).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();
  });

  it("clearing reminders reaches the plugin", async () => {
    await clearMealReminders();
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe("MikeNotificationsPlugin.swift", () => {
  const swift = readFileSync("native/ios/App/App/MikeNotificationsPlugin.swift", "utf8").replace(/\r\n/g, "\n");
  const method = (name: string) => swift.slice(swift.indexOf(`func ${name}(`)).split("\n    }\n")[0];

  it("registers Log meal wherever a notification that carries it is queued, not only with the permission sheet", () => {
    for (const name of ["requestNotificationAccess", "syncMealCheckInReminders", "sendTestMealNotification", "syncNutrientNudges", "syncWaterReminders"]) {
      expect(method(name), name).toContain("Self.registerCategories(center)");
    }
  });

  it("a re-sync never cancels a test that is on its way, and the test leaves time to lock the iPhone", () => {
    expect(method("clearMealReminders")).toContain("!$0.hasPrefix(Self.testPrefix)");
    expect(swift).toMatch(/testDelay: TimeInterval = 5\b/);
  });

  it("every method the app calls is exported to JavaScript", () => {
    const bridge = readFileSync("src/lib/nativeNotifications.ts", "utf8");
    const called = new Set([...bridge.matchAll(/(?:plugin|nativePlugin\(\))\??\.(\w+)\??\.?\(/g)].map((m) => m[1]));
    expect(called.size).toBeGreaterThan(8);
    for (const name of called) expect(swift, name).toContain(`CAPPluginMethod(name: "${name}"`);
  });
});
