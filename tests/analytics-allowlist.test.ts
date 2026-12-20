import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import * as ts from "typescript";
import {
  EVENT_PROPERTY_ALLOWLIST,
  IDENTIFY_TRAIT_ALLOWLIST,
  SUPER_PROPERTY_ALLOWLIST,
  identifyUser,
  localTimeProperties,
  onAnalyticsEvent,
  readPostHogConfig,
  registerSuperProperties,
  resetAnalyticsForTests,
  trackEvent,
  trackOnboardingStep,
  type AnalyticsEventName,
  type AnalyticsRecord,
} from "../src/lib/analytics";
import { resetScreenTrackingForTests } from "../src/lib/screenTracking";
import { useScreenAnalytics } from "../src/lib/useScreenAnalytics";
import { purchaseRevenueCatPackage, resetRevenueCatForTests, type RevenueCatPackage } from "../src/lib/revenueCat";
import { initialAppState, type AppState } from "../src/state/AppStateContext";

const phMock = vi.hoisted(() => ({
  capture: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  init: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("posthog-js", () => ({
  default: phMock,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FORBIDDEN_FIELDS: Record<string, unknown> = {
  nutrient: "magnesium",
  nutrient_id: "vitaminD",
  nutrients: ["iron", "fiber"],
  nutrientName: "Magnesium",
  intake: 240,
  intake_amount: 12.5,
  grams: 150,
  kcal: 420,
  calories: 420,
  glp1: "yes",
  glp1_status: "weekly",
  symptom: "nausea",
  symptoms: ["nausea"],
  weight: 74.2,
  weight_kg: 74.2,
  glucose: 108,
  blood_glucose: 108,
  supplement: "vitaminD",
  supplements: ["vitaminD"],
  diary: [{ food: "Banana" }],
  diary_content: "2 eggs",
  recipe_id: "salmon-spinach-bowl",
  meal_idea: "salmon-spinach-bowl",
  food: "Banana",
  food_name: "Banana",
  food_id: "usda-173944",
  diet: "vegan",
  activity_level: "moderate",
  nudge: "Magnesium has been on the low side",
  gaps: ["magnesium"],
  email: "user@example.com",
  name: "Fin",
  nested: { nutrient: "iron", weight_kg: 70 },
};

const FORBIDDEN_KEY_SET = new Set(Object.keys(FORBIDDEN_FIELDS));

function sourceFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFilesUnder(full));
    else if ([".ts", ".tsx"].includes(extname(full)) && !full.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

function extractObjectKeys(obj: ts.ObjectLiteralExpression, sourceFile: ts.SourceFile): string[] {
  const keys: string[] = [];
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      let expr = prop.expression;
      while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
      if (ts.isObjectLiteralExpression(expr)) {
        keys.push(...extractObjectKeys(expr, sourceFile));
      } else if (ts.isConditionalExpression(expr)) {
        for (const branch of [expr.whenTrue, expr.whenFalse]) {
          let inner = branch;
          while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
          if (ts.isObjectLiteralExpression(inner)) keys.push(...extractObjectKeys(inner, sourceFile));
        }
      }
      continue;
    }
    if (prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      keys.push(prop.name.text);
    }
  }
  return keys;
}

describe("analytics wrapper strict allowlist", () => {
  let events: AnalyticsRecord[];
  let unsub: () => void;
  let originalWebdriver: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_test_allowlist_123456");
    vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
    originalWebdriver = Object.getOwnPropertyDescriptor(Navigator.prototype, "webdriver")
      ?? Object.getOwnPropertyDescriptor(navigator, "webdriver");
    Object.defineProperty(navigator, "webdriver", { value: false, configurable: true });
    localStorage.clear();
    resetAnalyticsForTests();
    resetScreenTrackingForTests();
    resetRevenueCatForTests();
    phMock.capture.mockReset();
    phMock.identify.mockReset();
    phMock.register.mockReset();
    phMock.init.mockReset();
    events = [];
    unsub = onAnalyticsEvent((record) => events.push(record));
  });

  afterEach(() => {
    unsub();
    if (originalWebdriver) Object.defineProperty(navigator, "webdriver", originalWebdriver);
    else delete (navigator as unknown as { webdriver?: unknown }).webdriver;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("drops every health, nutrient, diary, food, meal-idea, symptom, weight, glucose, supplement and GLP-1 field from trackEvent and PostHog capture", async () => {
    trackEvent("$pageview", {
      screen: "nutrient_detail",
      layout: "phone",
      ...FORBIDDEN_FIELDS,
    });
    trackEvent("screen_exited", {
      screen: "nutrient_detail",
      seconds: 4.2,
      next_screen: "charts",
      ...FORBIDDEN_FIELDS,
    });
    trackEvent("recipe_meal_logged", {
      meal_slot: "lunch",
      ingredient_count: 3,
      ...FORBIDDEN_FIELDS,
    });
    trackEvent("food_logged", {
      items: 2,
      first_meal: false,
      from_screen: "today",
      layout: "phone",
      ...FORBIDDEN_FIELDS,
    });
    trackOnboardingStep("goal", {
      from_you: false,
      ...FORBIDDEN_FIELDS,
    });

    // Wait for dynamic posthog-js import and queue flush.
    await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 20));

    expect(readPostHogConfig().configured).toBe(true);
    expect(events).toHaveLength(5);
    expect(phMock.capture).toHaveBeenCalledTimes(5);

    for (const record of events) {
      for (const key of FORBIDDEN_KEY_SET) {
        expect(key in record.properties, `${record.event} leaked forbidden key "${key}"`).toBe(false);
      }
      const serialized = JSON.stringify(record.properties);
      expect(serialized).not.toContain("magnesium");
      expect(serialized).not.toContain("vitaminD");
      expect(serialized).not.toContain("salmon-spinach-bowl");
      expect(serialized).not.toContain("Banana");
      expect(serialized).not.toContain("nausea");
      expect(serialized).not.toContain("74.2");
    }

    for (const [, sentProps] of phMock.capture.mock.calls) {
      const props = sentProps as Record<string, unknown>;
      for (const key of FORBIDDEN_KEY_SET) {
        expect(key in props, `PostHog capture leaked forbidden key "${key}"`).toBe(false);
      }
    }
  });

  it("drops unknown events entirely and rejects non-primitive objects on allowed keys", () => {
    trackEvent("unknown_custom_event" as AnalyticsEventName, {
      screen: "today",
      ...FORBIDDEN_FIELDS,
    });
    trackEvent("chart_detail_opened", {
      chart: { nestedHealthValue: 123 } as unknown as string,
    });

    // Unknown event names are dropped outright (release merge with
    // perf/defer-posthog), so only the allowlisted event is recorded.
    expect(events.map((e) => e.event)).toEqual(["chart_detail_opened"]);
    expect(events.some((e) => "nutrient" in e.properties || "screen" in e.properties)).toBe(false);
    expect(events[0].properties.chart).toBeUndefined();
  });

  it("drops non-allowlisted super properties and identify traits", async () => {
    registerSuperProperties({
      paywall_variant: "claim",
      ...FORBIDDEN_FIELDS,
    });
    identifyUser("3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", {
      auth_provider: "supabase",
      ...FORBIDDEN_FIELDS,
    });
    trackEvent("app_opened", { cold_start: true });

    await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 20));

    expect(events[0].properties.paywall_variant).toBe("claim");
    for (const key of FORBIDDEN_KEY_SET) {
      expect(key in events[0].properties).toBe(false);
    }
    expect(phMock.register).toHaveBeenCalledWith({ paywall_variant: "claim" });
    expect(phMock.identify).toHaveBeenCalledWith("3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", {
      auth_provider: "supabase",
    });
  });

  it("nutrient detail pageview and screen_exited emit no nutrient id", () => {
    function ScreenProbe({ appState }: { appState: AppState }) {
      useScreenAnalytics(appState, { onboarding: false, desktop: false });
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    vi.useFakeTimers();
    try {
      const detailState: AppState = {
        ...initialAppState(),
        view: "nutrients",
        nutrientDetail: "magnesium",
        privateNutrientDetail: false,
      };
      act(() => root.render(createElement(ScreenProbe, { appState: detailState })));
      vi.advanceTimersByTime(1000);
      const todayState: AppState = {
        ...initialAppState(),
        view: "diary",
        nutrientDetail: null,
      };
      act(() => root.render(createElement(ScreenProbe, { appState: todayState })));

      const pageviews = events.filter((e) => e.event === "$pageview");
      const exits = events.filter((e) => e.event === "screen_exited");
      expect(pageviews.map((e) => e.properties.screen)).toEqual(["nutrient_detail", "today"]);
      expect(exits.map((e) => e.properties.screen)).toEqual(["nutrient_detail"]);
      for (const record of [...pageviews, ...exits]) {
        expect("nutrient" in record.properties).toBe(false);
        expect(JSON.stringify(record.properties)).not.toContain("magnesium");
      }
    } finally {
      vi.useRealTimers();
      act(() => root.unmount());
      host.remove();
    }
  });

  it("RevenueCat purchase events only carry package, product, offering and trigger, never health or nutrient data", async () => {
    const purchaseSpy = vi.fn(async () => ({
      status: "purchased",
      customer: { configured: true, active: true, entitlements: ["mike_pro"], periodType: "trial" },
    }));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      Plugins: {
        MikeRevenueCat: {
          configure: vi.fn(async () => ({ configured: true })),
          purchasePackage: purchaseSpy,
        },
      },
    });

    const pkg: RevenueCatPackage = {
      identifier: "$rc_annual",
      packageType: "annual",
      kind: "annual",
      productId: "mike_premium_yearly",
      title: "Mike Premium (yearly)",
      priceString: "$39.99",
      price: 39.99,
      currencyCode: "USD",
      introPriceString: null,
      introPeriodDays: 7,
      introIsFreeTrial: true,
    };
    // A trigger carrying free text must never reach analytics.
    const outcome = await purchaseRevenueCatPackage(pkg, { trigger: "magnesium 240 mg after salmon" });
    expect(outcome.status).toBe("purchased");
    expect(purchaseSpy).toHaveBeenCalledWith({ packageId: "$rc_annual", offeringId: "default" });

    const purchaseEvents = events.filter((e) => e.event.startsWith("purchase_"));
    expect(purchaseEvents.map((e) => e.event)).toEqual(["purchase_started", "purchase_completed"]);
    for (const record of purchaseEvents) {
      const allowed = [
        ...(EVENT_PROPERTY_ALLOWLIST[record.event as AnalyticsEventName] as readonly string[]),
        ...(SUPER_PROPERTY_ALLOWLIST as readonly string[]),
        // Base properties every event carries.
        "app_name",
        "app_platform",
        ...Object.keys(localTimeProperties()),
      ];
      for (const key of Object.keys(record.properties)) {
        expect(allowed.includes(key), `${record.event} sent non-allowlisted key "${key}"`).toBe(true);
      }
      const serialized = JSON.stringify(record.properties);
      expect(serialized).not.toContain("magnesium");
      expect(serialized).not.toContain("salmon");
      expect(serialized).not.toContain("39.99");
      expect(record.properties.trigger).toBeUndefined();
      expect(record.properties.product_id).toBe("mike_premium_yearly");
      expect(record.properties.package_type).toBe("annual");
    }
  });

  it("static: every analytics call site in src/ only passes allowlisted keys", () => {
    const srcDir = join(process.cwd(), "src");
    const violations: string[] = [];
    let inspectedCalls = 0;

    for (const file of sourceFilesUnder(srcDir)) {
      const rel = relative(srcDir, file);
      const text = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const fn = node.expression.text;
          const where = `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
          if (fn === "trackEvent") {
            inspectedCalls += 1;
            const eventArg = node.arguments[0];
            const propsArg = node.arguments[1];
            if (eventArg && ts.isStringLiteralLike(eventArg) && propsArg && ts.isObjectLiteralExpression(propsArg)) {
              const eventName = eventArg.text as AnalyticsEventName;
              const allowed = new Set([
                ...(EVENT_PROPERTY_ALLOWLIST[eventName] ?? []),
                ...SUPER_PROPERTY_ALLOWLIST,
              ]);
              for (const key of extractObjectKeys(propsArg, sf)) {
                if (!allowed.has(key)) {
                  violations.push(`${where}: trackEvent("${eventName}") uses unallowlisted key "${key}"`);
                }
              }
            }
          } else if (fn === "trackOnboardingStep") {
            inspectedCalls += 1;
            const propsArg = node.arguments[1];
            if (propsArg && ts.isObjectLiteralExpression(propsArg)) {
              const allowed = new Set(EVENT_PROPERTY_ALLOWLIST.onboarding_step_viewed);
              for (const key of extractObjectKeys(propsArg, sf)) {
                if (!allowed.has(key)) {
                  violations.push(`${where}: trackOnboardingStep uses unallowlisted key "${key}"`);
                }
              }
            }
          } else if (fn === "registerSuperProperties") {
            inspectedCalls += 1;
            const propsArg = node.arguments[0];
            if (propsArg && ts.isObjectLiteralExpression(propsArg)) {
              const allowed = new Set<string>(SUPER_PROPERTY_ALLOWLIST);
              for (const key of extractObjectKeys(propsArg, sf)) {
                if (!allowed.has(key)) {
                  violations.push(`${where}: registerSuperProperties uses unallowlisted key "${key}"`);
                }
              }
            }
          } else if (fn === "identifyUser") {
            inspectedCalls += 1;
            const traitsArg = node.arguments[1];
            if (traitsArg && ts.isObjectLiteralExpression(traitsArg)) {
              const allowed = new Set<string>(IDENTIFY_TRAIT_ALLOWLIST);
              for (const key of extractObjectKeys(traitsArg, sf)) {
                if (!allowed.has(key)) {
                  violations.push(`${where}: identifyUser uses unallowlisted trait "${key}"`);
                }
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(inspectedCalls).toBeGreaterThan(40);
    expect(violations).toEqual([]);
  });
});
