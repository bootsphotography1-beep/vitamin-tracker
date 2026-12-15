import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { BANNED_COACH_WORDS, COACH_COPY } from "../src/lib/coach/copy";
import { DEFAULT_INCREMENTS, DEFAULT_REP_RANGES, PLATEAU_RULES } from "../src/lib/coach/rules";

/* Coach mode is a scaffold (docs/coach-mode/SPEC.md). Until Fin approves the Figma pass, nothing in
 * the app may import it, so app behaviour and UI cannot change. These checks also hold the copy rules. */

const ROOT = join(__dirname, "..");
const COACH_DIR = join(ROOT, "src", "lib", "coach");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return [".ts", ".tsx"].includes(extname(path)) ? [path] : [];
  });
}

describe("Coach mode scaffold", () => {
  it("is not imported by any app module yet", () => {
    const importers = sourceFiles(join(ROOT, "src"))
      .filter((file) => !file.startsWith(COACH_DIR))
      .filter((file) => /from\s+["'][^"']*\/coach(\/[^"']*)?["']/.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));
    expect(importers).toEqual([]);
  });

  it("keeps Coach copy free of banned words and all-caps", () => {
    for (const [kind, line] of Object.entries(COACH_COPY)) {
      for (const word of BANNED_COACH_WORDS) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(line), `${kind}: "${word}"`).toBe(false);
      }
      const withoutPlaceholders = line.replace(/\{[^}]+\}/g, "");
      expect(/\b[A-Z]{3,}\b/.test(withoutPlaceholders), `${kind}: all-caps word`).toBe(false);
    }
  });

  it("defaults to heavy rep ranges and sane thresholds", () => {
    for (const range of Object.values(DEFAULT_REP_RANGES)) {
      expect(range.min).toBeGreaterThan(0);
      expect(range.max).toBeGreaterThanOrEqual(range.min);
      expect(range.max).toBeLessThanOrEqual(15);
    }
    expect(DEFAULT_REP_RANGES.main.max).toBeLessThanOrEqual(8);
    expect(PLATEAU_RULES.plateauExposures).toBeGreaterThan(PLATEAU_RULES.stallExposures);
    expect(PLATEAU_RULES.minExposures).toBeGreaterThanOrEqual(PLATEAU_RULES.stallExposures);
    expect(DEFAULT_INCREMENTS.kg.barbellLower).toBeGreaterThan(DEFAULT_INCREMENTS.kg.barbellUpper);
  });
});
