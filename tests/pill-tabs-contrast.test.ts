import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Fin's Build 180 device showed white text on the white active pill. The label on the pill has to come from the
 *  same rule as the pill's fill, with no colour transition that could be left half way. */
describe("active pill colours", () => {
  const css = readFileSync("src/components/train/polish.css", "utf8");
  const rule = /\.tr-pilltabs-ink \{([^}]*)\}/.exec(css)?.[1] ?? "";
  it("sets fill and ink as one pair", () => {
    expect(rule).toContain("background: var(--hd-pill-on, var(--tr-ink))");
    expect(rule).toContain("color: var(--hd-pill-on-ink, var(--tr-bg))");
  });
  it("never animates the ink's colour", () => {
    expect(/transition:([^;]*);/.exec(rule)?.[1]).not.toMatch(/color|background|all/);
  });
});
