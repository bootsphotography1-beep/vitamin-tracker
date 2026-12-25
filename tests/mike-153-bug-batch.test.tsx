import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MACRO_COLORS } from "../src/lib/macroColors";
import { energyProblem } from "../src/lib/nutritionPlausibility";
import { mapFdcSearchItem, mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";
import { sanitizeBarcodeFood } from "../src/lib/barcodeLookup";
import { parseMeasureFromText, resolveOnlineServing, sanitizeServingsForFood } from "../src/lib/servingParsing";
import {
  enqueueCustomFoodVerification,
  flushVerificationOutbox,
  getVerificationStatus,
  MAX_PENDING_AGE_MS,
  MAX_VERIFICATION_ATTEMPTS,
  reconcileVerificationStatuses,
  verificationFingerprint,
} from "../src/lib/foodVerification/outbox";
import { setFoodVerifyEnabledForTests, FOOD_VERIFY_STORAGE_KEY } from "../src/lib/foodVerification/config";
import { chipStateFor } from "../src/lib/foodVerification/status";
import { customFromSync, customToSync } from "../src/lib/sync/adapter";
import type { CustomFood } from "../src/lib/storage";
import type { AuthSession, SupabaseConfig } from "../src/lib/supabaseAuth";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { AddFoodSheet } from "../src/components/AddFoodSheet";
import { BottomNav } from "../src/components/AppShell";

const read = (p: string) => readFileSync(p, "utf8");

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
    key(i: number) { return Array.from(map.keys())[i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, String(v)); },
  };
}

function renderInto(node: React.ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      env.IS_REACT_ACT_ENVIRONMENT = prev;
    },
  };
}

describe("Bug 1: Home-screen widget reliability contracts", () => {
  it("embeds MikeWidgets.appex with CodeSignOnCopy", () => {
    const pbx = read("native/ios/App/App.xcodeproj/project.pbxproj");
    expect(pbx).toMatch(/MikeWidgets\.appex in Embed App Extensions[\s\S]*CodeSignOnCopy/);
  });

  it("MikeTodayWidget defines explicit init(), avoids .never on empty timeline, and clamps scale & bar fill", () => {
    const swift = read("native/ios/App/MikeWidgets/MikeTodayWidget.swift");
    expect(swift).toContain("init() {");
    // The timeline, the empty state, the bars and the scale are shared by every widget now, so all of them hold this.
    const [kit, nutrition, training] = ["MikeWidgetKit", "MikeNutritionWidgets", "MikeTrainingWidgets"].map((name) => read(`native/ios/App/MikeWidgets/${name}.swift`));
    for (const source of [swift, nutrition, training]) expect(source).not.toContain("policy: .never");
    expect(nutrition).toContain("Open Mike once to see your day");
    expect(nutrition).toContain("Nothing logged yet");
    expect(kit).toContain("fill.isFinite ? min(1, max(0, fill)) : 0");
    expect(kit).toContain("fit.isFinite && fit > 0.01 ? fit : 1");
  });

  it("MikeNotificationsPlugin writes widget snapshots on dedicated widgetQueue and validates JSON", () => {
    const swift = read("native/ios/App/App/MikeNotificationsPlugin.swift");
    expect(swift).toContain("widgetQueue");
    expect(swift).toContain("JSONSerialization.isValidJSONObject(input)");
    expect(swift).toContain("WidgetGallery.food.forEach { WidgetCenter.shared.reloadTimelines(ofKind: $0.kind) }");
    const gallery = read("native/ios/App/MikeWidgets/WidgetGallery.swift");
    expect(gallery).toContain('static let today = WidgetGallery(kind: "MikeToday"');
    expect(gallery).toContain("static let food = [today, macros, vitamins]");
  });

  it("SceneDelegate reloads widget timelines on background", () => {
    const swift = read("native/ios/App/App/SceneDelegate.swift");
    expect(swift).toContain("import WidgetKit");
    expect(swift).toContain("WidgetCenter.shared.reloadAllTimelines()");
  });
});

