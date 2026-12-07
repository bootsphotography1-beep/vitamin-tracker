import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Round 10 · phone food-log sheet only. These guards read the stylesheet text
 * because the values are pure CSS: the ring geometry and the scoped dominant
 * button must match the mockup without changing the global `.btn.btn-dominant`
 * rule or the desktop renderer.
 */

const css = readFileSync(resolve(process.cwd(), "src/styles/app.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Body of the one rule whose selector list contains the exact selector given. */
function ruleBody(selector: string): string {
  const wanted = selector.replace(/\s+/g, " ").trim();
  const found: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(css))) {
    const selectors = match[1].trim().replace(/\s+/g, " ").split(/\s*,\s*/);
    if (selectors.includes(wanted)) found.push(match[2].replace(/\s+/g, " ").trim());
  }
  expect(found, `CSS rule not found or ambiguous: ${selector}`).toHaveLength(1);
  return found[0];
}

describe("round 10 · food log sheet calorie ring", () => {
  it("is 156px with the number/unit stack on its geometric centre", () => {
    const wrap = ruleBody(".food-hero .portion-ring-wrap");
    expect(wrap).toContain("width: 156px");
    expect(wrap).toContain("height: 156px");

    const svg = ruleBody(".food-hero .portion-ring-svg");
    expect(svg).toContain("width: 100%");
    expect(svg).toContain("height: 100%");
    expect(svg).toContain("display: block");

    const center = ruleBody(".food-hero .portion-ring-center");
    expect(center).toContain("inset: 0");
    expect(center).toContain("justify-content: center");
    expect(center).toContain("gap: 3px");
    expect(center).not.toMatch(/padding|margin/);

    const value = ruleBody(".food-hero .portion-ring-center strong");
    expect(value).toContain("font-size: 24px");
    expect(value).toContain("line-height: 1");
    expect(value).toContain("font-weight: 600");

    const unit = ruleBody(".food-hero .portion-ring-center span");
    expect(unit).toContain("font-size: 12px");
    expect(unit).toContain("line-height: 1");
  });

  it("has 14px above the ring and 18px below it", () => {
    // The hero's 12px flex gap plus the donut margins: 12+2 = 14, 12+6 = 18.
    expect(ruleBody(".food-hero")).toContain("gap: 12px");
    expect(ruleBody(".food-hero-donut")).toContain("margin: 2px 0 6px");
    // The desktop renderer keeps its original stack gap.
    expect(ruleBody(".desktop-portion .food-hero .portion-ring-center")).toContain(
      "gap: 2px",
    );
  });
});

describe("round 10 · scoped dominant Add button", () => {
  it("overrides 52px / 16-20 only in the phone scopes", () => {
    const global = ruleBody(".btn.btn-dominant");
    expect(global).toContain("height: 64px");
    expect(global).toContain("font-size: 18px");

    for (const selector of [
      ".mike-add-sheet-footer .btn.btn-dominant",
      '.phone-shell[data-route="portion"] .btn.btn-dominant',
    ]) {
      const scoped = ruleBody(selector);
      expect(scoped).toContain("height: 52px");
      expect(scoped).toContain("min-height: 52px");
      expect(scoped).toContain("font-size: 16px");
      expect(scoped).toContain("line-height: 20px");
      expect(scoped).toContain("font-weight: 600");
    }
  });

  it("keeps the large-text 64px minimum and the footer's 8px inset padding", () => {
    expect(ruleBody("html[data-mike-large-text] .btn.btn-dominant")).toContain(
      "min-height: 64px",
    );
    expect(
      ruleBody('html[data-mike-large-text] .phone-shell[data-route="portion"] .btn.btn-dominant'),
    ).toContain("min-height: 64px");
    expect(ruleBody(".mike-add-sheet-footer")).toContain(
      "padding: 8px var(--space-5) calc(8px + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))",
    );
    expect(ruleBody('.phone-shell[data-route="portion"] .phone-route-footer')).toContain(
      "padding: 8px var(--space-5) calc(8px + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))",
    );
  });
});
