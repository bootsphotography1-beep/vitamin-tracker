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