describe("Bug 2: Custom food verification never stays stuck on Checking", () => {
  const SPROUTS_MCT: CustomFood = {
    id: "custom-sprouts-mct",
    name: "Sprouts mct",
    servingGrams: 15,
    servingLabel: "1 tbsp",
    perServing: { energy: 130, protein: 0, carbohydrates: 0, totalFat: 14 },
  };
  const VALID_CONFIG: SupabaseConfig = { url: "https://example.supabase.co", anonKey: "anon", configured: true };
  const VALID_SESSION: AuthSession = {
    accessToken: "jwt-1",
    refreshToken: "ref-1",
    expiresAt: Date.now() + 3600_000,
    user: { id: "u1", email: "fin@example.com" },
  };

  beforeEach(() => setFoodVerifyEnabledForTests(true));
  afterEach(() => setFoodVerifyEnabledForTests(null));

  it("does not re-enqueue an already-resolved food when cloned/deserialized by sync", async () => {
    const storage = createMemoryStorage();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: "local_only", reason: "no_match" }), { status: 200 }),
    );
    enqueueCustomFoodVerification(SPROUTS_MCT, { storage, autoFlush: false });
    await flushVerificationOutbox({ storage, fetchImpl, readSession: () => VALID_SESSION, readConfig: () => VALID_CONFIG });
    expect(getVerificationStatus(SPROUTS_MCT.id, storage)?.status).toBe("local_only");

    // Simulate sync creating a brand-new object reference with identical fields.
    const cloned: CustomFood = JSON.parse(JSON.stringify(SPROUTS_MCT));
    expect(verificationFingerprint(cloned)).toBe(verificationFingerprint(SPROUTS_MCT));
    expect(enqueueCustomFoodVerification(cloned, { storage, autoFlush: false })).toBe("local_only");
    expect(getVerificationStatus(SPROUTS_MCT.id, storage)?.status).toBe("local_only");
  });

  it("resolves orphaned or stale (>24h) Checking statuses to local_only on reconcile", () => {
    const storage = createMemoryStorage();
    const oldTime = Date.now() - MAX_PENDING_AGE_MS - 60_000;
    storage.setItem(
      FOOD_VERIFY_STORAGE_KEY,
      JSON.stringify({
        items: {},
        statuses: {
          "custom-sprouts-mct": { status: "pending", updatedAt: oldTime },
          "custom-orphan": { status: "error_retry", updatedAt: Date.now() },
        },
      }),
    );

    reconcileVerificationStatuses([SPROUTS_MCT], { storage });
    expect(getVerificationStatus("custom-sprouts-mct", storage)?.status).toBe("local_only");
    expect(getVerificationStatus("custom-orphan", storage)?.status).toBe("local_only");
    expect(chipStateFor(SPROUTS_MCT, { status: "pending", updatedAt: oldTime })).toBe("only_for_you");
  });

  it("resolves HTTP 400 terminally and caps retries at MAX_VERIFICATION_ATTEMPTS", async () => {
    const storage = createMemoryStorage();
    enqueueCustomFoodVerification(SPROUTS_MCT, { storage, autoFlush: false });
    const fetch400 = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ error: "invalid_body" }), { status: 400 }));
    await flushVerificationOutbox({ storage, fetchImpl: fetch400, readSession: () => VALID_SESSION, readConfig: () => VALID_CONFIG });
    expect(getVerificationStatus(SPROUTS_MCT.id, storage)?.status).toBe("not_eligible");

    const storage2 = createMemoryStorage();
    let now = 1_000_000;
    enqueueCustomFoodVerification(SPROUTS_MCT, { storage: storage2, autoFlush: false, now: () => now });
    const fetch500 = vi.fn<typeof fetch>().mockResolvedValue(new Response("err", { status: 500 }));
    for (let i = 0; i < MAX_VERIFICATION_ATTEMPTS; i += 1) {
      now += 60 * 60 * 1000;
      await flushVerificationOutbox({
        storage: storage2,
        fetchImpl: fetch500,
        readSession: () => VALID_SESSION,
        readConfig: () => VALID_CONFIG,
        now: () => now,
      });
    }
    expect(getVerificationStatus(SPROUTS_MCT.id, storage2)?.status).toBe("local_only");
  });

  it("preserves shareOptOut across sync mapping", () => {
    const synced = customToSync(
      { ...SPROUTS_MCT, shareOptOut: true },
      { editVersion: 1, updatedAt: "2026-12-14T00:00:00Z", deletedAt: null },
    );
    expect(customFromSync(synced).shareOptOut).toBe(true);
  });
});

