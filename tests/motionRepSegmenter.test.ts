import { describe, expect, it } from "vitest";
import type { MotionSample, SetMotionEvent } from "../src/lib/train/motion/motionTypes";
import { createRepSegmenter } from "../src/lib/train/motion/repSegmenter";

const HZ = 50;
/** Seeded, so a failure reproduces. */
function noise(seed: number, amplitude: number) {
  let s = seed;
  return () => { s = (s * 48271) % 2147483647; return (s / 2147483647 - 0.5) * 2 * amplitude; };
}
function samples(seconds: number, shape: (s: number) => Partial<MotionSample>, from = 0, seed = 7): MotionSample[] {
  const n = noise(seed, 0.04);
  return Array.from({ length: Math.round(seconds * HZ) }, (_, i) => {
    const s = i / HZ;
    const v = shape(s);
    return { t: 1_000_000 + from * 1000 + s * 1000, ax: n(), ay: n(), az: (v.az ?? 1) + n(), gx: (v.gx ?? 0) + n(), gy: n(), gz: n() };
  });
}
const still = () => ({});
const lifting = (s: number) => ({ az: 1 + 0.3 * Math.sin(2 * Math.PI * 0.5 * s) });
const run = (data: MotionSample[]) => {
  const segmenter = createRepSegmenter({ source: "apple-watch" });
  return [...segmenter.push(data), ...segmenter.flush()];
};
const ends = (events: SetMotionEvent[]) => events.filter(e => e.kind === "set-end");

describe("rep segmenter", () => {
  it("counts 8 reps at 0.5 Hz through noise, then ends the set at rest", () => {
    const segmenter = createRepSegmenter({ source: "apple-watch" });
    const events = segmenter.push([...samples(16, lifting), ...samples(8, still, 16, 11)]);
    expect(events[0].kind).toBe("set-start");
    expect(events.filter(e => e.kind === "rep").map(e => e.reps)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(ends(events)).toHaveLength(1);
    expect(ends(events)[0]).toMatchObject({ reps: 8, source: "apple-watch" });
    expect(ends(events)[0].confidence).toBeGreaterThan(0.6);
  });

  it("counts one rep per turn of a curl seen mostly by the gyroscope", () => {
    const events = run(samples(16, s => ({ gx: 2.5 * Math.sin(2 * Math.PI * 0.5 * s) })));
    expect(ends(events).map(e => e.reps)).toEqual([8]);
  });

  it("separates two sets", () => {
    const events = run([...samples(16, lifting), ...samples(30, still, 16, 3), ...samples(10, lifting, 46, 5)]);
    expect(ends(events).map(e => e.reps)).toEqual([8, 5]);
  });

  it("reports nothing for idle noise", () => {
    expect(run(samples(60, still))).toEqual([]);
  });

  it("reports nothing for walking cadence", () => {
    expect(run(samples(30, s => ({ az: 1 + 0.5 * Math.sin(2 * Math.PI * 1.9 * s) })))).toEqual([]);
  });

  it("ignores a couple of bumps", () => {
    expect(run([...samples(4, lifting), ...samples(8, still, 4)])).toEqual([]);
  });

  it("ends an open set when sampling stops and resumes after a gap", () => {
    const events = run([...samples(10, lifting), ...samples(2, still, 60)]);
    expect(ends(events).map(e => e.reps)).toEqual([5]);
  });

  it("skips non-finite and out-of-order samples", () => {
    const data = samples(16, lifting);
    data.splice(100, 0, { ...data[99], t: data[99].t - 500 }, { ...data[99], t: data[99].t + 1, ax: NaN });
    expect(ends(run(data)).map(e => e.reps)).toEqual([8]);
  });
});
