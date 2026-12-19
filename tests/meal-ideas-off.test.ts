import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { FOODS } from "../src/data/foods";
import { CONSENT_VERSION } from "../src/data/planVersions";
import { AppStateProvider, applyWebRoute, initialAppState, reducer } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { WeeklyMealPlanProvider } from "../src/state/WeeklyMealPlanContext";
import { DesktopMikePage } from "../src/components/desktop/DesktopMike";
import { parseWebPath } from "../src/lib/webRoutes";
import { buildPrivatePayload } from "../src/lib/notificationPayload";
import { buildMealCheckInWidgetSnapshot } from "../src/lib/mealCheckInNotifications";
import { askMike } from "../src/lib/mikeChat";
import { askMikeForRecipes } from "../src/lib/mikeRecipeAssistant";
import { searchWebRecipes } from "../src/lib/webRecipes";
import { WEEKLY_MEAL_PLAN_STORAGE_KEY } from "../src/lib/weeklyMealPlan";
import { computeTotals } from "../src/lib/nutrition";
import { planMealOpportunities, type PlanInput } from "../src/lib/mealPlan";
import { MEAL_IDEAS_ENABLED, mealIdeasEnabled, setMealIdeasEnabled, setMikeAnswersEnabled } from "../src/lib/mikeFeatures";
import type { ReminderSchedule } from "../src/lib/reminderSchedule";
import type { DiaryEntry } from "../src/lib/storage";

/* Meal ideas are not live yet (owner, 2026-12-10). With MEAL_IDEAS_ENABLED = false no route, button
 * or notification may reach a meal-idea surface. A positive control below flips the flag and shows
 * the same paths do reach the surface, so the guards are the only thing standing in the way. */

const OCCURRENCE = "dinner@2026-12-10";
const LOCAL_DATE = "2026-12-10";
const NOW = new Date("2026-12-10T13:00:00.000Z");

const SCHEDULE: ReminderSchedule = {
  id: "schedule-ideas",
  meals: [
    { id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
    { id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true },
    { id: "meal-dinner", name: "Dinner", time: "18:30", dayOffset: 0, enabled: true },
  ],
  bedtime: "22:30",
  quietFrom: "21:30",
  quietUntil: "07:00",
  timeZone: "UTC",
  revision: 1,
  savedAt: 0,
};

const DIARY: DiaryEntry[] = [
  { id: "e1", date: LOCAL_DATE, foodId: FOODS[0].id, grams: 118, name: FOODS[0].name, meal: "snacks", addedAt: 1 },
];

function planInput(): PlanInput {
  return {
    now: NOW,
    localDate: LOCAL_DATE,
    schedule: SCHEDULE,
    consent: { version: CONSENT_VERSION, granted: true, grantedAt: 1, revokedAt: null },
    preferences: { leadMinutes: 60 },
    diet: "none",
    exclusions: [],
    diary: DIARY,
    foods: FOODS,
    ledger: {},
    paused: false,
    planRevision: 1,
  };
}

/** Where a web address or a notification's deep link would land the app. */
function landingFor(path: string) {
  const { route } = parseWebPath(path, LOCAL_DATE);
  return route.kind === "today" ? initialAppState() : applyWebRoute(initialAppState(), route);
}

afterEach(() => setMealIdeasEnabled(MEAL_IDEAS_ENABLED));

describe("meal ideas are off", () => {
  it("the flag is off by default", () => {
    expect(MEAL_IDEAS_ENABLED).toBe(false);
    expect(mealIdeasEnabled()).toBe(false);
  });

  it("no in-app navigation reaches the meal-idea view", () => {
    const state = initialAppState();
    expect(reducer(state, { type: "navigate", view: "mealIdea" }).view).not.toBe("mealIdea");
    expect(reducer(state, { type: "openMealIdea", occurrenceKey: OCCURRENCE }).view).not.toBe("mealIdea");
    expect(reducer(state, { type: "openMealIdea", occurrenceKey: OCCURRENCE }).mealIdeaKey).toBeNull();
  });

  it("the /meal-idea route and the idea web path redirect to Today", () => {
    expect(landingFor(`/mike/idea/${encodeURIComponent(OCCURRENCE)}`).view).toBe("diary");
    expect(landingFor(`/mike/idea/${encodeURIComponent(OCCURRENCE)}`).mealIdeaKey).toBeNull();
    expect(applyWebRoute(initialAppState(), { kind: "idea", key: OCCURRENCE }).view).toBe("diary");
  });

  it("a notification's deep link never opens the meal-idea view", () => {
    const { deepLink } = buildPrivatePayload(OCCURRENCE);
    expect(deepLink).toMatch(/^\/meal-idea\?occurrence=/);
    expect(landingFor(deepLink).view).not.toBe("mealIdea");
  });

  it("the reminder planner plans no ideas and keeps the ledger as it was", () => {
    const ledger = { [OCCURRENCE]: { occurrenceKey: OCCURRENCE, mealId: "meal-dinner", localDate: LOCAL_DATE, state: "offered" as const, snoozeUntil: null, candidateIndex: 0, updatedAt: 1 } };
    const result = planMealOpportunities({ ...planInput(), ledger });
    expect(result.plan.state).toBe("disabled");
    expect(result.plan.opportunities).toEqual([]);
    expect(result.ledger).toBe(ledger);
  });

  it("omits the idea headline from private widget snapshots", () => {
    const snapshot = () => buildMealCheckInWidgetSnapshot({
      diary: [], schedule: SCHEDULE, energyLogged: null, energyTarget: 2000,
      streakDays: 0, privacyMode: "private", now: NOW,
    });
    expect(snapshot().ideaHeadline).toBeUndefined();
    setMealIdeasEnabled(true);
    expect(snapshot().ideaHeadline).toBe("Your meal idea is ready.");
  });
});

describe("positive control: with the flag on, the same paths do reach the surface", () => {
  it("routes, the planner and the reducer open the meal-idea view", () => {
    setMealIdeasEnabled(true);
    expect(reducer(initialAppState(), { type: "openMealIdea", occurrenceKey: OCCURRENCE }).view).toBe("mealIdea");
    expect(landingFor(`/mike/idea/${encodeURIComponent(OCCURRENCE)}`).view).toBe("mealIdea");
    const result = planMealOpportunities({ ...planInput(), ledger: {} });
    expect(result.plan.state).toBe("ok");
    expect(result.plan.opportunities.length).toBeGreaterThan(0);
  });
});

/* Every source file that renders, opens or links to a meal-idea surface must be gated, or be the
 * surface itself (which only gated parents render). A new entry point that forgets the flag fails here. */
const SURFACE = /MealIdeaScreen|MealIdeasSection|openMealIdea|meal-ideas-section|Meal ideas|Open idea|\bmealIdea\b|\/meal-idea/;
const GATE = /mealIdeasEnabled|MEAL_IDEAS_ENABLED|withoutMealIdeaView|mealRemindersEnabled|disabled/;
/** The screen, the section, the route table and the planner. Each is rendered or reached only through a
 *  gated parent (or, for the planner, gated inside itself). */
const DEFINITIONS = new Set([
  "src/components/MealIdeaScreen.tsx",
  "src/components/MealIdeasSection.tsx",
  "src/lib/webRoutes.ts",
  "src/components/AppShell.tsx",
  "src/lib/notificationPayload.ts",
  "src/state/ReminderContext.tsx",
  "src/lib/mealPlan.ts",
  "src/lib/useScreenAnalytics.ts", // the analytics name for the view; no screen view fires while the view is unreachable
]);
/** The Ask Mike engine names meal ideas in its reply text. No surface reaches it while its answers and
 *  recipes switches are off (checked below), so it is not an entry point. */
const ENGINE = new Set(["src/lib/mikeChat.ts", "src/lib/mikeChatHistory.ts", "src/lib/mikeConversation.ts"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return [".ts", ".tsx"].includes(extname(path)) ? [path] : [];
  });
}

