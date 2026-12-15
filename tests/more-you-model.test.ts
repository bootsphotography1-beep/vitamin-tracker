/**
 * More/You pass (Figma 297:5706): the pure rules behind More, You, Account, Apple Health and Export's dock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appleHealthDetail,
  clockLabel,
  dayCutoffLabel,
  exclusionsLabel,
  firstLoggedDay,
  formatPreciseWeight,
  formatShortWeight,
  formatYouHeight,
  goalLabel,
  identityStats,
  memberSinceLabel,
  parseTypedNumber,
  planLabel,
  reminderDetail,
  shortPlanLabel,
  targetsLine,
  weightSourceDetail,
} from "../src/components/more/moreModel";
import { accountEmailLabel, moreAccountDetail, signInTitle, syncRowValue } from "../src/components/more/accountModel";
import {
  APPLE_HEALTH_READS_KEY,
  appleHealthReadsSummary,
  isAppleHealthReadOn,
  loadAppleHealthReadPrefs,
  setAppleHealthReadOn,
} from "../src/lib/appleHealthReads";
import {
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_PLUGIN_NAME,
  readAppleHealthActiveEnergy,
  readAppleHealthHeight,
  readAppleHealthSleep,
  readAppleHealthWeightHistory,
} from "../src/lib/appleHealth";
import {
  ACCOUNT_DELETE_UNDO_MS,
  APPLE_CANCELED_MESSAGE,
  DELETE_FAILED_FALLBACK,
  runAccountDeletion,
  startAccountDeletionWindow,
  type AccountDeletionDeps,
} from "../src/lib/accountDeletion";
import { hideDock, isDockHidden, resetDockVisibilityForTests } from "../src/lib/dockVisibility";
import { formatHeight, loadHeightUnitSystem, saveHeightUnitSystem, saveUnitSystem } from "../src/components/nutrition-setup/units";
import { UndoToastController } from "../src/components/motion/undoToastController";
import { appVersionLabel } from "../src/components/PreferencesScreen";
import type { SyncViewState } from "../src/lib/sync";

beforeEach(() => {
  localStorage.clear();
});

describe("More identity card", () => {
  it("names the plan, founding status after a dot", () => {
    expect(planLabel({ premium: true, founding: true })).toBe("Mike Premium · founding member");
    expect(planLabel({ premium: true, founding: false })).toBe("Mike Premium");
    expect(planLabel({ premium: false, founding: false })).toBe("Free plan");
    expect(shortPlanLabel({ premium: false, founding: true })).toBe("Mike Premium");
    expect(shortPlanLabel({ premium: false, founding: false })).toBe("Free plan");
  });

  it("shows streak, calorie goal and weight; missing values are a dash, track-only has no goal", () => {
    expect(identityStats({ streakDays: 12, kcalGoal: 2000, weightKg: 78.02, units: "imperial" })).toEqual([
      { id: "streak", value: "12 days", label: "Streak" },
      { id: "kcal", value: "2,000", label: "kcal goal" },
      { id: "weight", value: "172 lb", label: "Weight" },
    ]);
    const empty = identityStats({ streakDays: 1, kcalGoal: 1800, weightKg: null, units: "metric", trackOnly: true });
    expect(empty.map((s) => s.value)).toEqual(["1 day", "—", "—"]);
  });

  it("member since comes from the first real food logged, not the sample diary", () => {
    expect(firstLoggedDay([
      { id: "demo-1", date: "2026-01-01" },
      { id: "a", date: "2026-11-14" },
      { id: "b", date: "2026-12-01" },
    ])).toBe("2026-11-14");
    expect(firstLoggedDay([{ id: "demo-1", date: "2026-01-01" }])).toBeNull();
    expect(memberSinceLabel("2026-11-14")).toBe("Member since Nov 2026");
    expect(memberSinceLabel("nope")).toBeNull();
    expect(memberSinceLabel(null)).toBeNull();
  });
});

describe("More rows", () => {
  it("Daily targets line rounds the macros and drops kcal when tracking only", () => {
    const targets = { energy: 2000.4, protein: 99.6, carbohydrates: 250.2, totalFat: 66.7 };
    expect(targetsLine(targets, false)).toEqual({ protein: 100, carbs: 250, fat: 67, kcal: 2000 });
    expect(targetsLine(targets, true).kcal).toBeNull();
  });

  it("Apple Health row says what is true", () => {
    expect(appleHealthDetail({ available: false, connected: true, readsSummary: "weight", writesMeals: true })).toBe("Available in the iPhone app");
    expect(appleHealthDetail({ available: true, connected: true, readsSummary: "weight and sleep", writesMeals: false })).toBe("Connected · weight and sleep");
    expect(appleHealthDetail({ available: true, connected: true, readsSummary: null, writesMeals: true })).toBe("Connected · saving meals");
    expect(appleHealthDetail({ available: true, connected: false, readsSummary: "sleep", writesMeals: false })).toBe("Not connected");
    expect(appleHealthDetail({ available: true, connected: false, readsSummary: null, writesMeals: true })).toBe("Saving meals · not reading");
  });

  it("clock, day reset and reminder copy", () => {
    expect(dayCutoffLabel(0)).toBe("Midnight");
    expect(dayCutoffLabel(3)).toBe("3 AM");
    expect(clockLabel(20, 0)).toBe("8:00 PM");
    expect(clockLabel(0, 5)).toBe("12:05 AM");
    expect(reminderDetail(true, 20, 0)).toBe("Every day at 8:00 PM");
    expect(reminderDetail(false, 20, 0)).toBe("One gentle nudge a day");
  });

  it("the footer version comes from the Xcode project", () => {
    expect(appVersionLabel("1.0", "153")).toBe("Mike 1.0 (153)");
    expect(appVersionLabel("1.0", "")).toBe("Mike 1.0");
    expect(appVersionLabel("", "")).toBe("Mike");
  });
});

describe("You values", () => {
  it("weight and height in the chosen units", () => {
    expect(formatShortWeight(78.02, "imperial")).toBe("172 lb");
    expect(formatShortWeight(78.4, "metric")).toBe("78 kg");
    expect(formatPreciseWeight(78.2, "imperial")).toBe("172.4 lb");
    expect(formatPreciseWeight(78.24, "metric")).toBe("78.2 kg");
    expect(formatYouHeight(177.8, "imperial")).toBe("5 ft 10 in");
    expect(formatYouHeight(177.8, "metric")).toBe("178 cm");
    // 5 ft 11.7 in rounds up to the next foot rather than "5 ft 12 in".
    expect(formatYouHeight(182.6, "imperial")).toBe("6 ft 0 in");
  });

  it("goal names, food exclusions and the Apple Health source line", () => {
    expect(goalLabel("maintain")).toBe("Maintain weight");
    expect(goalLabel("cut")).toBe("Lose weight");
    expect(goalLabel("track-only")).toBe("Track only");
    expect(exclusionsLabel([])).toBe("None");
    expect(exclusionsLabel(["peanuts", "gluten"])).toBe("Peanuts, gluten");
    expect(weightSourceDetail({ date: "2026-12-12" })).toBe("From Apple Health · Dec 12");
    expect(weightSourceDetail(null)).toBeNull();
  });

  it("typed numbers accept a comma decimal and refuse anything else", () => {
    expect(parseTypedNumber("172.4")).toBe(172.4);
    expect(parseTypedNumber("78,5")).toBe(78.5);
    expect(parseTypedNumber("")).toBeNull();
    expect(parseTypedNumber("abc")).toBeNull();
    expect(parseTypedNumber("-3")).toBeNull();
  });

  it("height has its own unit, which follows the weight unit until it is chosen", () => {
    saveUnitSystem("imperial");
    expect(loadHeightUnitSystem()).toBe("imperial");
    expect(formatHeight(177.8)).toBe("5 ft 10 in");
    saveHeightUnitSystem("metric");
    expect(loadHeightUnitSystem()).toBe("metric");
    expect(formatHeight(177.8)).toBe("177.8 cm");
  });
});

describe("Account copy", () => {
  const view = (phase: SyncViewState["phase"]) => ({
    phase,
    lastSyncedAt: null,
    moreToPull: false,
    pendingCount: 0,
    blockedCount: 0,
    error: null,
    roundTripConfirmed: false,
    migration: "none",
  }) as unknown as SyncViewState;

  it("masks the email like the Figma (x7k2••••@…)", () => {
    expect(accountEmailLabel("x7k2abcd@privaterelay.appleid.com")).toBe("x7k2••••@privaterelay.appleid.com");
    expect(accountEmailLabel("fin@example.com")).toBe("f••••@example.com");
  });

  it("how you signed in, and quiet about routine sync", () => {
    expect(signInTitle(true, true)).toBe("Signed in with Apple");
    expect(signInTitle(false, true)).toBe("Signed in with email");
    expect(signInTitle(true, false)).toBe("Signed in on this device");
    expect(moreAccountDetail(true, true, view("idle"))).toBe("Signed in with Apple");
    expect(moreAccountDetail(true, true, view("syncing"))).toBe("Signed in with Apple");
    expect(moreAccountDetail(false, false, view("disabled"))).toBe("Signed in on this device · Not backed up");
    expect(syncRowValue({ key: "synced" })).toBe("Up to date");
    expect(syncRowValue({ key: "error" })).toBe("");
  });
});

describe("Apple Health read switches", () => {
  afterEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it("default to on, store one kind at a time and summarise in words", () => {
    expect(loadAppleHealthReadPrefs()).toEqual({ weight: true, height: true, activeEnergy: true, sleep: true });
    expect(appleHealthReadsSummary(loadAppleHealthReadPrefs())).toBe("weight, height, active energy and sleep");
    const heard = vi.fn();
    window.addEventListener("mike:apple-health-reads", heard);
    expect(setAppleHealthReadOn("activeEnergy", false)).toBe(true);
    window.removeEventListener("mike:apple-health-reads", heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(isAppleHealthReadOn("activeEnergy")).toBe(false);
    expect(appleHealthReadsSummary(loadAppleHealthReadPrefs())).toBe("weight, height and sleep");
    expect(appleHealthReadsSummary({ weight: true, height: false, activeEnergy: false, sleep: true })).toBe("weight and sleep");
    expect(appleHealthReadsSummary({ weight: false, height: false, activeEnergy: false, sleep: true })).toBe("sleep");
    expect(appleHealthReadsSummary({ weight: false, height: false, activeEnergy: false, sleep: false })).toBeNull();
  });

  it("an unreadable value leaves every kind on", () => {
    localStorage.setItem(APPLE_HEALTH_READS_KEY, "{not json");
    expect(loadAppleHealthReadPrefs()).toEqual({ weight: true, height: true, activeEnergy: true, sleep: true });
  });

  it("reads the latest height only while connected with Height on, and drops implausible values", async () => {
    const plugin = { latestHeight: vi.fn(async () => ({ cm: 177.8, recordedAtIso: "2026-12-01T08:00:00.000Z" })) };
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { [APPLE_HEALTH_PLUGIN_NAME]: plugin },
    };
    expect(await readAppleHealthHeight()).toBeNull();
    expect(plugin.latestHeight).not.toHaveBeenCalled();
    localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    expect(await readAppleHealthHeight()).toEqual({ cm: 177.8, recordedAtIso: "2026-12-01T08:00:00.000Z" });
    setAppleHealthReadOn("height", false);
    expect(await readAppleHealthHeight()).toBeNull();
    expect(plugin.latestHeight).toHaveBeenCalledTimes(1);
    setAppleHealthReadOn("height", true);
    plugin.latestHeight.mockResolvedValueOnce({ cm: 12, recordedAtIso: "x" });
    expect(await readAppleHealthHeight()).toBeNull();
    plugin.latestHeight.mockResolvedValueOnce({ cm: null } as never);
    expect(await readAppleHealthHeight()).toBeNull();
  });

  it("a kind that is off is never asked for, even while connected", async () => {
    const plugin = {
      bodyWeightHistory: vi.fn(async () => ({ samples: [{ date: "2026-12-12", kilograms: 78 }] })),
      sleepDuration: vi.fn(async () => ({ minutes: 420 })),
      activeEnergy: vi.fn(async () => ({ kilocalories: 300 })),
    };
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { [APPLE_HEALTH_PLUGIN_NAME]: plugin },
    };
    localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");

    setAppleHealthReadOn("weight", false);
    setAppleHealthReadOn("sleep", false);
    setAppleHealthReadOn("activeEnergy", false);
    expect(await readAppleHealthWeightHistory(30)).toEqual([]);
    expect(await readAppleHealthSleep("2026-12-14")).toBeNull();
    expect(await readAppleHealthActiveEnergy("2026-12-14")).toBeNull();
    expect(plugin.bodyWeightHistory).not.toHaveBeenCalled();
    expect(plugin.sleepDuration).not.toHaveBeenCalled();
    expect(plugin.activeEnergy).not.toHaveBeenCalled();

    setAppleHealthReadOn("sleep", true);
    await readAppleHealthSleep("2026-12-14");
    expect(plugin.sleepDuration).toHaveBeenCalledTimes(1);
  });
});

describe("Delete account: instant, with a 5 s Undo", () => {
  function deps(overrides: Partial<AccountDeletionDeps> = {}): AccountDeletionDeps {
    return {
      ownerId: "owner-1",
      needsAppleReauth: false,
      reauthenticateWithApple: vi.fn(async () => ({ ok: true as const, authorizationCode: "code-1" })),
      deleteAccount: vi.fn(async () => ({ ok: true as const, status: "deleted" as const, appleRevoked: false })),
      eraseDevice: vi.fn(),
      forgetSyncState: vi.fn(),
      ...overrides,
    } as AccountDeletionDeps;
  }

  it("Undo inside the window means nothing is deleted; time running out commits once", () => {
    vi.useFakeTimers();
    try {
      const controller = new UndoToastController();
      const toast = { showUndoToast: controller.show };
      const undone = vi.fn();
      const committed = vi.fn();
      startAccountDeletionWindow(toast, { onUndone: undone, onCommit: committed });
      const [item] = controller.getSnapshot();
      expect(item.message).toBe("Account deleted");
      expect(item.countdownMs).toBe(ACCOUNT_DELETE_UNDO_MS);
      controller.undo(item.id);
      vi.advanceTimersByTime(10_000);
      expect(undone).toHaveBeenCalledTimes(1);
      expect(committed).not.toHaveBeenCalled();

      const committed2 = vi.fn();
      startAccountDeletionWindow(toast, { onUndone: vi.fn(), onCommit: committed2 });
      vi.advanceTimersByTime(ACCOUNT_DELETE_UNDO_MS - 1);
      expect(committed2).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(committed2).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(10_000);
      expect(committed2).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("another toast taking the slot also commits (the deletion is not lost)", () => {
    vi.useFakeTimers();
    try {
      const controller = new UndoToastController();
      const committed = vi.fn();
      startAccountDeletionWindow({ showUndoToast: controller.show }, { onUndone: vi.fn(), onCommit: committed });
      controller.show({ message: "Entry deleted", onUndo: vi.fn() });
      expect(committed).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes with eraseLocal, then erases the device and forgets sync", async () => {
    const d = deps();
    await expect(runAccountDeletion(d)).resolves.toEqual({ status: "deleted", alreadyDeleted: false, appleRevoked: false });
    expect(d.deleteAccount).toHaveBeenCalledWith({ eraseLocal: true });
    expect(d.eraseDevice).toHaveBeenCalledTimes(1);
    expect(d.forgetSyncState).toHaveBeenCalledWith("owner-1");
  });

  it("an Apple-linked account passes Apple's code; cancelling Apple's sheet deletes nothing", async () => {
    const withApple = deps({ needsAppleReauth: true });
    await runAccountDeletion(withApple);
    expect(withApple.deleteAccount).toHaveBeenCalledWith({ eraseLocal: true, appleAuthorizationCode: "code-1" });

    const canceled = deps({ needsAppleReauth: true, reauthenticateWithApple: vi.fn(async () => ({ ok: false as const, canceled: true as const })) });
    await expect(runAccountDeletion(canceled)).resolves.toEqual({ status: "apple-canceled", message: APPLE_CANCELED_MESSAGE });
    expect(canceled.deleteAccount).not.toHaveBeenCalled();
    expect(canceled.eraseDevice).not.toHaveBeenCalled();
  });

  it("a failed or thrown delete keeps the device as it was and never throws", async () => {
    const failed = deps({ deleteAccount: vi.fn(async () => ({ ok: false as const, status: "network" as const, message: "Offline. Nothing was removed." })) } as Partial<AccountDeletionDeps>);
    await expect(runAccountDeletion(failed)).resolves.toEqual({ status: "failed", message: "Offline. Nothing was removed." });
    expect(failed.eraseDevice).not.toHaveBeenCalled();

    const thrown = deps({ deleteAccount: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(runAccountDeletion(thrown)).resolves.toEqual({ status: "failed", message: DELETE_FAILED_FALLBACK });
    expect(thrown.forgetSyncState).not.toHaveBeenCalled();
  });
});

describe("Undo toast countdown", () => {
  it("only a countdown toast carries the bar, and a hold pauses it", () => {
    const controller = new UndoToastController();
    controller.show({ message: "Entry deleted", onUndo: vi.fn() });
    expect(controller.getSnapshot()[0].countdownMs).toBeUndefined();

    controller.show({ message: "Account deleted", onUndo: vi.fn(), countdown: true, durationMs: 5000 });
    const item = controller.getSnapshot().find((t) => t.message === "Account deleted")!;
    expect(item.countdownMs).toBe(5000);
    expect(item.held).toBe(false);
    controller.hold(item.id, "press");
    expect(controller.getSnapshot().find((t) => t.id === item.id)?.held).toBe(true);
    controller.release(item.id, "press");
    expect(controller.getSnapshot().find((t) => t.id === item.id)?.held).toBe(false);
  });
});

describe("Dock visibility", () => {
  afterEach(() => resetDockVisibilityForTests());

  it("hides while any screen asks, and each release counts once", () => {
    expect(isDockHidden()).toBe(false);
    const a = hideDock();
    const b = hideDock();
    a();
    a();
    expect(isDockHidden()).toBe(true);
    b();
    expect(isDockHidden()).toBe(false);
  });
});
