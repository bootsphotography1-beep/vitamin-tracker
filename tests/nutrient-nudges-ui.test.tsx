import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  status: "not_determined" as "not_determined" | "authorized" | "denied",
  requests: 0,
  available: true,
  grant: true,
  clears: 0,
  failClear: false,
  failSync: false,
  synced: [] as { id: string; fireAt: string; title: string; body: string }[][],
  openedSettings: 0,
}));

vi.mock("../src/lib/nativeNotifications", () => ({
  isNativeNotificationsAvailable: () => native.available,
  getNotificationAccessStatus: async () => ({ supported: true, status: native.status, widgetKitAvailable: false }),
  requestNotificationAccess: async () => {
    native.requests++;
    native.status = native.grant ? "authorized" : "denied";
    return { supported: true, status: native.status, widgetKitAvailable: false };
  },
  syncMealCheckInReminders: async () => ({ scheduled: 0, skipped: false }),
  clearMealReminders: async () => undefined,
  sendTestMealNotification: async () => true,
  syncWidgetSnapshot: async () => undefined,
  syncTodayWidgetSnapshot: async () => undefined,
  syncNutrientNudges: async (items: typeof native.synced[number]) => {
    native.synced.push(items);
    if (native.failSync) return { scheduled: 0, skipped: true };
    return { scheduled: items.length, skipped: false };
  },
  clearNutrientNudges: async () => { native.clears++; return !native.failClear; },
  openNotificationSettings: async () => {
    native.openedSettings++;
    return true;
  },
}));

const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider, useAppState } = await import("../src/state/AppStateContext");
const { ReminderProvider } = await import("../src/state/ReminderContext");
const { NutrientNudgeProvider, useNutrientNudges } = await import("../src/state/NutrientNudgeContext");
const { NotificationSettings, SETTINGS_COPY } = await import("../src/components/nudges/NotificationSettings");
const { FirstRunNotifications } = await import("../src/components/nudges/FirstRunNotifications");
const { useNutritionProfile } = await import("../src/components/reference/useNutritionProfile");
const { NudgeHost } = await import("../src/components/nudges/NudgeHost");
const { GAPS_COPY, nudgeSectionLabel } = await import("../src/components/nudges/GapsSheet");
const { EXPLAINER_COPY } = await import("../src/components/nudges/NudgeExplainerSheet");
const { NUDGE_STORAGE_KEY } = await import("../src/lib/nutrientNudges");
const { setGlp1Profile } = await import("../src/state/devicePrefs");
const { STORAGE_KEY } = await import("../src/lib/storage");
const { addDays, todayKey } = await import("../src/lib/dates");
const { deviceTimeZone, resolveLocalTime } = await import("../src/lib/localTime");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted = { root, host };
  act(() => root.render(node));
  return host;
}

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, createElement(NutrientNudgeProvider, null, node))),
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function click(el: Element | null | undefined) {
  if (!el) throw new Error("missing element");
  act(() => (el as HTMLElement).click());
}

/** Banana at breakfast and lunch on the 5 days before today: low in many nutrients. */
function seedDiary(days = 5) {
  const today = todayKey();
  const diary = Array.from({ length: days }, (_, i) => {
    const date = addDays(today, -(i + 1));
    return [
      { id: `b-${i}`, date, foodId: "usda-173944", grams: 118, meal: "breakfast", name: "Banana", addedAt: i * 2 + 1 },
      { id: `l-${i}`, date, foodId: "usda-173944", grams: 118, meal: "lunch", name: "Banana", addedAt: i * 2 + 2 },
    ];
  }).flat();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: 1,
    diary,
    preferences: { diet: "none", exclusions: [] },
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  }));
}

beforeEach(() => {
  native.status = "not_determined";
  native.requests = 0;
  native.available = true;
  native.grant = true;
  native.clears = 0;
  native.failClear = false;
  native.failSync = false;
  native.synced = [];
  native.openedSettings = 0;
  window.localStorage.clear();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setGlp1Profile({ onGlp1: null, frequency: null });
  window.localStorage.clear();
  document.body.innerHTML = "";
});

function Probe({ onReady }: { onReady: (api: ReturnType<typeof useNutrientNudges>) => void }) {
  onReady(useNutrientNudges());
  return null;
}

