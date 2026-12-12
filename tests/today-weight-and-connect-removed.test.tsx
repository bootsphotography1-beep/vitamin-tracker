import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { WeightLogScreen } from "../src/components/WeightLogScreen";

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

describe("BodyTiles stays available for Trends", () => {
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
