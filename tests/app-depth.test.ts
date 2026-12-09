import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GLASS_CHROME_SELECTOR } from "../src/lib/useGlassRefraction";

/* App depth (owner 2026-12-08): the Mike logo's gradient behind every screen, and glass that bends it.
 * These checks pin the contract of src/styles/app-depth.css: where the layer sits, that it only moves with
 * transform and opacity, that reduced motion and reduced transparency are honoured, that WebKit-hostile
 * techniques stay out, and that the glows cannot push text below WCAG AA. */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const depth = read("src/styles/app-depth.css");
const appCss = read("src/styles/app.css");
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const depthCode = stripComments(depth);

describe("depth layer", () => {
  it("is imported right after app.css, so equal-specificity rules win by order", () => {
    const main = read("src/main.tsx");
    const a = main.indexOf('import "./styles/app.css"');
    const d = main.indexOf('import "./styles/app-depth.css"');
    expect(a).toBeGreaterThan(-1);
    expect(d).toBeGreaterThan(a);
  });

  it("paints two fixed full-viewport pseudo-elements behind the app, above the canvas colour", () => {
    for (const pseudo of ["body::before", "body::after"]) {
      const rule = new RegExp(`${pseudo.replace(/:/g, "\\:")}\\s*\\{([^}]*)\\}`).exec(depthCode);
      expect(rule, pseudo).not.toBeNull();
      expect(rule![1]).toMatch(/position:\s*fixed/);
      expect(rule![1]).toMatch(/inset:\s*0/);
      expect(rule![1]).toMatch(/z-index:\s*-1/);
      expect(rule![1]).toMatch(/pointer-events:\s*none/);
    }
  });

  it("keeps the canvas colour on <html> and leaves <body> transparent, or the layer would be covered", () => {
    expect(stripComments(appCss)).toMatch(/\bhtml\s*\{\s*background:\s*var\(--color-canvas\);?\s*\}/);
    expect(stripComments(appCss)).toMatch(/\nbody\s*\{\s*background:\s*transparent;/);
  });

  it("drifts on transform and opacity only, and not at all under reduced motion", () => {
    const keyframes = /@keyframes depth-drift\s*\{([\s\S]*?)\n\}/.exec(depthCode);
    expect(keyframes).not.toBeNull();
    const props = [...keyframes![1].matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    expect(new Set(props)).toEqual(new Set(["transform", "opacity"]));
    const loop = /--depth-drift:\s*(\d+)s/.exec(depthCode);
    expect(Number(loop![1])).toBeGreaterThanOrEqual(20);
    expect(Number(loop![1])).toBeLessThanOrEqual(30);
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?body::after[\s\S]*?)\}\s*\}/.exec(depthCode);
    expect(reduced).not.toBeNull();
    expect(reduced![1]).toMatch(/animation:\s*none/);
  });

  it("never animates a filter and never leans on backdrop-filter: url(#...), which WebKit cannot run", () => {
    expect(depthCode).not.toMatch(/backdrop-filter:\s*url\(/);
    expect(depthCode).not.toMatch(/transition:[^;]*\bfilter\b/);
  });

  it("defines every glow token for light, for the OS dark scheme, and for the manual dark theme", () => {
    expect(depth).toMatch(/:root\s*\{[^}]*--depth-a-mint/);
    expect(depth).toMatch(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{[^}]*--depth-a-mint/);
    expect(depth).toMatch(/:root\[data-theme="dark"\]\s*\{[^}]*--depth-a-mint/);
  });

  it("uses the logo colours: mint #31DEB6, green #6FE998, lime #AFF36A, deep teal #0B3B33", () => {
    expect(depth).toContain("--depth-mint: 49 222 182;");
    expect(depth).toContain("--depth-green: 111 233 152;");
    expect(depth).toContain("--depth-lime: 175 243 106;");
    expect(depth).toContain("--depth-teal: 11 59 51;");
  });

  it("never reads --mike-rule (the app has no divider lines)", () => {
    expect(depthCode).not.toContain("--mike-rule");
  });
});

