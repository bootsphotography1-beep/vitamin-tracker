import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clearNutrientNudges,
  openNotificationSettings,
  syncNutrientNudges,
  type NativeNutrientNudge,
} from "../src/lib/nativeNotifications";

/* Nutrient nudges stay on this device (proposal §7). Nothing about them reaches
 * PostHog, RevenueCat, the AI services or the account, and the native payload is
 * only the copy, the fire time and an opaque note id. */

const ROOT = join(__dirname, "..");

/** Every nudge module, including the UI under src/components/nudges/. */
function nudgeFiles(): string[] {
  const files = [
    "src/lib/lowNutrients.ts",
    "src/lib/nutrientNudges.ts",
    "src/lib/webNutrientNotifications.ts",
    "src/state/NutrientNudgeContext.tsx",
  ];
  const ui = join(ROOT, "src/components/nudges");
  if (existsSync(ui)) {
    for (const name of readdirSync(ui)) if (/\.(ts|tsx)$/.test(name)) files.push(`src/components/nudges/${name}`);
  }
  return files;
}

const OUTBOUND_IMPORT = /from\s+["'][^"']*(analytics|revenueCat|crashReporting|entitlements|posthog|geminiVision|mikeChat|mikeConversation|supabase|\/sync\/|screenTracking|useScreenAnalytics)[^"']*["']/;

const OUTBOUND_FILES = [
  "src/lib/analytics.ts",
  "src/lib/screenTracking.ts",
  "src/lib/useScreenAnalytics.ts",
  "src/lib/revenueCat.ts",
  "src/lib/crashReporting.ts",
  "src/lib/geminiVision.ts",
  "src/lib/mikeChat.ts",
  "src/lib/mikeConversation.ts",
  "src/lib/supabaseAuth.ts",
];

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe("nutrient nudges never reach analytics", () => {
  it("no nudge module imports analytics, RevenueCat, the AI services or sync", () => {
    for (const file of nudgeFiles()) {
      const source = readFileSync(join(ROOT, file), "utf8");
      expect(source, file).not.toMatch(OUTBOUND_IMPORT);
      expect(source, file).not.toMatch(/trackEvent|posthog|captureEvent/i);
    }
  });

  it("no outbound module imports the nudge modules", () => {
    for (const file of OUTBOUND_FILES) {
      const path = join(ROOT, file);
      if (!existsSync(path)) continue;
      const source = readFileSync(path, "utf8");
      expect(source, file).not.toMatch(/from\s+["'][^"']*(lowNutrients|nutrientNudges|webNutrientNotifications|NutrientNudgeContext|components\/nudges)[^"']*["']/);
    }
  });
});

describe("native bridge payload", () => {
  function installPlugin() {
    const calls: unknown[] = [];
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        MikeNotifications: {
          syncNutrientNudges: async (options: unknown) => {
            calls.push(options);
            return { scheduled: 1, skipped: false };
          },
          clearNutrientNudges: async () => {
            calls.push("clear");
          },
          openNotificationSettings: async () => ({ opened: true }),
        },
      },
    };
    return calls;
  }

  it("sends only id, fireAt, title and body, and at most one request", async () => {
    const calls = installPlugin();
    const leaky = {
      id: "n0123456789abcdef",
      fireAt: "2026-12-09T22:30:00.000Z",
      title: "Magnesium has been on the low side",
      body: "A handful of nuts or seeds, or some beans with dinner, would add a little.",
      nutrients: ["magnesium"],
      pcts: { magnesium: 40 },
    } as unknown as NativeNutrientNudge;
    await syncNutrientNudges([leaky, leaky]);
    const sent = calls[0] as { items: Record<string, unknown>[] };
    expect(sent.items).toHaveLength(1);
    expect(Object.keys(sent.items[0]).sort()).toEqual(["body", "fireAt", "id", "title"]);
    expect(JSON.stringify(sent)).not.toMatch(/nutrients|pcts|"40"/);
  });

  it("distinguishes a failed clear from a completed clear so the provider can retry", async () => {
    const calls = installPlugin();
    expect(await clearNutrientNudges()).toBe(true);
    expect(calls).toEqual(["clear"]);
    const { Capacitor } = window as unknown as { Capacitor: { Plugins: { MikeNotifications: object } } };
    Object.assign(Capacitor.Plugins.MikeNotifications, {
      clearNutrientNudges: async () => { throw new Error("unavailable"); },
    });
    expect(await clearNutrientNudges()).toBe(false);
  });

  it("is a safe no-op on the web", async () => {
    expect(await syncNutrientNudges([{ id: "n0123456789abcdef", fireAt: "x", title: "t", body: "b" }])).toEqual({
      scheduled: 0,
      skipped: true,
    });
    await expect(clearNutrientNudges()).resolves.toBeUndefined();
    expect(await openNotificationSettings()).toBe(false);
  });

  it("skips cleanly on an older native build without the methods", async () => {
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { MikeNotifications: {} },
    };
    expect((await syncNutrientNudges([])).skipped).toBe(true);
    await expect(clearNutrientNudges()).resolves.toBeUndefined();
  });
});