describe("Bug 3: Water barcode serving & nutrient parsing", () => {
  it("parses liquid serving units properly (L, ml, fl oz, missing unit)", () => {
    expect(parseMeasureFromText("1 L")).toEqual({ grams: 1000, isVolume: true });
    expect(parseMeasureFromText("1 bottle (500 ml)")).toEqual({ grams: 500, isVolume: true });
    expect(parseMeasureFromText("16.9 fl oz")?.grams).toBeCloseTo(499.792, 1);

    // OFF returning serving_quantity: 1 with unit "l" or serving_size "1 L" must be 1000 g, never 1 g.
    const water1L = mapOpenFoodFactsItem({
      code: "0012345678905",
      product_name: "Spring Water",
      serving_size: "1 L",
      serving_quantity: 1,
      serving_quantity_unit: "l",
      nutriments: { "energy-kcal_100g": 0, proteins_100g: 0, carbohydrates_100g: 0, fat_100g: 0 },
    } as never)!;
    expect(water1L.servings[0].grams).toBe(1000);
    expect(water1L.per100g.energy).toBe(0);

    // Even when serving_quantity_unit is omitted, serving_size "1 L" still resolves to 1000 g.
    const waterNoUnit = mapOpenFoodFactsItem({
      code: "0012345678906",
      product_name: "Spring Water",
      serving_size: "1 L",
      serving_quantity: 1,
      nutriments: { "energy-kcal_100g": 0, proteins_100g: 0, carbohydrates_100g: 0, fat_100g: 0 },
    } as never)!;
    expect(waterNoUnit.servings[0].grams).toBe(1000);

    // Bogus 1 g serving on water with no container size is dropped (falls back to 100 g).
    const bogusWater = resolveOnlineServing({
      quantity: 1,
      unit: "g",
      servingText: "1 bottle",
      productName: "Purified Water",
    });
    expect(bogusWater).toBeNull();
  });

  it("blocks impossible water calories (3,500 kcal or 350 kcal/100g on zero-macro water)", () => {
    expect(energyProblem({ energy: 3500, protein: 0, carbohydrates: 0, totalFat: 0 }, { name: "Spring Water" })).toBe("over-900-per-100g");
    expect(energyProblem({ energy: 350, protein: 0, carbohydrates: 0, totalFat: 0 }, { name: "Spring Water" })).toBe("does-not-match-macros");
    expect(energyProblem({ energy: 231, protein: 0, carbohydrates: 0, totalFat: 0 }, { name: "Vodka" })).toBeNull();

    // Corrupt cached or verified barcode row with 3500 kcal or 350 kcal/100g is rejected by sanitizeBarcodeFood.
    expect(sanitizeBarcodeFood({
      id: "verified-water",
      name: "Bottled Water",
      source: "label",
      per100g: { energy: 350, protein: 0, carbohydrates: 0, totalFat: 0 },
      servings: [{ label: "1 bottle", grams: 1 }],
    })).toBeNull();

    // USDA liquid with fl oz serving converts cleanly.
    const usdaWater = mapFdcSearchItem({
      fdcId: 999999,
      description: "SPRING WATER",
      dataType: "Branded",
      servingSize: 16.9,
      servingSizeUnit: "fl oz",
      householdServingFullText: "1 BOTTLE",
      foodNutrients: [
        { nutrientNumber: "208", unitName: "kcal", value: 0 },
        { nutrientNumber: "203", unitName: "g", value: 0 },
        { nutrientNumber: "204", unitName: "g", value: 0 },
        { nutrientNumber: "205", unitName: "g", value: 0 },
      ],
    } as never)!;
    expect(usdaWater.servings[0].grams).toBeCloseTo(499.792, 1);

    // sanitizeServingsForFood repairs `{ label: "1 L", grams: 1 }` -> 1000 g.
    expect(sanitizeServingsForFood([{ label: "1 L", grams: 1 }], "Water")).toEqual([{ label: "1 L", grams: 1000 }]);
  });
});

describe("Bug 4: Edge-swipe back from food detail to search results", () => {
  it("edge-swiping right from PortionScreen opened from Search returns to Search with query preserved", () => {
    let app: AppState | undefined;
    let send: ReturnType<typeof useAppState>["dispatch"] | undefined;
    function Harness() {
      const ctx = useAppState();
      app = ctx.state;
      send = ctx.dispatch;
      const open = ctx.state.search.open || ctx.state.customOpen || (ctx.state.portion != null && !ctx.state.portion.entryId);
      return createElement(AddFoodSheet, { open });
    }
    const { host, unmount } = renderInto(createElement(AppStateProvider, null, createElement(Harness)));

    act(() => {
      send!({ type: "openSearch", meal: "breakfast" });
      send!({ type: "setSearchQuery", query: "banana" });
      send!({ type: "openPortion", target: { foodId: "banana", meal: "breakfast" } });
    });
    expect(app!.search.open).toBe(false);
    expect(app!.portion?.fromSearch).toBe(true);

    const sheet = host.querySelector("[data-testid='mike-add-sheet']") as HTMLElement;
    const makeTouch = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY });
    act(() => {
      const start = new Event("touchstart", { bubbles: true, cancelable: true }) as unknown as Record<string, unknown>;
      start.touches = [makeTouch(12, 300)];
      start.changedTouches = [makeTouch(12, 300)];
      sheet.dispatchEvent(start as unknown as Event);

      const move = new Event("touchmove", { bubbles: true, cancelable: true }) as unknown as Record<string, unknown>;
      move.touches = [makeTouch(180, 305)];
      move.changedTouches = [makeTouch(180, 305)];
      sheet.dispatchEvent(move as unknown as Event);

      const end = new Event("touchend", { bubbles: true, cancelable: true }) as unknown as Record<string, unknown>;
      end.touches = [];
      end.changedTouches = [makeTouch(180, 305)];
      sheet.dispatchEvent(end as unknown as Event);
    });

    expect(app!.portion).toBeNull();
    expect(app!.search.open).toBe(true);
    expect(app!.search.query).toBe("banana");
    unmount();
  });
});

