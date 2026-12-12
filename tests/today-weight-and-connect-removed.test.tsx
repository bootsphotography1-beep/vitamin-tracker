import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { WeightLogScreen } from "../src/components/WeightLogScreen";
import { AppStateProvider } from "../src/state/AppStateContext";

/* Owner, Dec 12: the Weight tile and the Connect Apple Health prompt come off Today (they move to Trends).
 * The Sleep tile stays for now, with its quiet empty state. Components stay exported. */

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Today without the Weight tile and the Connect Apple Health prompt", () => {
  it("shows the Sleep tile's quiet empty state, no connect button, no Log weight +, no Weight tile", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><DiaryScreen /></AppStateProvider>));
    const text = host.textContent ?? "";
    expect(text).not.toContain("Connect Apple Health");
    expect(text).not.toContain("Log weight +");
    expect(host.querySelector('[data-testid="connect-health-disconnected"]')).toBeNull();
    expect(host.querySelector('[data-testid="open-weight-log-disconnected"]')).toBeNull();
    expect(host.querySelector('[data-tile="weight"]')).toBeNull();
    const sleep = host.querySelector('[data-tile="sleep"]');
    expect(sleep).not.toBeNull();
    expect(sleep?.textContent).toContain("No sleep data");
  });

  it("keeps BodyTiles' own behaviour for other callers (Trends later)", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(<BodyTiles appleHealthConnected={false} onConnect={vi.fn()} onOpenWeightLog={vi.fn()} />));
    expect(host.textContent).toContain("Connect Apple Health");
    expect(host.textContent).toContain("Log weight +");
    expect(typeof WeightLogScreen).toBe("function");
  });
});
