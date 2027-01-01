import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { SyncProvider } from "../src/state/SyncContext";
import { ReminderProvider, useReminders } from "../src/state/ReminderContext";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { loadDailyReminder } from "../src/lib/dailyReminder";

function Providers({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <AppStateProvider>
        <SyncProvider>
          <ReminderProvider>{children}</ReminderProvider>
        </SyncProvider>
      </AppStateProvider>
    </AuthProvider>
  );
}

describe("Daily reminder UI & ReminderContext", () => {
  let host: HTMLDivElement;
  let root: Root;
  const syncSpy = vi.fn(async ({ items }: { items: unknown[] }) => ({ scheduled: items.length, skipped: false }));
  const clearSpy = vi.fn(async () => undefined);
  const requestAccessSpy = vi.fn(async () => ({
    supported: true,
    status: "authorized" as const,
    widgetKitAvailable: false,
  }));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 8, 7, 0, 0));
    localStorage.clear();
    syncSpy.mockClear();
    clearSpy.mockClear();
    requestAccessSpy.mockClear();
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        MikeNotifications: {
          getNotificationAccessStatus: async () => ({
            supported: true,
            status: "not_determined",
            widgetKitAvailable: false,
          }),
          requestNotificationAccess: requestAccessSpy,
          syncMealCheckInReminders: syncSpy,
          clearMealReminders: clearSpy,
          sendTestMealNotification: async () => ({ success: true }),
          syncWidgetSnapshot: async () => undefined,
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
    vi.useRealTimers();
  });

  it("only asks on opt-in, cancels today's meal immediately and keeps tomorrow's and the other meals", async () => {
    let dispatch!: ReturnType<typeof useAppState>["dispatch"];
    function Probe() {
      dispatch = useAppState().dispatch;
      return <PreferencesScreen />;
    }
    await act(async () => { root.render(<Providers><Probe /></Providers>); });
    const click = async (id: string) => {
      const row = host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
      expect(row, id).not.toBeNull();
      await act(async () => { row!.click(); });
    };
    const ids = () => (syncSpy.mock.calls.at(-1)![0].items as { id: string }[]).map(x => x.id);
    await click("open-meal-reminders");
    expect(requestAccessSpy).not.toHaveBeenCalled();
    await click("meal-reminders-toggle");
    expect(requestAccessSpy).toHaveBeenCalledOnce();
    expect(ids()).toContain("lunch@2026-12-08");
    await act(async () => {
      dispatch({ type: "saveEntry", entry: { id: "synthetic", date: "2026-12-08", meal: "lunch",
        name: "Example", foodId: "example", grams: 1, addedAt: Date.now() } });
    });
    expect(ids()).not.toContain("lunch@2026-12-08");
    expect(ids()).toContain("lunch@2026-12-09");
    expect(ids()).toContain("breakfast@2026-12-08");
    await click("meal-time-dinner");
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="mo-choice-19:30"]')!.click(); });
    const dinner = () => (syncSpy.mock.calls.at(-1)![0].items as { id: string; fireAt: string }[])
      .find(x => x.id === "dinner@2026-12-08")!;
    expect(new Date(dinner().fireAt).getMinutes()).toBe(30);
    await click("meal-time-dinner");
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="mo-choice-auto"]')!.click(); });
    expect(new Date(dinner().fireAt).getMinutes()).toBe(5);
    await click("meal-reminders-breakfast");
    expect(ids().some(id => id.startsWith("breakfast@"))).toBe(false);
    clearSpy.mockClear();
    await click("meal-reminders-toggle");
    expect(clearSpy).toHaveBeenCalledOnce();
  });

  it("keeps meal reminders off if iOS declines access", async () => {
    requestAccessSpy.mockResolvedValueOnce({ supported: true, status: "denied", widgetKitAvailable: false });
    await act(async () => { root.render(<Providers><PreferencesScreen /></Providers>); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="open-meal-reminders"]')!.click(); });
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="meal-reminders-toggle"]')!;
    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("Allow notifications in iOS Settings");
    expect(syncSpy).not.toHaveBeenCalled();
  });

  it("toggles daily reminder in PreferencesScreen, sets manual time, and syncs native items", async () => {
    await act(async () => {
      root.render(
        <Providers>
          <PreferencesScreen />
        </Providers>,
      );
    });

    const toggle = host.querySelector('[data-testid="daily-reminder-toggle"]') as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector('[data-testid="daily-reminder-time-row"]')).toBeNull();

    await act(async () => {
      toggle.click();
    });

    expect(requestAccessSpy).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(loadDailyReminder().enabled).toBe(true);
    expect(syncSpy).toHaveBeenCalled();
    const lastCall = syncSpy.mock.calls.at(-1)?.[0] as { items: Array<{ id: string }> };
    expect(lastCall.items[0]?.id).toBe("daily@2026-12-08");
    expect(lastCall.items.every((item) => item.id.startsWith("daily@"))).toBe(true);

    // Time selector appears when enabled
    const timeTrigger = host.querySelector('[data-testid="daily-reminder-time-row"]') as HTMLButtonElement;
    expect(timeTrigger).not.toBeNull();

    // A manual time is chosen in a sheet: one tap picks and closes it.
    await act(async () => {
      timeTrigger.click();
    });
    const nine = document.querySelector('[data-testid="mo-choice-9:0"]') as HTMLButtonElement;
    expect(nine).not.toBeNull();
    await act(async () => {
      nine.click();
    });
    expect(document.querySelector('[data-testid="daily-reminder-time-sheet"]')).toBeNull();
    expect(loadDailyReminder()).toMatchObject({ hour: 9, minute: 0 });
    expect(host.querySelector('[data-testid="daily-reminder-time-row"]')?.textContent).toContain("9:00 AM");

    // Toggle off
    await act(async () => {
      toggle.click();
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(loadDailyReminder().enabled).toBe(false);
    expect(clearSpy).toHaveBeenCalled();
  });

  it("never turns the reminder on when it can't be delivered: refused, undecided, or the web", async () => {
    let api: ReturnType<typeof useReminders> | null = null;
    function Grab() { api = useReminders(); return null; }
    await act(async () => {
      root.render(<Providers><Grab /></Providers>);
    });
    for (const status of ["denied", "not_determined"] as const) {
      requestAccessSpy.mockResolvedValueOnce({ supported: true, status, widgetKitAvailable: false } as never);
      let outcome: { ok: boolean } | undefined;
      await act(async () => { outcome = await api!.enableDailyReminder({ hour: 8, minute: 0, source: "first-log" }); });
      expect(outcome?.ok, status).toBe(false);
      expect(loadDailyReminder().enabled, status).toBe(false);
    }

    act(() => root.unmount());
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    root = createRoot(host);
    await act(async () => {
      root.render(<Providers><Grab /></Providers>);
    });
    expect(api!.dailyReminderAvailable).toBe(false);
    let web: { ok: boolean } | undefined;
    await act(async () => { web = await api!.enableDailyReminder({ hour: 8, minute: 0, source: "first-log" }); });
    expect(web?.ok).toBe(false);
    expect(loadDailyReminder().enabled).toBe(false);
  });

  it("rebuilds daily reminder items when diary changes and supports setDailyReminderTime", async () => {
    let api: ReturnType<typeof useReminders> | null = null;
    let appDispatch: ReturnType<typeof useAppState>["dispatch"] | null = null;

    function Probe() {
      api = useReminders();
      appDispatch = useAppState().dispatch;
      return null;
    }

    await act(async () => {
      root.render(
        <Providers>
          <Probe />
        </Providers>,
      );
    });

    await act(async () => {
      const res = await api!.enableDailyReminder({ hour: 8, minute: 0, source: "first-log" });
      expect(res).toEqual({ ok: true, permission: "authorized" });
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(syncSpy).toHaveBeenCalled();
    const initialItems = (syncSpy.mock.calls.at(-1)?.[0] as { items: Array<{ id: string }> }).items;
    expect(initialItems).toHaveLength(7);

    // Log a food today -> rebuilds and skips today
    await act(async () => {
      appDispatch!({
        type: "saveEntry",
        entry: {
          id: "real-log-1",
          date: "2026-12-08",
          meal: "breakfast",
          foodId: "oats",
          grams: 50,
          createdAt: Date.now(),
        },
      });
    });
    await act(async () => {
      await Promise.resolve();
    });

    const afterLogItems = (syncSpy.mock.calls.at(-1)?.[0] as { items: Array<{ id: string }> }).items;
    expect(afterLogItems).toHaveLength(6);
    expect(afterLogItems[0]?.id).toBe("daily@2026-12-09");

    // Manual time override
    await act(async () => {
      api!.setDailyReminderTime({ hour: 19, minute: 30 });
    });
    expect(api!.dailyReminder.source).toBe("manual");
    expect(api!.dailyReminder.hour).toBe(19);
    expect(api!.dailyReminder.minute).toBe(30);
  });
});
