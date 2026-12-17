import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/* A minimized workout bar (z-index 40, fixed) must never sit on top of a food
 * sheet (also z-index 40) or the open log menu, where it would take their taps. */
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

describe("the workout mini-bar steps aside", () => {
  it("while a food sheet is open", () => {
    const css = read("src/components/train/workout.css");
    expect(css).toMatch(/body:has\(\.mike-add-sheet-backdrop\.is-open\) \.tr\.tr-bubble \{[^}]*visibility: hidden;[^}]*pointer-events: none;/);
  });
  it("while the log menu is open", () => {
    const css = read("src/styles/log-menu.css");
    expect(css).toMatch(/body:has\(\.ms-tabbar\[data-log-menu="open"\]\) \.tr\.tr-bubble \{[^}]*visibility: hidden;[^}]*pointer-events: none;/);
  });
});
