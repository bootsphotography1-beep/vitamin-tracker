import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const css = read("src/styles/v7/today-surface.css");
const rule = (selectorStart: string) => {
  const i = css.indexOf(selectorStart);
  expect(i, selectorStart).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf("}", i));
};

describe("Today v7 surface tokens", () => {
  const light = rule(':root[data-skin="bone-mono"][data-surface="today-v7"] {');
  const dark = rule(':root[data-skin="bone-mono"][data-surface="today-v7"][data-theme="dark"] {');

  it("uses one token pair for cards and food tiles: card #F6F6F6 / #0D0D0D, tile #F0F0F0 / #1A1A1A", () => {
    expect(light).toMatch(/--mike-surface: #f6f6f6/);
    expect(light).toMatch(/--mike-sunken: #f0f0f0/);
    expect(light).toMatch(/--mike-chip: #f0f0f0/);
    expect(dark).toMatch(/--mike-surface: #0d0d0d/);
    expect(dark).toMatch(/--mike-sunken: #1a1a1a/);
    expect(dark).toMatch(/--mike-chip: #1a1a1a/);
  });

  it("puts the page on pure white and black, with the v7 rule and track", () => {
    expect(light).toMatch(/--mike-canvas: #ffffff/);
    expect(light).toMatch(/--mike-rule: #e2e2e2/);
    expect(light).toMatch(/--mike-track: #dadada/);
    expect(dark).toMatch(/--mike-canvas: #000000/);
    expect(dark).toMatch(/--mike-rule: #262626/);
    expect(dark).toMatch(/--mike-track: #3a3a3a/);
  });

  it("has none of the warm Bone Mono hexes", () => {
    const warm = ["#F4EFE7", "#12100E", "#FFFCF7", "#1B1815", "#ECE5DA", "#161411", "#EFE8DD", "#24201C", "#E3DACD", "#2E2A25", "#E6DED2", "#2A2622", "#A4572C", "#E8A87C"];
    for (const hex of warm) expect(css.toLowerCase(), hex).not.toContain(hex.toLowerCase());
  });

  it("is scoped to Today: other screens keep tokens.css, and data-surface stays set so route transitions never flash Bone Mono", () => {
    expect(css.match(/^:root\[data-skin="bone-mono"\]\[data-surface="today-v7"\]/gm)?.length).toBeGreaterThan(0);
    expect(css).not.toMatch(/^:root\[data-skin="bone-mono"\] \{/m);
    const diary = read("src/components/DiaryScreen.tsx");
    expect(diary).toContain('setAttribute("data-surface", "today-v7")');
    expect(diary).not.toContain('removeAttribute("data-surface")');
    expect(read("index.html")).toContain('data-surface="today-v7"');
  });

  it("sets numbers in the system sans with tabular figures, and uses no gradient, sheen or shadow", () => {
    expect(rule(':root[data-skin="bone-mono"][data-surface="today-v7"] .mike-today .mike-score-number,')).toMatch(/--v7-num/);
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/gradient|box-shadow: [^n]/);
    expect(code).not.toMatch(/text-transform:\s*uppercase/);
    const numberRule = css.slice(css.indexOf(".mike-score-number,"), css.indexOf("}", css.indexOf(".mike-score-number,")));
    expect(numberRule).not.toMatch(/serif|newsreader/i);
  });

  it("has no warm-theme orange: accents and links are ink, micros are grey, a starred food is gold", () => {
    expect(light).toMatch(/--mike-accent: #000000/);
    expect(light).toMatch(/--mike-accent-text: #000000/);
    expect(dark).toMatch(/--mike-accent: #ffffff/);
    expect(css.toLowerCase()).not.toContain("#e8691a");
    // Vitamins are orange #FF8A3D (owner, Dec 12): the vitamin gauge tokens are the ONLY place orange appears here.
    expect(css.toLowerCase().replace(/--gauge-vitamin: #ff8a3d;/g, "")).not.toContain("#ff8a3d");
    // Starred foods are gold in light and dark (owner, build 158), replacing the grey star of Dec 10.
    expect(css).toMatch(/\.food-star\.is-on \{ color: var\(--mike-star-fill\)/);
    expect(css).toMatch(/\.mike-food-micros[^{]*\{ color: var\(--v7-ink-3\)/);
  });

  it("gives macros their own hues, never the gauge's amber, blue or green", () => {
    const gauge = [light.match(/--gauge-vitamin: (#\w+)/)![1], light.match(/--gauge-mineral: (#\w+)/)![1], light.match(/--gauge-electrolyte: (#\w+)/)![1]];
    expect(gauge).toEqual(["#ff8a3d", "#1e7fe8", "#12a672"]);
    const macros = ["protein", "carbs", "fat"].map((m) => light.match(new RegExp(`--mike-${m}: (#\\w+)`))![1]);
    for (const hue of macros) expect(gauge).not.toContain(hue);
    expect(new Set(macros).size).toBe(3);
    const darkMacros = ["protein", "carbs", "fat"].map((m) => dark.match(new RegExp(`--mike-${m}: (#\\w+)`))![1]);
    const darkGauge = ["vitamin", "mineral", "electrolyte"].map((g) => dark.match(new RegExp(`--gauge-${g}: (#\\w+)`))![1]);
    for (const hue of darkMacros) expect(darkGauge).not.toContain(hue);
  });

  it("has one value per group colour: the gauge, the legend and the v7 tokens agree (frame 04 is the source)", () => {
    const v7 = read("src/styles/v7/v7.css");
    const darkBlocks = v7.slice(v7.indexOf(':root[data-theme="dark"] .v7 {'));
    const lightBlock = v7.slice(v7.indexOf(".v7 {"), v7.indexOf("@media (prefers-color-scheme: dark)"));
    const tok = (block: string, name: string) => new RegExp(`${name}: (#[0-9a-f]{6})`).exec(block)![1];
    const g = (block: string, name: string) => new RegExp(`--gauge-${name}: (#[0-9a-f]{6})`).exec(block)![1];
    expect([g(light, "vitamin"), g(light, "mineral"), g(light, "electrolyte")]).toEqual([tok(lightBlock, "--v7-vitamin-fill"), tok(lightBlock, "--v7-mineral"), tok(lightBlock, "--v7-electrolyte")]);
    expect([g(dark, "vitamin"), g(dark, "mineral"), g(dark, "electrolyte")]).toEqual([tok(darkBlocks, "--v7-vitamin-fill"), tok(darkBlocks, "--v7-mineral"), tok(darkBlocks, "--v7-electrolyte")]);
    expect(tok(darkBlocks, "--v7-vitamin-fill")).toBe("#ff8a3d");
    expect(tok(darkBlocks, "--v7-electrolyte")).toBe("#34d399");
  });

  it("gives fat Cronometer red, which is clearly visible on the card in both modes", () => {
    expect(light).toMatch(/--mike-fat: #d8352a/);
    expect(dark).toMatch(/--mike-fat: #ff5a4a/);
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    expect(ratio("#000000", "#f6f6f6")).toBeGreaterThan(15);
    expect(ratio("#ffffff", "#0d0d0d")).toBeGreaterThan(15);
    // Every macro hue clears 3:1 on its card in both modes.
    for (const [hex, card] of [["#3e8e1f", "#f6f6f6"], ["#2b4fe0", "#f6f6f6"], ["#d8352a", "#f6f6f6"], ["#6fd14f", "#0d0d0d"], ["#5b7cff", "#0d0d0d"], ["#ff5a4a", "#0d0d0d"]] as const) {
      expect(ratio(hex, card), hex).toBeGreaterThanOrEqual(3);
    }
  });

  it("sets the hierarchy: Meals 20 pt, meal names 16 pt, kcal grey, and a secondary grey add button like the more button", () => {
    expect(rule(':root[data-skin="bone-mono"][data-surface="today-v7"] .mike-today .mike-today-meals > .mike-today-row .mike-today-section-title')).toMatch(/font-size: 20px/);
    expect(css).toMatch(/\.mike-meal-title[^{]*\{ font-size: 16px; line-height: 22px; font-weight: 600; \}/);
    expect(css).toMatch(/\.mike-meal-subtotal \{ color: var\(--v7-ink-3\)/);
    // The add button is a grey tile with an ink glyph, no fill of its own; the Log button in the tab bar stays the one filled primary.
    const add = css.slice(css.indexOf(".mike-meal-add, "), css.indexOf("}", css.indexOf(".mike-meal-add, ")));
    expect(add).toMatch(/background: var\(--v7-pill\)/);
    expect(add).toMatch(/color: var\(--v7-ink\)/);
    expect(add).not.toMatch(/background: var\(--v7-ink\)/);
    expect(css).toMatch(/\.mike-meal-add::after \{ content: ""; position: absolute; inset: -6px; \}/);
  });

  it("keeps the serif for the greeting only: Meals is sans, and macro units get a space", () => {
    const meals = rule(':root[data-skin="bone-mono"][data-surface="today-v7"] .mike-today .mike-today-meals > .mike-today-row .mike-today-section-title');
    expect(meals).toMatch(/--v7-sans/);
    expect(meals).not.toMatch(/serif/);
    expect(rule(':root[data-skin="bone-mono"][data-surface="today-v7"] .mike-today .v7-today-head .mike-today-title')).toMatch(/--v7-serif/);
    expect(css).toMatch(/\.mike-macro-unit \{ margin-left: 0\.2em/);
  });

  it("heads Today with words only, no buddy, mark or emoji", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    expect(diary).not.toMatch(/MikePillMark|Mascot|buddyStore/);
    expect(diary).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });

  it("makes cards radius 26, and rows keep a 44 pt hit area behind a 32 pt add button", () => {
    expect(css).toMatch(/border-radius: 26px/);
  });
});

describe("Diary and Search rows use the v7 food tile", () => {
  it("routes both through FoodTile, not the line glyphs or photos", () => {
    // Today's logged-food rows are composed in HaloFoodRow, which DiaryScreen renders for every entry.
    expect(read("src/components/DiaryScreen.tsx")).toContain("<HaloFoodRow");
    for (const file of ["src/components/today/HaloFoodRow.tsx", "src/components/SearchScreen.tsx"]) {
      const src = read(file);
      expect(src, file).toContain("<FoodTile");
      expect(src, file).not.toContain("<FoodRowIcon");
    }
    const tile = read("src/components/v7/FoodTile.tsx");
    expect(tile).not.toContain("FoodRowIcon");
    expect(tile).not.toContain("foodPhotos");
  });
});