describe("Notifications settings (07)", () => {
  it("shows every section with the Figma copy and all 17 nutrients picked in one group", async () => {
    const host = mount(withProviders(createElement(NotificationSettings, { onBack: () => undefined })));
    await settle();
    const text = host.textContent ?? "";
    for (const line of [
      SETTINGS_COPY.title, SETTINGS_COPY.intro, SETTINGS_COPY.master, SETTINGS_COPY.masterSub, SETTINGS_COPY.howOften,
      "A few times a week", "Up to 3 nudges, never two days in a row", "Daily", "Weekly check-in", "Sunday’s targets at your chosen time",
      SETTINGS_COPY.sendAround, "5:30 PM", SETTINGS_COPY.quietHours, "9:30 PM – 7:00 AM", SETTINGS_COPY.quietFoot,
      SETTINGS_COPY.nutrients, SETTINGS_COPY.showNames, SETTINGS_COPY.preview, SETTINGS_COPY.privacy,
    ]) expect(text).toContain(line);
    const chips = host.querySelectorAll('[data-testid^="nudge-chip-"]');
    expect(chips).toHaveLength(17);
    expect(host.querySelectorAll('[data-testid^="nudge-chip-"][aria-pressed="true"]')).toHaveLength(17);
    const group = host.querySelector('[role="group"][aria-label="Nutrients"]')!;
    expect(group.querySelectorAll('[data-testid^="nudge-chip-"]')).toHaveLength(17);
    expect(text).not.toMatch(/optional/i);
    // Without age and sex, the iron, calcium and potassium note shows.
    expect(text).toContain(SETTINGS_COPY.ageSexFoot);
    expect(host.querySelector('[data-testid="nudge-denied"]')).toBeNull();
  });

  it("shows the daily cadence in GLP-1 mode and restores the chosen cadence when it is off", async () => {
    native.status = "authorized";
    setGlp1Profile({ onGlp1: true, frequency: "weekly" });
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify({ version: 2, settings: { enabled: true, frequency: "weekly" } }));
    const host = mount(withProviders(createElement(NotificationSettings, { onBack: () => undefined })));
    await settle();
    expect(host.querySelector('[data-testid="nudge-daily-cadence"]')?.textContent).toContain("Up to 1 a day");
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    act(() => setGlp1Profile({ onGlp1: false, frequency: null }));
    expect(host.querySelector('[data-testid="nudge-frequency-weekly"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("switching on when iOS already allows notifications skips the explainer and the prompt", async () => {
    native.status = "authorized";
    const host = mount(withProviders(createElement(NotificationSettings, { onBack: () => undefined })));
    await settle();
    const master = host.querySelector('[data-testid="nudge-master"]')!;
    expect(master.getAttribute("aria-checked")).toBe("false");
    click(master);
    await settle();
    expect(master.getAttribute("aria-checked")).toBe("true");
    expect(native.requests).toBe(0);
    const stored = JSON.parse(window.localStorage.getItem(NUDGE_STORAGE_KEY)!);
    expect(stored.settings.enabled).toBe(true);
  });

  it("switching on before iOS has asked opens the explainer, which asks only after Turn on nudges", async () => {
    const host = mount(withProviders(createElement("div", null,
      createElement(NotificationSettings, { onBack: () => undefined }),
      createElement(NudgeHost),
    )));
    await settle();
    click(host.querySelector('[data-testid="nudge-master"]'));
    await settle();
    expect(host.querySelector('[data-testid="nudge-explainer"]')).not.toBeNull();
    expect(native.requests).toBe(0);
    await act(async () => {
      (host.querySelector('[data-testid="nudge-turn-on"]') as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 0));
    });
    await settle();
    expect(native.requests).toBe(1);
    expect(host.querySelector('[data-testid="nudge-explainer"]')).toBeNull();
    expect(host.querySelector('[data-testid="nudge-master"]')!.getAttribute("aria-checked")).toBe("true");
  });

  it("chips, how often and the Lock Screen switch save on the device", async () => {
    native.status = "authorized";
    const host = mount(withProviders(createElement(NotificationSettings, { onBack: () => undefined })));
    await settle();
    click(host.querySelector('[data-testid="nudge-master"]'));
    click(host.querySelector('[data-testid="nudge-chip-zinc"]'));
    click(host.querySelector('[data-testid="nudge-chip-protein"]'));
    click(host.querySelector('[data-testid="nudge-frequency-daily"]'));
    click(host.querySelector('[data-testid="nudge-show-names"]'));
    await settle();
    const stored = JSON.parse(window.localStorage.getItem(NUDGE_STORAGE_KEY)!);
    expect(stored.settings.nutrients).not.toContain("zinc");
    expect(stored.settings.nutrients).not.toContain("protein");
    expect(stored.settings.frequency).toBe("daily");
    expect(stored.settings.showNutrientNames).toBe(false);
    // The preview follows the Lock Screen setting.
    expect(host.querySelector('[data-testid="nudge-settings-preview"]')!.textContent).toContain(
      "You have a gentle nutrient note. Open Mike when you're ready.",
    );
  });

  it("denied (06): shows the recovery card, Open Settings, and the switch off", async () => {
    native.status = "denied";
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify({ version: 1, settings: { enabled: true }, history: {} }));
    const host = mount(withProviders(createElement(NotificationSettings, { onBack: () => undefined })));
    await settle();
    const card = host.querySelector('[data-testid="nudge-denied"]')!;
    expect(card.textContent).toContain(SETTINGS_COPY.deniedTitle);
    expect(card.textContent).toContain(SETTINGS_COPY.deniedBody);
    expect(host.querySelector('[data-testid="nudge-master"]')!.getAttribute("aria-checked")).toBe("false");
    click(host.querySelector('[data-testid="nudge-open-settings"]'));
    await settle();
    expect(native.openedSettings).toBe(1);
  });
});

