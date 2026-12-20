import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import {
  BANNED_COACH_WORDS,
  COACH_COPY,
  COACH_LOCKED_COPY,
  COACH_SUGGESTION_REASON_COPY,
  COACH_SUGGESTION_SOURCE,
} from "../src/lib/coach/copy";
import { DEFAULT_INCREMENTS, DEFAULT_REP_RANGES, MEAL_SUGGESTION_RULES, PLATEAU_RULES } from "../src/lib/coach/rules";
import { COACH_FREE_DAILY_LIMIT, COACH_PREMIUM_CAPABILITIES, FREE_TRAIN_CAPABILITIES } from "../src/lib/coach/tiers";

const ROOT = join(__dirname, "..");
const COACH_DIR = join(ROOT, "src", "lib", "coach");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return [".ts", ".tsx"].includes(extname(path)) ? [path] : [];
  });
}

describe("Coach mode", () => {
  it("keeps training, the proxy boundary and AI drafts out of analytics and sync", () => {
    const files = [COACH_DIR, join(ROOT,"src/lib/train"), join(ROOT,"src/components/train"), join(ROOT,"services/coach")].flatMap(sourceFiles);
    for (const file of files) {
      const code = readFileSync(file, "utf8");
      expect(code, file).not.toMatch(/from\s+["'][^"']*(posthog|analytics|accountSync|supabase|superwall)["']|\b(trackEvent|setSuperwallUserAttributes|captureEvent)\(/i);
      if (!file.endsWith("haiku.ts")) expect(code, file).not.toMatch(/\b(fetch|sendBeacon|XMLHttpRequest)\s*\(/);
    }
    const coachScreens = readFileSync(join(ROOT,"src/components/train/CoachScreens.tsx"),"utf8");
    expect(coachScreens).not.toMatch(/from\s+["'][^"']*(llmGateway|coach\/haiku)["']/);
  });

  it("keeps Coach copy free of banned words and all-caps", () => {
    const lines: [string, string][] = [
      ...Object.entries(COACH_COPY),
      ...Object.entries(COACH_SUGGESTION_REASON_COPY),
      ...Object.entries(COACH_LOCKED_COPY),
      ["source", COACH_SUGGESTION_SOURCE],
    ];
    for (const [kind, line] of lines) {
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

  it("keeps tracking free and Coach premium, with safety always free", () => {
    const overlap = FREE_TRAIN_CAPABILITIES.filter((c) => COACH_PREMIUM_CAPABILITIES.includes(c));
    expect(overlap).toEqual([]);
    expect(FREE_TRAIN_CAPABILITIES).toContain("pain-swap");
    expect(FREE_TRAIN_CAPABILITIES).toContain("programs");
    expect(FREE_TRAIN_CAPABILITIES).toContain("session-logger");
    expect(COACH_PREMIUM_CAPABILITIES).toContain("protein-floor");
    expect(COACH_PREMIUM_CAPABILITIES).toContain("meal-suggestions");
    expect(COACH_FREE_DAILY_LIMIT).toBe(0);
  });

  it("keeps meal suggestions sparse and never on an exhausted energy target", () => {
    expect(MEAL_SUGGESTION_RULES.maxPerMeal).toBe(1);
    expect(MEAL_SUGGESTION_RULES.maxPerDay).toBeLessThanOrEqual(4);
    expect(MEAL_SUGGESTION_RULES.minRemainingKcal).toBeGreaterThan(0);
    expect(MEAL_SUGGESTION_RULES.dismissDays).toBeGreaterThanOrEqual(1);
  });
});
