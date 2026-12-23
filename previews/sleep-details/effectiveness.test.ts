import { describe, expect, it } from "vitest";
import { sleepEffectiveness } from "./effectiveness";

const M = 60_000;

describe("sleepEffectiveness", () => {
  it("scores asleep / in bed", () => {
    expect(sleepEffectiveness(432 * M, 468 * M)).toEqual({ known: true, percent: 92, word: "Good" });
  });
  it.each([[85, "Good"], [84, "Fair"], [75, "Fair"], [74, "Low"], [0, "Low"], [100, "Good"]])("%i%% is %s", (p, word) => {
    expect(sleepEffectiveness(p * M, 100 * M)).toEqual({ known: true, percent: p, word });
  });
  it("uses the rounded percent for the word", () => {
    expect(sleepEffectiveness(846, 1000)).toEqual({ known: true, percent: 85, word: "Good" });
  });
  it.each([[null], [undefined], [0], [Number.NaN]])("is unknown when in-bed time is %s", (inBed) => {
    expect(sleepEffectiveness(400 * M, inBed)).toEqual({ known: false });
  });
  it("is unknown when asleep exceeds in bed", () => {
    expect(sleepEffectiveness(500 * M, 400 * M)).toEqual({ known: false });
  });
});