describe("Bug 5 & 6: Immediate tab navigation and fluid bottom tab bar drag", () => {
  it("keeps state.view stable during tab bar scrub and switches cleanly on pointerup", () => {
    const origRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function patched(this: Element) {
      const r = (left: number, width: number): DOMRect =>
        ({ left, top: 0, width, height: 60, right: left + width, bottom: 60, x: left, y: 0, toJSON: () => ({}) } as DOMRect);
      if (this.classList.contains("ms-dock")) return r(0, 288);
      if (this.parentElement?.classList.contains("ms-dock") && this.classList.contains("nav-item")) {
        const items = Array.from(this.parentElement.children).filter((c) => c.classList.contains("nav-item"));
        const idx = items.indexOf(this);
        if (idx >= 0) return r(6 + idx * 92, 92);
      }
      return origRect.call(this);
    };

    try {
      let app: AppState | undefined;
      function Harness() {
        app = useAppState().state;
        return createElement(BottomNav);
      }
      const { host, unmount } = renderInto(createElement(AppStateProvider, null, createElement(Harness)));
      const nav = host.querySelector(".ms-dock") as HTMLElement;

      act(() => {
        nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 52, clientY: 30 }));
        nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: 144, clientY: 30 }));
      });
      // Mid-drag: active page has NOT unmounted/remounted yet, preventing layout shift & jank.
      expect(app!.view).toBe("diary");

      act(() => {
        nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: 144, clientY: 30 }));
      });
      expect(app!.view).toBe("nutrients");
      unmount();
    } finally {
      Element.prototype.getBoundingClientRect = origRect;
    }
  });

  it("chrome.css disables native touch scrolling on .ms-dock and removes lag during drag settle", () => {
    const css = read("src/styles/bone-mono/chrome.css");
    expect(css).toContain("touch-action: none;");
    expect(css).toContain(".ms-dock-pill--settling");
  });
});

describe("Bug 7 & 8: Unified macro colors and Trends safe-area contracts", () => {
  it("bone-mono tokens and app.css root map protein=green, carbs=blue, fat=coral everywhere", () => {
    const tokens = read("src/styles/bone-mono/tokens.css").toLowerCase();
    expect(tokens).toContain(`--mike-protein: ${MACRO_COLORS.protein.toLowerCase()}`);
    expect(tokens).toContain(`--mike-carbs: ${MACRO_COLORS.carbohydrates.toLowerCase()}`);
    expect(tokens).toContain(`--mike-fat: ${MACRO_COLORS.totalFat.toLowerCase()}`);
    expect(tokens).not.toContain("#3d5fc0");
    expect(tokens).not.toContain("#93aee3");

    const appCss = read("src/styles/app.css").toLowerCase();
    expect(appCss).toContain(`--mike-macro-protein: ${MACRO_COLORS.protein.toLowerCase()}`);
    expect(appCss).toContain(`--mike-macro-carbohydrates: ${MACRO_COLORS.carbohydrates.toLowerCase()}`);
    expect(appCss).toContain(`--mike-macro-totalfat: ${MACRO_COLORS.totalFat.toLowerCase()}`);
  });

  it("Trends safe-area and header backdrop prevent top ring clipping", () => {
    const trendsCss = read("src/styles/phone-trends.css");
    expect(trendsCss).toContain('.phone-shell[data-route="nutrients"] .ms-header.app-header');
    const detailCss = read("src/styles/chart-detail.css");
    expect(detailCss).toContain("env(safe-area-inset-top, 0px)");
    const scene = read("native/ios/App/App/SceneDelegate.swift");
    expect(scene).toContain("refreshSafeAreaInsets()");
  });
});
