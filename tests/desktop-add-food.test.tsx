import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { DesktopAddFood } from "../src/components/desktop/DesktopAddFood";

let host: HTMLDivElement;
let root: Root;

function Harness() {
  const { dispatch } = useAppState();
  useEffect(() => { dispatch({ type: "openSearch" }); }, [dispatch]);
  return <DesktopAddFood open onClose={() => {}} />;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.setAttribute("open", ""); });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DesktopAddFood", () => {
  it("uses one modal dialog and exposes all six entry methods with the four search tabs", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><Harness /></AppStateProvider>));
    expect(host.querySelector('dialog[aria-labelledby="desktop-add-title"][open]')).not.toBeNull();
    expect([...host.querySelectorAll(".desktop-add-modes button")].map((button) => button.textContent)).toEqual(["Search", "Barcode", "Photo", "Voice", "Quick log", "Custom"]);
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["Results", "Recent", "Saved portions", "Mine"]);
    expect(host.querySelector('[role="complementary"][aria-label="Portion details"]')).not.toBeNull();
  });
});
