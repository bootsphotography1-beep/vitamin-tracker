// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { CustomFoodDraft } from "../src/lib/labelOcr";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";

const scan = vi.hoisted(() => ({ done: null as null | ((draft: CustomFoodDraft) => void) }));
vi.mock("../src/components/DeferredPackageScan", () => ({ PackageScan: Object.assign((p: { onScanned: typeof scan.done }) => { scan.done = p.onScanned; return null; }, { preload() {} }) }));

vi.mock("../src/lib/packageScan", async original => ({ ...await original<object>(), packageScanAvailable: () => true }));

import { CustomFoodScreen } from "../src/components/CustomFoodScreen";

let draft: CustomFoodDraft | null;
function Harness() {
  const { state, dispatch } = useAppState();
  draft = state.customDraft;
  useEffect(() => dispatch({ type: "openCustom", draft: { name: "Oat bar", brand: "Homemade", servingGrams: "", servingUnitId: "g", values: { iron: "3" } } }), [dispatch]);
  return createElement(CustomFoodScreen, { mobile: true });
}

it("a scan without a name keeps the typed one, and still replaces the nutrients", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(Harness)))));
  const open = () => act(() => [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Take a picture"))!.click());
  open();
  act(() => scan.done!({ name: "", servingGrams: "40", servingUnitId: "g", values: { protein: "5" } }));
  expect(draft).toMatchObject({ name: "Oat bar", brand: "Homemade", servingGrams: "40", values: { protein: "5" } });
  open();
  act(() => scan.done!({ name: "Rye bread", brand: "Baker", servingGrams: "50", servingUnitId: "g", values: {} }));
  expect(draft).toMatchObject({ name: "Rye bread", brand: "Baker" });
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
