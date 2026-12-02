import { describe, expect, it } from "vitest";
import { initialAppState, reducer } from "../src/state/AppStateContext";
import { appCss, cssSection } from "./cssSection";

describe("log sheet tools open directly", () => {
  it("Photo opens search with the meal-photo estimator requested, once", () => {
    const opened = reducer(initialAppState(), { type: "openSearch", autoPhoto: true });
    expect(opened.search.open).toBe(true);
    expect(opened.search.autoPhoto).toBe(true);
    const consumed = reducer(opened, { type: "consumeSearchAutoPhoto" });
    expect(consumed.search.autoPhoto).toBeUndefined();
    expect(reducer(consumed, { type: "consumeSearchAutoPhoto" })).toBe(consumed);
  });

  it("closing search drops a pending photo or scan request", () => {
    const opened = reducer(initialAppState(), { type: "openSearch", autoPhoto: true, autoScan: true });
    const closed = reducer(opened, { type: "closeSearch" });
    expect(closed.search.autoPhoto).toBeUndefined();
    expect(closed.search.autoScan).toBeUndefined();
  });
});

describe("motion pass", () => {
  const motion = cssSection("motion-pass");

  it("pulls sheets all the way up from below the screen", () => {
    expect(motion).toMatch(/@keyframes mike-pull-up\s*{\s*from\s*{\s*transform:\s*translate3d\(0,\s*100%,\s*0\)/);
    for (const sheet of [".mike-checkin-sheet", ".mike-add-sheet.is-entering", ".mike-streak-commit-layer", ".mmp-sheet[open]"]) {
      expect(motion).toContain(sheet);
    }
  });

  it("pops cards, dialogs and toasts in with a spring", () => {
    expect(motion).toMatch(/--mike-ease-pop:\s*cubic-bezier\(0\.34, 1\.4, 0\.64, 1\)/);
    for (const popup of [".estimator-sheet[open]", ".mike-confirm-dialog[open]", ".toast", ".photo-review"]) {
      expect(motion).toContain(popup);
    }
  });

  it("only moves for people who have not asked for reduced motion", () => {
    const body = motion.slice(motion.indexOf("@media"));
    expect(body.startsWith("@media (prefers-reduced-motion: no-preference)")).toBe(true);
    expect(appCss()).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*{\s*\*\s*{\s*transition: none !important;\s*animation: none !important;/);
  });

  it("keeps the check-in sheet pinned to the screen, above the dock", () => {
    const css = appCss();
    expect(css).toMatch(/\.page-content:has\(\.mike-checkin-scrim[^{]*{\s*contain: style;/);
    expect(css).toMatch(/\.mike-pager-current:has\(\.mike-checkin-scrim[^{]*{\s*z-index: 50;/);
  });
});
