import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("Today bento: score card left, Sleep and Weight stacked right (owner 2026-12-05)", () => {
  it("replaces the swipe carousel and its dots; Mike's tip no longer renders on Today", () => {
    const preview = read("src/components/DiaryNutrientPreview.tsx");
    // The phone hero is the bento, with no carousel, page dots or Mike card.
    expect(preview).toContain("mike-today-section mike-today-hero is-bento");
    expect(preview).not.toContain("mike-hero-dots");
    expect(preview).not.toContain("score-carousel");
    expect(preview).not.toContain("aria-roledescription=\"carousel\"");
    // A "mike" page handed in by the screen is dropped; only Sleep & Weight reach the right column.
    expect(preview).toMatch(/pages\.filter\(\(page\) => page\.id !== "mike"\)/);
    // Sleep & Weight are still the one BodyTiles, handed in once.
    const diary = read("src/components/DiaryScreen.tsx");
    expect(diary.split("<BodyTiles").length - 1).toBe(1);
  });

  it("keeps the ring's tap-to-expand and the swipe guard on the score card", () => {
    const preview = read("src/components/DiaryNutrientPreview.tsx");
    expect(preview).toMatch(/className="mike-bento-card mike-bento-score"\s+aria-label="Score"\s+data-page-swipe-ignore/);
    expect(preview).toContain('data-testid="score-stage"');
    expect(preview).toMatch(/setMapOpen\(true\)/);
    // Portalled map clicks bubble through React; the card ignores anything outside its own DOM.
    expect(preview).toMatch(/event\.currentTarget\.contains\(target\)/);
  });

  it("is a 58 / 42 grid with a 12 px gap, 24 px glass cards and a 156 px ring", () => {
    const css = read("src/styles/today-bento.css");
    expect(css).toMatch(/grid-template-columns:\s*minmax\(0, 58fr\) minmax\(0, 42fr\)/);
    expect(css).toMatch(/\.mike-today-hero\.is-bento \{[^}]*gap:\s*12px/);
    // Outer gutters: no horizontal margin, so the row sits on the 18 px .page-content inset like Calories.
    expect(css).toMatch(/\.mike-today \.mike-today-hero\.is-bento \{[^}]*margin:\s*6px 0;/);
    expect(css).not.toMatch(/margin:\s*6px -2px/);
    expect(css).toMatch(/\.mike-bento-card \{[^}]*border-radius:\s*24px/);
    expect(css).toMatch(/min-height:\s*264px/);
    expect(css).toMatch(/\.mike-score-stage\.is-3d \{[^}]*width:\s*156px/);
    expect(css).toMatch(/backdrop-filter:\s*blur\(14px\) saturate\(120%\)/);
  });

  it("dark and light glass follow the spec, with a solid fallback for Reduce Transparency and no backdrop-filter", () => {
    const css = read("src/styles/today-bento.css");
    expect(css).toContain("--bento-glass: rgba(255, 255, 255, 0.045)");
    expect(css).toContain("--bento-edge: rgba(255, 255, 255, 0.07)");
    expect(css).toContain("--bento-highlight: rgba(255, 255, 255, 0.19)");
    expect(css).toContain("--bento-glass: rgba(255, 255, 255, 0.75)");
    expect(css).toContain("--bento-edge: rgba(17, 20, 23, 0.06)");
    expect(css).toContain("--bento-shadow: 0 6px 18px rgba(17, 20, 23, 0.05)");
    expect(css).toContain("rgba(92, 198, 204, 0.07)");
    expect(css).toContain("rgba(92, 198, 204, 0.06)");
    expect(css).toContain("rgba(123, 228, 149, 0.04)");
    expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{[^@]*background-color:\s*var\(--mike-surface\)[^@]*backdrop-filter:\s*none/);
    expect(css).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\) \{[^@]*background-color:\s*var\(--mike-surface\)/);
  });

  it("the pinned summary leaves fast so it never sits over the page", () => {
    const css = read("src/styles/app.css");
    expect(css).toMatch(/\.mike-today-pin-bar:not\(\.is-visible\)\s*\{\s*transition-duration:\s*70ms/);
  });

  it("Today's page has no doubled dock padding under Snacks", () => {
    const css = read("src/styles/removal-toast-motion.css");
    expect(css).not.toMatch(/calc\(96px \+ var\(--safe-bottom\)\)/);
    expect(read("src/styles/app.css")).toMatch(/\.mike-diary-stack\.mike-today\s*\{\s*padding-bottom:\s*16px/);
  });
});

describe("Today scroll: pinned summary (G4) and compact title (G5)", () => {
  it("the pinned summary watches the Calories card, inside the scroller, clear of the bar", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    expect(diary).toMatch(/const observed = \(\) => caloriesRef\.current \?\? heroRef\.current;/);
    expect(diary).toMatch(/closest<HTMLElement>\(".scroll-viewport"\)/);
    expect(diary).toMatch(/root: scroller,/);
    expect(diary).toMatch(/setPinned\(live \? live\.getBoundingClientRect\(\)\.top < rootTop : false\)/);
    expect(read("src/components/DiaryNutrientPreview.tsx")).toMatch(/aria-label="Calories and macros" ref=\{caloriesRef\}/);
  });

  it("the large title hands over to the compact one at the scroller's top edge, sliced never", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    // The hand-over runs in the scroll event (an observer and a render lagged behind a bounce to the top).
    expect(diary).toMatch(/const next = scroller\.scrollTop > \(scrolled \? top \+ REVEAL_AHEAD : top\);/);
    expect(diary).toMatch(/head\.setAttribute\("data-title-scrolled", "true"\)/);
    expect(diary).toMatch(/setCompactHeaderTitle\(\{ text: titleLabel, scrolled: titleScrolled \}\)/);
    expect(diary).toMatch(/return \(\) => setCompactHeaderTitle\(null\);/);
    const css = read("src/styles/today-health-and-macro.css");
    expect(css).toMatch(/\.mike-today-head\[data-title-scrolled="true"\] \.mike-today-title \{ opacity: 0; \}/);
  });

  it("the compact title is 17px / 600, ink, centred, fades with +4px rise over 180ms standard easing", () => {
    const css = read("src/styles/today-health-and-macro.css");
    const compact = css.match(/\.ms-header \.mike-header-compact \{[^}]*\}/)?.[0] ?? "";
    expect(compact).toMatch(/font-size:\s*17px/);
    expect(compact).toMatch(/font-weight:\s*600/);
    expect(compact).toMatch(/color:\s*var\(--mike-ink\)/);
    expect(compact).toMatch(/justify-content:\s*center/);
    expect(compact).toMatch(/transform:\s*translateY\(4px\)/);
    expect(compact).toMatch(/transition:\s*opacity 180ms var\(--mike-ease-standard\), transform 180ms var\(--mike-ease-standard\)/);
    expect(read("src/styles/app.css")).toMatch(/--mike-ease-standard:\s*cubic-bezier\(0\.2, 0\.8, 0\.2, 1\)/);
    expect(css).toMatch(/\.ms-header\[data-scrolled="true"\] \.mike-header-compact \{\s*opacity: 1;\s*transform: none;\s*\}/);
  });

  it("reduced motion makes the compact title and the large-title hand-over instant", () => {
    const css = read("src/styles/today-health-and-macro.css");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.mike-today-head \.mike-today-title,\s*\.ms-header \.mike-header-compact \{ transition: none; \}\s*\.ms-header \.mike-header-compact \{ transform: none; \}\s*\}/);
  });
});
