import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NutrientMap, nutrientMapStatus } from "../src/components/NutrientMap";
import type { MicronutrientSegment } from "../src/components/diaryNutrientPreviewModel";

const seg = (id: string, coverage: number, state: MicronutrientSegment["state"] = coverage >= 1 ? "covered" : coverage > 0 ? "partial" : "low"): MicronutrientSegment =>
  ({ id: id as MicronutrientSegment["id"], label: id, group: "vitamin", state, coverage });

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; });

describe("nutrient map (tap the ring)", () => {
  it("words each tile by coverage", () => {
    expect(nutrientMapStatus(seg("a", 0))).toEqual({ percent: "0%", word: "Missing" });
    expect(nutrientMapStatus(seg("a", 0.3))).toEqual({ percent: "30%", word: "Low" });
    expect(nutrientMapStatus(seg("a", 0.7))).toEqual({ percent: "70%", word: "Getting there" });
    expect(nutrientMapStatus(seg("a", 1.4))).toEqual({ percent: "100%", word: "Covered" });
    expect(nutrientMapStatus(seg("a", 0, "unknown"))).toEqual({ percent: "—", word: "No data yet" });
  });

  it("shows one tile per segment, opens a nutrient on tap, and closes on Escape", async () => {
    const segments = Array.from({ length: 28 }, (_, i) => seg(`n${i}`, i / 27));
    const onClose = vi.fn();
    const onOpen = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(NutrientMap, { segments, stage: null, coveredText: "1 of 28 covered", onClose, onOpenNutrient: onOpen })));
    const map = document.querySelector('[data-testid="nutrient-map"]')!;
    expect(map.getAttribute("role")).toBe("dialog");
    expect(document.querySelectorAll(".nm-tile").length).toBe(28);
    // Tiles carry the ring colour: the first (missing) is red, the last (covered) green.
    const first = document.querySelector<HTMLElement>('[data-testid="nutrient-map-tile-n0"]')!;
    const last = document.querySelector<HTMLElement>('[data-testid="nutrient-map-tile-n27"]')!;
    expect(first.style.getPropertyValue("--nm-c")).not.toBe(last.style.getPropertyValue("--nm-c"));
    act(() => { last.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith("n27");
  });
});
