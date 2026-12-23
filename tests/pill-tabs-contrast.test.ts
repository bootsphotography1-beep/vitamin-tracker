import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Fin's Build 180 device showed a faint label on the white active pill. The label and the fill under it have to
 *  be painted by the same element from one pair of tokens, with no stacked layer to line up. */
describe("active pill colours", () => {
  const css = readFileSync("src/components/train/polish.css", "utf8");
  const dark = readFileSync("src/styles/v7/hybrid-dark.css", "utf8");
  it("names fill and ink as one pair", () => {
    expect(css).toContain("--pill-fill: var(--hd-pill-on, var(--tr-ink)); --pill-ink: var(--hd-pill-on-ink, var(--tr-bg));");
  });
  it("paints the resting pill and its label on the picked button", () => {
    expect(css).toMatch(/> button\[aria-pressed="true"\] \{ color: var\(--pill-ink\); \}/);
    expect(css).toMatch(/:not\(\[data-sliding\]\) > button\[aria-pressed="true"\] \{ background: var\(--pill-fill\);/);
  });
  it("shows the separate thumb only while it travels, and never as translucent glass", () => {
    expect(css).toMatch(/\.tr-pilltabs-thumb \{[^}]*visibility: hidden/);
    expect(dark).not.toContain(".tr-pilltabs-thumb");
  });
});
