/* The GLP-1 row and the nutrient nudge row in More used to share the bell.
 * Each now has its own icon: a dose pen (syringe) for GLP-1, a leaf for
 * nutrient nudges. */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/nativeNotifications", () => ({
  isNativeNotificationsAvailable: () => true,
  getNotificationAccessStatus: async () => ({ supported: true, status: "not_determined", widgetKitAvailable: false }),
  requestNotificationAccess: async () => ({ supported: true, status: "not_determined", widgetKitAvailable: false }),
  syncMealCheckInReminders: async () => ({ scheduled: 0, skipped: false }),
  clearMealReminders: async () => undefined,
  sendTestMealNotification: async () => true,
  syncWidgetSnapshot: async () => undefined,
  syncTodayWidgetSnapshot: async () => undefined,
  syncNutrientNudges: async (items: unknown[]) => ({ scheduled: items.length, skipped: false }),
  clearNutrientNudges: async () => undefined,
  openNotificationSettings: async () => true,
}));

import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { Icon } from "../src/components/ui/Icon";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { NutrientNudgeProvider } from "../src/state/NutrientNudgeContext";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(element: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(element));
  mounted = { root, host };
  return host;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
  localStorage.clear();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

describe("More row icons", () => {
  it("gives GLP-1 and nutrient nudges different icons", async () => {
    mount(
      createElement(
        UndoToastProvider,
        null,
        createElement(
          AuthProvider,
          null,
          createElement(
            AppStateProvider,
            null,
            createElement(NutrientNudgeProvider, null, createElement(PreferencesScreen)),
          ),
        ),
      ),
    );

    await settle();

    const iconOf = (testId: string) =>
      document.querySelector(`[data-testid="${testId}"] [data-icon]`)?.getAttribute("data-icon");

    const glp1 = iconOf("open-glp1-settings");
    const nudge = iconOf("open-notification-settings");
    expect(glp1).toBe("syringe");
    expect(nudge).toBe("leaf");
    expect(glp1).not.toBe(nudge);
  });

  it("draws the syringe glyph", () => {
    const host = mount(createElement(Icon, { name: "syringe", size: 20 }));
    const svg = host.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelector("path")?.getAttribute("d")).toContain("M12 2v4");
  });
});