describe("every meal-idea entry point is gated", () => {
  it("each file that names a meal-idea surface either checks the flag or is a definition", () => {
    const root = join(__dirname, "..");
    const offenders = sourceFiles(join(root, "src"))
      .map((file) => relative(root, file).split(sep).join("/"))
      .filter((file) => !DEFINITIONS.has(file) && !ENGINE.has(file))
      .filter((file) => {
        const text = readFileSync(join(root, file), "utf8");
        return SURFACE.test(text) && !GATE.test(text);
      });
    expect(offenders).toEqual([]);
  });
});

describe("the Ask Mike engine cannot produce ideas while its switches are off", () => {
  it("answers and recipes are off, so no idea reply is generated", async () => {
    const { mikeAnswersEnabled, mikeRecipesEnabled } = await import("../src/lib/mikeFeatures");
    expect(mikeAnswersEnabled()).toBe(false);
    expect(mikeRecipesEnabled()).toBe(false);
  });

  it("stops a meal idea request before search or model calls even with AI answers enabled", async () => {
    const fetch = vi.fn(() => Promise.reject(new Error("Unexpected network request")));
    vi.stubGlobal("fetch", fetch);
    setMikeAnswersEnabled(true);
    try {
      const reply = await askMike({
        prompt: "Suggest a high-protein dinner recipe", diet: "none", exclusions: [], conversation: true,
        context: { foodNames: [], totals: computeTotals([], () => undefined).totals, targets: null, lowNutrients: [] },
      });
      expect(reply.reply).toMatch(/^Meal ideas are paused/);
      expect(reply.suggestions).toEqual([]);
      expect(reply.searchedOnline || reply.usedCloudAi || reply.usedAppleIntelligence).toBeFalsy();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      setMikeAnswersEnabled(false);
      vi.unstubAllGlobals();
    }
  });

  it("stops direct recipe backend callers and weekly plan auto-generation when disabled", async () => {
    const fetch = vi.fn(() => Promise.reject(new Error("Unexpected network request")));
    vi.stubGlobal("fetch", fetch);
    window.localStorage.clear();
    try {
      const recipeReply = await askMikeForRecipes({
        prompt: "High protein breakfast ideas", diet: "none", exclusions: [],
      });
      expect(recipeReply.suggestions).toEqual([]);
      expect(recipeReply.searchedOnline || recipeReply.usedCloudAi || recipeReply.usedAppleIntelligence).toBeFalsy();
      expect(recipeReply.reply).toMatch(/^Meal ideas are paused/);

      const webResults = await searchWebRecipes(
        { url: "https://example.invalid/mike-chat" },
        { query: "chicken bowl", diet: "none", exclusions: [] },
      );
      expect(webResults).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();

      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      act(() => {
        root.render(createElement(AuthProvider, null,
          createElement(AppStateProvider, null,
            createElement(WeeklyMealPlanProvider, null,
              createElement(DesktopMikePage, { online: false })))));
      });
      expect(host.textContent).not.toContain("Meal ideas");
      expect(host.textContent).not.toContain("Open idea");
      expect(window.localStorage.getItem(WEEKLY_MEAL_PLAN_STORAGE_KEY)).toBeNull();
      act(() => root.unmount());
      host.remove();
    } finally {
      vi.unstubAllGlobals();
      window.localStorage.clear();
    }
  });
});