describe("Pre-permission explainer (04)", () => {
  it("is offered after 4 logged days, at most twice", async () => {
    seedDiary(5);
    let api: ReturnType<typeof useNutrientNudges> | undefined;
    const host = mount(withProviders(createElement("div", null,
      createElement(Probe, { onReady: (a) => { api = a; } }),
      createElement(NudgeHost),
    )));
    await settle();
    act(() => api!.offerExplainer());
    const sheet = host.querySelector('[data-testid="nudge-explainer"]')!;
    expect(sheet).not.toBeNull();
    for (const line of [EXPLAINER_COPY.title, ...EXPLAINER_COPY.points, EXPLAINER_COPY.turnOn, EXPLAINER_COPY.notNow, EXPLAINER_COPY.footnote]) {
      expect(sheet.textContent).toContain(line);
    }
    expect(sheet.textContent).toContain("When a target is still open");
    expect(sheet.textContent).not.toContain("fiber this week");
    click(host.querySelector('[data-testid="nudge-not-now"]'));
    expect(host.querySelector('[data-testid="nudge-explainer"]')).toBeNull();
    expect(native.requests).toBe(0);
    // Offered again too soon: nothing.
    act(() => api!.offerExplainer());
    expect(host.querySelector('[data-testid="nudge-explainer"]')).toBeNull();
  });

  it("is not offered with fewer than 4 logged days", async () => {
    seedDiary(3);
    let api: ReturnType<typeof useNutrientNudges> | undefined;
    const host = mount(withProviders(createElement("div", null,
      createElement(Probe, { onReady: (a) => { api = a; } }),
      createElement(NudgeHost),
    )));
    await settle();
    act(() => api!.offerExplainer());
    expect(host.querySelector('[data-testid="nudge-explainer"]')).toBeNull();
  });
});

