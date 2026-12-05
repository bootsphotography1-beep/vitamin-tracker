import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("Today: Mike's tip and sleep & weight live on the score card", () => {
  it("passes them as sideways pages of the score card, not as Today sections", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    const pagesBlock = diary.slice(diary.indexOf("pages={["), diary.indexOf("onSeeAll={() => {"));
    expect(pagesBlock).toContain("<MikeTip");
    expect(pagesBlock).toContain("<BodyTiles");
    // Nowhere else on Today.
    expect(diary.split("<MikeTip").length - 1).toBe(1);
    expect(diary.split("<BodyTiles").length - 1).toBe(1);
  });

  it("the card is a native scroll-snap carousel that tab swipes ignore", () => {
    const preview = read("src/components/DiaryNutrientPreview.tsx");
    expect(preview).toMatch(/className="mike-hero-carousel"\s+data-page-swipe-ignore/);
    const css = read("src/styles/app.css");
    expect(css).toMatch(/\.mike-hero-carousel\s*\{[^}]*scroll-snap-type:\s*x mandatory/);
    expect(css).toMatch(/\.mike-hero-page\s*\{[^}]*flex:\s*0 0 100%/);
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
    expect(diary).toMatch(/const node = caloriesRef\.current \?\? heroRef\.current;/);
    expect(diary).toMatch(/closest<HTMLElement>\(".scroll-viewport"\)/);
    expect(diary).toMatch(/rootMargin: `-\$\{barHeight\}px 0px 0px 0px`/);
    expect(read("src/components/DiaryNutrientPreview.tsx")).toMatch(/aria-label="Calories and macros" ref=\{caloriesRef\}/);
  });

  it("the large title hands over to the compact one at the scroller's top edge, sliced never", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    expect(diary).toMatch(/rootMargin: `-\$\{node\.offsetHeight\}px 0px 0px 0px`/);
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
