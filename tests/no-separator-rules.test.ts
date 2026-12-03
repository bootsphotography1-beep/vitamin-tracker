import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Divider-free UI guard (HANDOFF §2, 2026-12-03): nothing in the app may draw
 * a 1 px divider, hairline or outline from the `--mike-rule` token. Space (30 pt
 * between sections, 12 pt between rows) and soft surface fills separate things
 * instead. The token itself may still be *defined* in `:root`, but no rule may
 * read it for separation, and `.mike-rule` may only stay as a hidden element.
 * The TrendChart's dashed horizontal grid is part of its SVG data plot.
 */

const STYLES_DIR = resolve(process.cwd(), "src/styles");

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

interface Violation {
  file: string;
  line: number;
  text: string;
}

/** Only the grid stroke can use the rule token. */
function ruleTokenUses(file: string, css: string): Violation[] {
  const out: Violation[] = [];
  const clean = stripComments(css);
  const rules = file === "charts.css"
    ? clean.replace(/(\.mike-trend__grid\s*\{\s*)(stroke:\s*var\(--mike-rule\);)/, (_, selector, stroke) =>
      selector + " ".repeat(stroke.length))
    : clean;
  rules
    .split("\n")
    .forEach((text, i) => {
      if (/var\(\s*--mike-rule\b/.test(text)) out.push({ file, line: i + 1, text: text.trim() });
    });
  return out;
}

/** Any rule whose selector mentions `.mike-rule` must be display:none only. */
function mikeRuleDividerStyling(file: string, css: string): Violation[] {
  const out: Violation[] = [];
  const clean = stripComments(css);
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = rule.exec(clean))) {
    const [, selector, body] = m;
    if (!/\.mike-rule\b/.test(selector)) continue;
    const decls = body
      .split(";")
      .map((d) => d.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const onlyHidden = decls.length > 0 && decls.every((d) => /^display:\s*none$/.test(d));
    if (!onlyHidden) {
      const line = clean.slice(0, m.index + m[0].indexOf("{")).split("\n").length;
      out.push({ file, line, text: `${selector.trim()} { ${decls.join("; ")} }` });
    }
  }
  return out;
}

const files = readdirSync(STYLES_DIR)
  .filter((f) => f.endsWith(".css"))
  .sort();

describe("divider-free stylesheets", () => {
  it("finds the stylesheets to scan", () => {
    expect(files).toEqual(expect.arrayContaining(["app.css", "getting-started.css", "guidance.css", "help-guides.css"]));
  });

  for (const file of files) {
    const css = readFileSync(join(STYLES_DIR, file), "utf8");

    it(`${file}: no divider reads var(--mike-rule)`, () => {
      expect(ruleTokenUses(file, css)).toEqual([]);
    });

    it(`${file}: .mike-rule is never styled as a divider`, () => {
      expect(mikeRuleDividerStyling(file, css)).toEqual([]);
    });
  }

  it("keeps --mike-rule defined as a token", () => {
    const app = readFileSync(join(STYLES_DIR, "app.css"), "utf8");
    expect(stripComments(app)).toMatch(/--mike-rule:\s*#/);
  });

  it("keeps the focus rings", () => {
    const app = readFileSync(join(STYLES_DIR, "app.css"), "utf8");
    expect(app).toMatch(/:focus-visible/);
    expect(app).toMatch(/outline:\s*2px solid/);
  });
});
