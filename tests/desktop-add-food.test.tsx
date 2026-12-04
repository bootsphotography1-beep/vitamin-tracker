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
  it("uses one modal dialog, one mode menu that lists all six entry methods, and the four search tabs", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><Harness /></AppStateProvider>));
    expect(host.querySelector('dialog[aria-labelledby="desktop-add-title"][open]')).not.toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="desktop-add-mode-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger!.textContent).toBe("Search");
    expect(host.querySelectorAll('[data-testid="desktop-add-mode-trigger"]')).toHaveLength(1);
    await act(async () => trigger!.click());
    const items = [...host.querySelectorAll('[role="menu"][aria-label="Add food method"] [role="menuitemradio"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Search", "Barcode", "Photo", "Voice", "Quick log", "Custom"]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false", "false"]);
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["Results", "Recent", "Saved portions", "Mine"]);
    expect(host.querySelector('[role="complementary"][aria-label="Portion details"]')).not.toBeNull();
  });
});