describe("Gaps this week (08)", () => {
  it("outlines the nutrients a nudge named and offers foods logged before", async () => {
    seedDiary(5);
    const today = todayKey();
    const zone = deviceTimeZone() ?? "UTC";
    const fireAt = resolveLocalTime(addDays(today, -1), "17:30", zone)!.epochMs;
    const note = { id: "n0123456789abcdef", kind: "summary", nutrients: ["magnesium", "fiber", "vitaminD"], pcts: {}, date: addDays(today, -1), fireAt, openedAt: null };
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify({
      version: 1,
      settings: { enabled: true },
      history: { sent: [note], salt: "abcdef0123456789" },
    }));
    let api: ReturnType<typeof useNutrientNudges> | undefined;
    const host = mount(withProviders(createElement("div", null,
      createElement(Probe, { onReady: (a) => { api = a; } }),
      createElement(NudgeHost),
    )));
    await settle();
    act(() => api!.openGaps("n0123456789abcdef"));
    const sheet = host.querySelector('[data-testid="gaps-sheet"]')!;
    expect(sheet.textContent).toContain(GAPS_COPY.title);
    expect(sheet.textContent).toContain(GAPS_COPY.intro);
    expect(sheet.textContent).toContain(nudgeSectionLabel(note as never, zone));
    expect(nudgeSectionLabel(note as never, zone)).toBe("In your 5:30 PM nudge");
    const named = sheet.querySelector('[data-testid="gaps-named"]')!;
    expect(named.getAttribute("data-named")).toBe("true");
    const rows = Array.from(named.querySelectorAll('[data-testid^="gap-row-"]')).map((r) => r.getAttribute("data-testid"));
    expect(rows).toEqual(["gap-row-magnesium", "gap-row-fiber", "gap-row-vitaminD"]);
    expect(named.textContent).toMatch(/Low on 5 of 5 logged days/);
    expect(named.querySelector('[data-testid="gap-row-vitaminD"]')!.getAttribute("data-tone")).toBe("vitamin");
    // Other low nutrients sit below, not outlined.
    expect(sheet.querySelector('[data-testid="gaps-others"]')).not.toBeNull();
    // Easy ideas come from foods already logged.
    expect(sheet.textContent).toContain(GAPS_COPY.ideas);
    expect(sheet.querySelector('[data-testid="gaps-idea"]')!.textContent).toContain("Banana");
    // The tap counts as an open for the back-off rule.
    const stored = JSON.parse(window.localStorage.getItem(NUDGE_STORAGE_KEY)!);
    expect(stored.history.sent[0].openedAt).not.toBeNull();
    click(sheet.querySelector('[data-testid="gaps-log-food"]'));
    expect(host.querySelector('[data-testid="gaps-sheet"]')).toBeNull();
  });

  it("says when there is not enough logging yet", async () => {
    seedDiary(2);
    let api: ReturnType<typeof useNutrientNudges> | undefined;
    const host = mount(withProviders(createElement("div", null,
      createElement(Probe, { onReady: (a) => { api = a; } }),
      createElement(NudgeHost),
    )));
    await settle();
    act(() => api!.openGaps(null));
    expect(host.querySelector('[data-testid="gaps-not-enough"]')!.textContent).toContain("You have 2 of 4 so far.");
  });
});

describe("copy rules", () => {
  it("sentence case, never 'deficient', no dosing", () => {
    const all = [...Object.values(SETTINGS_COPY), ...Object.values(GAPS_COPY), EXPLAINER_COPY.title, ...EXPLAINER_COPY.points,
      EXPLAINER_COPY.turnOn, EXPLAINER_COPY.notNow, EXPLAINER_COPY.footnote];
    for (const line of all) {
      expect(line).not.toMatch(/deficien/i);
      expect(line).not.toMatch(/\b[A-Z]{3,}\b/);
      expect(line).not.toMatch(/\b\d+\s?(mg|mcg|iu)\b/i);
    }
  });
});

