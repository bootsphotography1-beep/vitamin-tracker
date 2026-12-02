import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Mike reward motion", () => {
  it("uses the Mike palette for reward accents and no broad transitions", () => {
    const styles = readFileSync(resolve("src/styles/app.css"), "utf8");
    expect(styles).not.toMatch(/#(?:7c3aed|8b5cf6|a855f7|c084fc)\b|:\s*(?:purple|violet|indigo|fuchsia)\s*[;}]/i);
    expect(styles).not.toMatch(/transition:\s*(?:all|width|height|margin|box-shadow)\s/i);
  });
});