describe("glass", () => {
  it("honours Reduce Transparency and engines without backdrop-filter", () => {
    expect(depth).toMatch(/@media \(prefers-reduced-transparency: reduce\)/);
    expect(depth).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
  });

  it("gives every piece of aligned chrome a ::before refraction layer in the stylesheet", () => {
    for (const selector of GLASS_CHROME_SELECTOR.split(",").map((s) => s.trim())) {
      const needle = selector.startsWith(".tle-pill") ? ".tle-pill::before" : `${selector}::before`;
      expect(depthCode, selector).toContain(needle);
    }
  });

  it("keeps cards CSS-only: the card refraction layer reads no --gr-* variables", () => {
    const card = /\.mike-bento-card::after[\s\S]*?\{([^}]*)\}/.exec(depthCode);
    expect(card).not.toBeNull();
    expect(card![1]).not.toContain("--gr-");
  });
});

/* ---- contrast: the worst case the glows can produce still passes AA for the app's text tokens ---- */

type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a: RGB, b: RGB) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (fg: RGB, alpha: number, bg: RGB): RGB => fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as RGB;
const token = (block: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)![1];
const num = (block: string, name: string) => Number(new RegExp(`${name}:\\s*([0-9.]+)`).exec(block)![1]);
const MINT = [49, 222, 182] as RGB;
const GREEN = [111, 233, 152] as RGB;
const LIME = [175, 243, 106] as RGB;
const TEAL = [11, 59, 51] as RGB;

describe("contrast under the glows (WCAG AA 4.5:1)", () => {
  const light = /:root\s*\{[\s\S]*?\n\}/.exec(appCss)![0];
  const dark = /:root\[data-theme="dark"\]\s*\{[\s\S]*?\n\}/.exec(appCss)![0];

  it("light: ink, secondary and accent text keep AA on the canvas under a full-strength glow", () => {
    const canvas = hex(token(light, "--mike-canvas"));
    // (The glows sit in opposite corners, so two never stack at their centres.)
    const peaks = [
      over(MINT, num(depthCode, "--depth-a-mint"), canvas),
      over(LIME, num(depthCode, "--depth-a-lime"), canvas),
      over(GREEN, num(depthCode, "--depth-a-green"), canvas),
    ];
    for (const text of ["--mike-ink", "--mike-ink-2", "--mike-accent-text"]) {
      for (const bg of peaks) expect(contrast(hex(token(light, text)), bg), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("light: tertiary text keeps AA anywhere the glow is at most half strength", () => {
    // The centres of the glows are in the corners behind the avatar and the dock (glass, no tertiary
    // text); everything else is on the falloff. A render-level audit (every visible text run on
    // Today, Trends, Mike, You and the Add sheet, WebKit, both themes) found no run that falls
    // below AA because of the layer.
    const canvas = hex(token(light, "--mike-canvas"));
    const ink3 = hex(token(light, "--mike-ink-3"));
    for (const [rgb, a] of [
      [MINT, num(depthCode, "--depth-a-mint")],
      [LIME, num(depthCode, "--depth-a-lime")],
      [GREEN, num(depthCode, "--depth-a-green")],
    ] as Array<[RGB, number]>) {
      expect(contrast(ink3, over(rgb, a / 2, canvas))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("dark: the canvas under the glows keeps ink and secondary text at AA", () => {
    const canvas = hex(token(dark, "--mike-canvas"));
    const darkBlock = /:root\[data-theme="dark"\]\s*\{([^}]*--depth-a-mint[^}]*)\}/.exec(depth)![1];
    const peaks = [
      over(MINT, num(darkBlock, "--depth-a-mint"), canvas),
      over(GREEN, num(darkBlock, "--depth-a-lime"), canvas), // dark's second glow is green, stored in the lime slot
      over(TEAL, num(darkBlock, "--depth-a-teal"), canvas),
    ];
    for (const text of ["--mike-ink", "--mike-ink-2"]) {
      for (const bg of peaks) expect(contrast(hex(token(dark, text)), bg), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("dark: the tertiary text keeps AA wherever it can sit (the wash stays under the headroom the token allows)", () => {
    const canvas = hex(token(dark, "--mike-canvas"));
    const ink3 = hex(token(dark, "--mike-ink-3"));
    const darkBlock = /:root\[data-theme="dark"\]\s*\{([^}]*--depth-a-mint[^}]*)\}/.exec(depth)![1];
    const teal = num(darkBlock, "--depth-a-teal");
    // The static wash that reaches text rows is 6% of the teal token (see --depth-wash).
    expect(contrast(ink3, over(TEAL, teal * 0.06, canvas))).toBeGreaterThanOrEqual(4.5);
    // And the tight bands (the only strong teal) are no taller than the header / dock.
    expect(depthCode).toMatch(/ellipse 110% 72px at 50% 0%/);
    expect(depthCode).toMatch(/ellipse 110% 96px at 50% 100%/);
  });
});
