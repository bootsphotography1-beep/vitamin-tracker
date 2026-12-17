import { describe, expect, it } from "vitest";
import { AUTO_SCROLL_BAND_PX, AUTO_SCROLL_MAX_PX_PER_S, autoScrollVelocity } from "../src/components/today/TodayWidgetGrid";

/* Build 158: dragging a Today widget near the top or bottom edge scrolls the page smoothly. */
describe("Today widget drag auto-scroll", () => {
  const band = { top: 100, bottom: 700 };

  it("stays still in the middle of the page", () => {
    expect(autoScrollVelocity(400, band)).toBe(0);
    expect(autoScrollVelocity(band.top + AUTO_SCROLL_BAND_PX + 1, band)).toBe(0);
    expect(autoScrollVelocity(band.bottom - AUTO_SCROLL_BAND_PX - 1, band)).toBe(0);
  });

  it("scrolls up near the top and down near the bottom", () => {
    expect(autoScrollVelocity(band.top + 10, band)).toBeLessThan(0);
    expect(autoScrollVelocity(band.bottom - 10, band)).toBeGreaterThan(0);
  });

  it("eases in: deeper into the band is faster, capped at the edge", () => {
    const shallow = autoScrollVelocity(band.bottom - AUTO_SCROLL_BAND_PX + 10, band);
    const deep = autoScrollVelocity(band.bottom - 10, band);
    expect(deep).toBeGreaterThan(shallow);
    expect(autoScrollVelocity(band.bottom + 50, band)).toBe(AUTO_SCROLL_MAX_PX_PER_S);
    expect(autoScrollVelocity(band.top - 50, band)).toBe(-AUTO_SCROLL_MAX_PX_PER_S);
  });

  it("shrinks the bands on a short visible area so the middle never scrolls", () => {
    const short = { top: 100, bottom: 250 };
    expect(autoScrollVelocity(175, short)).toBe(0);
  });
});