describe("native code", () => {
  const plugin = readFileSync(join(ROOT, "native/ios/App/App/MikeNotificationsPlugin.swift"), "utf8");
  const scene = readFileSync(join(ROOT, "native/ios/App/App/SceneDelegate.swift"), "utf8");

  it("uses its own category, prefix and thread, no sound and no badge", () => {
    expect(plugin).toContain('nutrientCategoryIdentifier = "MIKE_NUTRIENT"');
    expect(plugin).toContain('nutrientPrefix = "mike-nutrient-"');
    expect(plugin).toContain('nutrientThreadIdentifier = "mike-nutrients"');
    expect(plugin).toMatch(/content\.sound = nil/);
    expect(plugin).toMatch(/content\.badge = nil/);
    const nutrient = plugin.slice(plugin.indexOf("private static func nutrientContent"), plugin.indexOf("private static func waterContent"));
    expect(nutrient).toMatch(/interruptionLevel = \.active/);
    expect(nutrient).not.toMatch(/timeSensitive/);
    expect(plugin).toContain('"mike://gaps?note=\\(id)"');
  });

  it("serializes nutrient mutations and scopes replacement to one future, non-repeating request", () => {
    const sync = plugin.slice(plugin.indexOf("func syncNutrientNudges"), plugin.indexOf("func clearNutrientNudges"));
    const clear = plugin.slice(plugin.indexOf("func clearNutrientNudges"), plugin.indexOf("func openNotificationSettings"));
    for (const op of [sync, clear]) {
      expect(op).toContain("enqueue {");
      expect(op).toContain("hasPrefix(Self.nutrientPrefix)");
      expect(op).toContain("removePendingNotificationRequests");
      expect(op).not.toContain("removeAllPending");
    }
    expect(sync).toContain("guard await Self.hasAccess(center)");
    expect(sync).toContain("items.first");
    expect(sync).toContain("date > Date()");
    expect(sync).toContain("repeats: false");
    expect(sync.match(/center.add\(request\)/g)).toHaveLength(1);
    expect(sync.lastIndexOf("removePendingNotificationRequests")).toBeLessThan(sync.indexOf("center.add(request)"));
  });

  it("keeps the private copy in step with the JS constants", async () => {
    const { PRIVATE_NUDGE_BODY, PRIVATE_NUDGE_TITLE } = await import("../src/lib/nutrientNudges");
    expect(plugin).toContain(`nutrientPrivateTitle = "${PRIVATE_NUDGE_TITLE}"`);
    expect(plugin).toContain(`nutrientPrivateBody = "${PRIVATE_NUDGE_BODY}"`);
  });

  it("SceneDelegate accepts mike://gaps with an opaque note id only", () => {
    expect(scene).toContain('case "gaps":');
    expect(scene).toContain("MikeNotificationsPlugin.isOpaqueNoteID(note)");
    expect(scene).toContain("route: 'gaps', note");
  });
});
