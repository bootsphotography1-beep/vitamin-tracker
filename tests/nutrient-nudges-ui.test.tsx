import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  status: "not_determined" as "not_determined" | "authorized" | "denied",
  requests: 0,
  synced: [] as unknown[],
  openedSettings: 0,
}));

vi.mock("../src/lib/nativeNotifications", () => ({
  isNativeNotificationsAvailable: () => true,
  getNotificationAccessStatus: async () => ({ supported: true, status: native.status, widgetKitAvailable: false }),
  requestNotificationAccess: async () => {
    native.requests++;
    native.status = "authorized";
    return { supported: true, status: "authorized", widgetKitAvailable: false };
  },
  syncMealCheckInReminders: async () => ({ scheduled: 0, skipped: false }),
  clearMealReminders: async () => undefined,
  sendTestMealNotification: async () => true,
  syncWidgetSnapshot: async () => undefined,
  syncTodayWidgetSnapshot: async () => undefined,
  syncNutrientNudges: async (items: unknown[]) => {
    native.synced.push(items);
    return { scheduled: items.length, skipped: false };
  },
  clearNutrientNudges: async () => undefined,
  openNotificationSettings: async () => {
    native.openedSettings++;
    return true;
  },
}));

const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider } = await import("../src/state/AppStateContext");
const { ReminderProvider } = await import("../src/state/ReminderContext");
const { NutrientNudgeProvider, useNutrientNudges } = await import("../src/state/NutrientNudgeContext");
const { NotificationSettings, SETTINGS_COPY } = await import("../src/components/nudges/NotificationSettings");
const { NudgeHost } = await import("../src/components/nudges/NudgeHost");
const { GAPS_COPY, nudgeSectionLabel } = await import("../src/components/nudges/GapsSheet");
const { EXPLAINER_COPY } = await import("../src/components/nudges/NudgeExplainerSheet");
const { NUDGE_STORAGE_KEY } = await import("../src/lib/nutrientNudges");
const { setGlp1Profile } = await import("../src/state/buddyStore");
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
  native.synced = [];
  native.openedSettings = 0;
  window.localStorage.clear();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  setGlp1Profile({ onGlp1: null, frequency: null });
  window.localStorage.clear();
  document.body.innerHTML = "";
});

function Probe({ onReady }: { onReady: (api: ReturnType<typeof useNutrientNudges>) => void }) {
  onReady(useNutrientNudges());
  return null;
}

describe("Notifications settings (07)", () => {
  it("shows every section with the Figma copy and all 15 nutrients picked in one group", async () => {
    const host = mount(withProviders(createElement(NotificationSettings, { onBack: () => undefined })));
    await settle();
    const text = host.textContent ?? "";
    for (const line of [
      SETTINGS_COPY.title, SETTINGS_COPY.intro, SETTINGS_COPY.master, SETTINGS_COPY.masterSub, SETTINGS_COPY.howOften,
      "A few times a week", "Up to 3 nudges, never two days in a row", "Daily", "Weekly summary", "One note on Sunday evening",
      SETTINGS_COPY.sendAround, "5:30 PM", SETTINGS_COPY.quietHours, "9:30 PM – 7:00 AM", SETTINGS_COPY.quietFoot,
      SETTINGS_COPY.nutrients, SETTINGS_COPY.showNames, SETTINGS_COPY.preview, SETTINGS_COPY.privacy,
    ]) expect(text).toContain(line);
    const chips = host.querySelectorAll('[data-testid^="nudge-chip-"]');
    expect(chips).toHaveLength(15);
    expect(host.querySelectorAll('[data-testid^="nudge-chip-"][aria-pressed="true"]')).toHaveLength(15);
    const group = host.querySelector('[role="group"][aria-label="Nutrients"]')!;
    expect(group.querySelectorAll('[data-testid^="nudge-chip-"]')).toHaveLength(15);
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
    expect(sheet.textContent).toContain("A little more fiber this week?");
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
