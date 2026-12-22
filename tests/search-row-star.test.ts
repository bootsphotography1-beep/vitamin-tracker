import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The star sat on the calorie ring while the keyboard was up (owner, build 173): it floated over the row, and only a
 * padding value, which the keyboard-focused layout replaced, kept room for it. Star, bin and row are columns now. */
const css = readFileSync(resolve(process.cwd(), "src/styles/orbit-search.css"), "latin1").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }));
const about = (part: RegExp) => rules.filter(({ selector }) => part.test(selector));

describe("food search rows: the star beside the ring", () => {
  it("lays the row, bin and star out on one line", () => {
    const wrap = about(/\.orb-group-card \.search-result-wrap\.orb-result-wrap$/)[0]!;
    expect(wrap.body).toMatch(/display:\s*flex/);
  });

  it("never floats the star or the bin over the row", () => {
    const targets = about(/\.food-(star|delete)/);
    expect(targets.some(({ body }) => /position:\s*static/.test(body) && /width:\s*44px/.test(body) && /height:\s*44px/.test(body))).toBe(true);
    for (const { selector, body } of targets) expect(body, selector).not.toMatch(/position:\s*absolute/);
  });
});