describe("daily nudge integration", () => {
  const banana = {
    id: "banana", foodId: "usda-173944", name: "Banana", meal: "lunch" as const,
    grams: 100, date: "2026-12-09", addedAt: 1,
  };
  let nudges: ReturnType<typeof useNutrientNudges>;
  let nutrition: ReturnType<typeof useNutritionProfile>;
  let dispatch: ReturnType<typeof useAppState>["dispatch"];

  function Live() {
    nudges = useNutrientNudges();
    nutrition = useNutritionProfile();
    dispatch = useAppState().dispatch;
    return null;
  }

  function start(enabled = true, extra?: ReactNode) {
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify({
      version: 2, settings: { enabled, nutrients: ["fiber"], frequency: "daily" },
    }));
    return mount(withProviders(<><Live /><NudgeHost />{extra}</>));
  }

  function save(grams = 100, id = banana.id) {
    act(() => dispatch({ type: "saveEntry", entry: { ...banana, id, grams } }));
  }

  const last = () => native.synced.at(-1)![0];
  const stored = () => JSON.parse(window.localStorage.getItem(NUDGE_STORAGE_KEY)!);
  beforeEach(() => {
    native.status = "authorized";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 10, 0));
  });

  it("updates one iOS slot on log, portion edit, second meal, deletion, profile and time changes", async () => {
    start();
    await settle();
    expect(native.synced).toHaveLength(0);
    save();
    const first = last();
    expect(first.body).toContain("25.4 g of fiber");
    expect(new Date(first.fireAt).getHours()).toBe(17);
    expect(native.synced).toHaveLength(1);
    save(200);
    expect(last()).toMatchObject({ id: first.id, body: expect.stringContaining("22.8 g of fiber") });
    expect(stored().history.planned.pcts.fiber).toBe(18.6);
    save(100, "snack");
    expect(last().body).toContain("20.2 g of fiber");
    act(() => dispatch({ type: "removeEntry", entryId: "snack" }));
    expect(last().body).toContain("22.8 g of fiber");
    act(() => { expect(nutrition.update({ sex: "female", age: 28 })).toBeNull(); });
    expect(last().body).toContain("19.8 g of fiber");
    act(() => nudges.updateSettings({ sendTime: "18:15" }));
    expect(new Date(last().fireAt).getHours()).toBe(18);
    expect(new Date(last().fireAt).getMinutes()).toBe(15);
    save(200);
    expect(native.synced).toHaveLength(6);
    expect(native.synced.every(items => items.length === 1 && items[0].id === first.id)).toBe(true);

    const clears = native.clears;
    save(1000);
    expect(native.clears).toBe(clears + 1);
    expect(stored().history.planned).toBeNull();
    save();
    expect(native.synced).toHaveLength(7);
    act(() => dispatch({ type: "removeEntry", entryId: banana.id }));
    expect(native.clears).toBe(clears + 2);
    expect(nudges.plan.request).toBeNull();
  });

  it("updates the saved names even in private mode and opens live daily gaps on tap", async () => {
    const host = start();
    await settle();
    save();
    act(() => nudges.updateSettings({ showNutrientNames: false }));
    expect(last().body).not.toMatch(/fiber|25.4/);
    const count = native.synced.length;
    act(() => nudges.updateSettings({ nutrients: ["protein"] }));
    expect(native.synced).toHaveLength(count);
    expect(stored().history.planned.nutrients).toEqual(["protein"]);
    act(() => { nutrition.update({ calorieMode: "manual", manualCalories: 2400 }); });
    act(() => nudges.updateSettings({ showNutrientNames: true }));
    expect(last().body).toContain("118.9 g of protein");
    vi.setSystemTime(new Date(2026, 11, 9, 17, 31));
    act(() => nudges.openGaps(last().id));
    expect(host.querySelector('[data-testid="gaps-named"]')?.textContent).toContain("118.9 g left");
    expect(host.querySelector('[data-testid="gaps-not-enough"]')).toBeNull();
    save(200);
    expect(host.querySelector('[data-testid="gaps-named"]')?.textContent).toContain("117.8 g left");
    expect(stored().history.sent).toHaveLength(1);
    expect(nudges.plan.request).toBeNull();
    expect(stored().history.planned).toBeNull();
  });

  it("uses the active carbohydrate target for the alert and food suggestions on tap", async () => {
    const host = start();
    await settle();
    act(() => {
      nutrition.update({ calorieMode: "manual", manualCalories: 1600 });
      nudges.updateSettings({ nutrients: ["carbohydrates"] });
    });
    save();
    expect(last().body).toContain("180.2 g of carbs");
    vi.setSystemTime(new Date(2026, 11, 9, 17, 31));
    act(() => nudges.openGaps(last().id));
    // 22.84 g provides over 10% at a goal of 200 g, but under 10% at 300 g.
    expect(host.querySelector('[data-testid="gaps-idea"]')?.textContent).toContain("Banana");
    act(() => { nutrition.update({ calorieMode: "manual", manualCalories: 2400 }); });
    expect(host.querySelector('[data-testid="gaps-idea"]')).toBeNull();
    expect(host.querySelector('[data-testid="gaps-named"]')?.textContent).toContain("277.2 g left");
  });

  it("clears on opt-out and revoked permission, without asking again or leaving a stale note", async () => {
    start();
    await settle();
    save();
    const clears = native.clears;
    act(() => nudges.turnOff());
    expect(native.clears).toBe(clears + 1);
    save(200);
    expect(native.synced).toHaveLength(1);
    await act(async () => { await nudges.turnOn(); });
    expect(native.synced).toHaveLength(2);
    native.status = "denied";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(native.clears).toBe(clears + 2);
    expect(stored().history.planned).toBeNull();
    expect(nudges.effectiveEnabled).toBe(false);
    expect(native.requests).toBe(0);
  });

  it("retries failed native writes and clears without resending successful payloads", async () => {
    start();
    await settle();
    native.failSync = true;
    save();
    await settle();
    native.failSync = false;
    const refresh = async () => {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    await refresh();
    await refresh();
    expect(native.synced).toHaveLength(2);
    const clears = native.clears;
    native.failClear = true;
    act(() => nudges.turnOff());
    await settle();
    native.failClear = false;
    await refresh();
    await refresh();
    expect(native.clears).toBe(clears + 2);
  });

  it.each(["enable", "skip", "deny"])("first-run slide gates the real meal alert on %s", async choice => {
    native.status = "not_determined";
    native.grant = choice !== "deny";
    const done = vi.fn();
    const host = start(false, <FirstRunNotifications result={{ totals: {} } as never} onBack={vi.fn()} onDone={done} />);
    await settle();
    save();
    expect(host.textContent).toContain("25.4 g of fiber");
    expect(native.requests).toBe(0);
    expect(native.synced).toHaveLength(0);
    click(host.querySelector(`[data-testid="fm-notifications-${choice === "skip" ? "skip" : "enable"}"]`));
    await settle();
    expect(native.requests).toBe(choice === "skip" ? 0 : 1);
    expect(native.synced).toHaveLength(choice === "enable" ? 1 : 0);
    expect(stored().settings.enabled).toBe(choice === "enable");
    expect(done).toHaveBeenCalledOnce();
  });

  it("skips expired days and removes a legacy early slot until a new time is chosen", async () => {
    const host = start(true, <NotificationSettings onBack={vi.fn()} />);
    await settle();
    save();
    act(() => nudges.updateSettings({ sendTime: "08:00" }));
    expect(nudges.plan.request).toBeNull();
    expect(host.textContent).toContain("Nudges are paused");
    act(() => nudges.updateSettings({ sendTime: "16:30" }));
    expect(native.synced).toHaveLength(2);
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(nudges.daily.todayDate).toBe("2026-12-10");
    expect(nudges.plan.request).toBeNull();
    expect(stored().history.planned).toBeNull();
    expect(native.synced).toHaveLength(2);
  });

  it.each(["deliver", "revoke", "delete", "met", "privacy"] as const)("web timer after an edit and %s", async action => {
    native.available = false;
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 9, 17, 29, 30));
    const seen: string[] = [];
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("Notification", class {
      static permission = "granted";
      static requestPermission = vi.fn();
      constructor(_title: string, options: NotificationOptions) { seen.push(options.body!); }
    });
    start();
    save();
    save(200);
    act(() => nudges.turnOff());
    await act(async () => { await nudges.turnOn(); });
    save(300);
    expect(nudges.plan.request?.body).toContain("20.2 g of fiber");
    expect(Date.parse(nudges.plan.request!.fireAt) - Date.now()).toBe(30_000);
    if (action === "delete") act(() => dispatch({ type: "removeEntry", entryId: banana.id }));
    if (action === "met") save(1100);
    if (action === "revoke" || action === "privacy") {
      // A tab can wake at send time before a storage event arrives.
      const latest = stored();
      if (action === "revoke") latest.settings.enabled = false;
      else latest.settings.showNutrientNames = false;
      window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify(latest));
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    expect(seen).toEqual(action === "deliver" ? ["Based on your log, you have 20.2 g of fiber left today."] : []);
    expect(native.synced).toHaveLength(0);
  });
});
