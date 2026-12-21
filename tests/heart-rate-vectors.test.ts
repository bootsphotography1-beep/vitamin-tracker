import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exactRestTrueEnds, generateVectors, runCase } from "../scripts/heart-rate-vectors.mjs";

/**
 * Shared detector vectors (tests/fixtures/heart-rate-vectors.json) replayed
 * through the TypeScript detector. The same file drives the Swift port
 * (native/ios/HeartRateTests/DetectorVectors.swift), so both detectors must
 * produce identical events on identical samples.
 */
const committed = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/heart-rate-vectors.json"), "utf8"));

describe("heart-rate detector vectors", () => {
  it("generator output equals the committed fixture", () => {
    expect(JSON.parse(JSON.stringify(generateVectors()))).toEqual(committed);
  });

  for (const testCase of committed.cases) {
    it(`reproduces the stored events for ${testCase.name}`, () => {
      expect(runCase(testCase)).toEqual(testCase.events);
    });
  }

  // Explicit assertions, independent of the stored events: with the rest taken
  // exactly 90 s or 180 s, all four sets are logged and each set is backdated
  // to within 5 s of its true end.
  for (const name of Object.keys(exactRestTrueEnds)) {
    it(`${name} logs 4 of 4 sets, each within 5 s of the true set end`, () => {
      const testCase = committed.cases.find((c) => c.name === name);
      expect(testCase).toBeDefined();
      const sets = runCase(testCase).filter((event) => event.kind === "set");
      expect(sets).toHaveLength(4);
      const trueEnds = exactRestTrueEnds[name];
      expect(trueEnds).toHaveLength(4);
      sets.forEach((event, i) => {
        expect(Math.abs(event.at - trueEnds[i])).toBeLessThanOrEqual(5_000);
      });
    });
  }
});
