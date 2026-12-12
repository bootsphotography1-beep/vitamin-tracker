import { describe, expect, it } from "vitest";
import {
  RING_OUTER_FRACTION,
  SPRIG_MORPH_ARC_PX,
  SPRIG_MORPH_GLIDE_MS,
  SPRIG_MORPH_LIMBS_MS,
  SPRIG_MORPH_POP_MS,
  SPRIG_MORPH_SPRING,
  SPRIG_MORPH_START_MS,
  SPRIG_MORPH_TIGHTEN_MS,
  SPRIG_MORPH_TOTAL_MS,
  buildSprigMorphTracks,
  easeStandard,
  springProgress,
  sprigBodyOnArt,
  sprigMorphStateAt,
  type SprigMorphGeometry,
} from "../src/lib/splashSprigMorph";
import { HANDOFF_RING_MS } from "../src/components/ColdStartSplash";

// The 402 x 874 phone: splash ring box 176 centred at (201, 410); Sprig's card art (56 pt slot, img at 105%).
const art = sprigBodyOnArt({ left: 34 - 1.4, top: 350, width: 58.8, height: 58.8 });
const G: SprigMorphGeometry = { ringX: 201, ringY: 410, ringBox: 176, bodyX: art.x, bodyY: art.y, bodyW: art.w, trackOpacity: 0.12 };
/** ms from t = 0 (`mike:launch-reveal`) to ms from the morph's start. */
const at = (msFromReveal: number) => sprigMorphStateAt(msFromReveal - SPRIG_MORPH_START_MS, G);

describe("splash -> Sprig morph timeline (approved Dec 12 2:42 PM)", () => {
  it("runs 240 -> 1080 ms: 350 ms glide (the Welcome hand-off's), 120 ms tighten, 370 ms pop; limbs 140 ms after", () => {
    expect(SPRIG_MORPH_START_MS).toBe(240);
    expect(SPRIG_MORPH_GLIDE_MS).toBe(HANDOFF_RING_MS);
    expect(SPRIG_MORPH_TIGHTEN_MS).toBe(120);
    expect(SPRIG_MORPH_POP_MS).toBe(370);
    expect(SPRIG_MORPH_START_MS + SPRIG_MORPH_TOTAL_MS).toBe(1080);
    expect(SPRIG_MORPH_LIMBS_MS).toBe(140);
    expect(SPRIG_MORPH_ARC_PX).toBe(40);
    expect(SPRIG_MORPH_SPRING).toEqual({ response: 0.34, dampingFraction: 0.65 });
  });

  it("lands Sprig's body where the card art draws it: centre (62, 383.8), 35.3 pt wide", () => {
    expect(art.x).toBeCloseTo(62, 1);
    expect(art.y).toBeCloseTo(383.8, 1);
    expect(art.w).toBeCloseTo(35.28, 1);
  });

  it("glides on Sprig's 40 pt arc, not a straight line, shrinking to 0.30 (50.1 pt) on arrival", () => {
    const start = at(240);
    expect([start.ringDx + 0, start.ringDy + 0, start.ringScale, start.canvas]).toEqual([0, 0, 1, 1]);
    // Half the travel is at p = 0.5, the arc's peak: 40 pt above the straight line.
    let half = 0;
    for (let ms = 240; ms <= 590; ms += 0.25) if (easeStandard((ms - 240) / 350) <= 0.5) half = ms;
    const mid = at(half);
    expect(mid.ringDy - (G.bodyY - G.ringY) * 0.5).toBeCloseTo(-SPRIG_MORPH_ARC_PX, 0);
    expect(mid.ringScale).toBeCloseTo(0.65, 2);
    expect(mid.canvas).toBeCloseTo(0.5, 2);
    const end = at(590);
    expect(end.ringDx).toBeCloseTo(G.bodyX - G.ringX, 6);
    expect(end.ringDy).toBeCloseTo(G.bodyY - G.ringY, 6);
    expect(end.ringScale).toBeCloseTo(0.3, 6);
    expect(end.ringScale * 176 * RING_OUTER_FRACTION).toBeCloseTo(50.1, 1);
    expect(end.canvas).toBe(0);
  });

  it("turns the light ring solid #1F9254 by half the glide (from its 12% track)", () => {
    expect(at(240).trackOpacity).toBeCloseTo(0.12, 6);
    let half = 0;
    for (let ms = 240; ms <= 590; ms += 0.25) if (easeStandard((ms - 240) / 350) <= 0.5) half = ms;
    expect(at(half).trackOpacity).toBeCloseTo(1, 2);
    expect(at(590).trackOpacity).toBe(1);
    expect(buildSprigMorphTracks({ ...G, trackOpacity: 1 }).track).toBeNull();
  });

  it("tightens 590 -> 710: ring and body-colour disc shrink together to 0.8 x his body and crossfade", () => {
    const a = at(590.001);
    expect(a.ringOpacity).toBeCloseTo(1, 3);
    expect(a.bodyOpacity).toBeCloseTo(0, 3);
    const mid = at(650);
    expect(mid.sprigScale * G.bodyW).toBeCloseTo(mid.ringScale * 176 * RING_OUTER_FRACTION, 6);
    const b = at(710);
    expect(b.sprigScale).toBeCloseTo(0.8, 6);
    expect(b.bodyOpacity).toBe(1);
    expect(b.ringOpacity).toBe(0);
    expect(b.faceOpacity).toBe(0);
    expect(b.leafScale).toBe(0);
  });

  it("pops once on Sprig's landing spring: peak about 1.014 near 934 ms, no second bounce, 1 at 1080", () => {
    let peak = { ms: 0, scale: 0 };
    for (let ms = 710; ms <= 1080; ms += 1) {
      const s = at(ms).sprigScale;
      if (s > peak.scale) peak = { ms, scale: s };
    }
    expect(peak.scale).toBeCloseTo(1.0136, 3);
    expect(Math.abs(peak.ms - 934)).toBeLessThanOrEqual(4);
    // after the peak it only drifts back (the dip under 1 is below 0.1%), never a second visible overshoot
    for (let ms = peak.ms + 1; ms <= 1080; ms += 1) {
      expect(at(ms).sprigScale).toBeLessThanOrEqual(peak.scale);
      expect(at(ms).sprigScale).toBeGreaterThan(0.999);
    }
    expect(at(1080).sprigScale).toBe(1);
    // spring maths: response 0.34, damping fraction 0.65 = stiffness 341.5, damping 24.0 (mass 1)
    const omega = (2 * Math.PI) / 0.34;
    expect(omega * omega).toBeCloseTo(341.5, 0);
    expect(2 * 0.65 * omega).toBeCloseTo(24.0, 1);
    expect(springProgress(0)).toBe(0);
  });

  it("drives face and leaf from the same spring, clamped: face in by ~798 ms, leaf grown by ~873 ms, neither overshoots", () => {
    const faceIn = Array.from({ length: 371 }, (_, i) => 710 + i).find((ms) => at(ms).faceOpacity >= 1)!;
    const leafIn = Array.from({ length: 371 }, (_, i) => 710 + i).find((ms) => at(ms).leafScale >= 1)!;
    expect(Math.abs(faceIn - 798)).toBeLessThanOrEqual(3);
    expect(Math.abs(leafIn - 873)).toBeLessThanOrEqual(3);
    for (let ms = 710; ms <= 1080; ms += 1) {
      expect(at(ms).faceOpacity).toBeLessThanOrEqual(1);
      expect(at(ms).leafScale).toBeLessThanOrEqual(1);
    }
    // K6 (790 ms): body ~0.91, face ~0.90, leaf ~0.54
    expect(at(790).sprigScale).toBeCloseTo(0.908, 2);
    expect(at(790).faceOpacity).toBeCloseTo(0.9, 1);
    expect(at(790).leafScale).toBeCloseTo(0.54, 1);
  });

  it("samples every layer on one clock: ring 0 -> 470 ms, Sprig 350 -> 840 ms, face and leaf from 470 ms", () => {
    const t = buildSprigMorphTracks(G);
    expect([t.ring.delay, t.ring.duration]).toEqual([0, 470]);
    expect([t.track!.delay, t.track!.duration]).toEqual([0, 350]);
    expect([t.sprig.delay, t.sprig.duration]).toEqual([350, 490]);
    expect([t.body.delay, t.body.duration]).toEqual([350, 120]);
    expect([t.face.delay, t.face.duration]).toEqual([470, 370]);
    expect([t.leaf.delay, t.leaf.duration]).toEqual([470, 370]);
    for (const track of [t.ring, t.track!, t.sprig, t.body, t.face, t.leaf]) {
      expect(track.keyframes[0].offset).toBe(0);
      expect(track.keyframes[track.keyframes.length - 1].offset).toBe(1);
      // at least one sample per 120 Hz frame
      expect(track.keyframes.length - 1).toBeGreaterThanOrEqual(Math.ceil(track.duration / (1000 / 120)));
    }
    const lastRing = t.ring.keyframes[t.ring.keyframes.length - 1];
    expect(lastRing.opacity).toBe(0);
    expect(String(lastRing.transform)).toContain(`translate3d(${Math.round((G.bodyX - G.ringX) * 100) / 100}px`);
    expect(t.sprig.keyframes[t.sprig.keyframes.length - 1].transform).toBe("scale(1)");
    expect(t.face.keyframes[t.face.keyframes.length - 1].opacity).toBe(1);
    expect(t.leaf.keyframes[t.leaf.keyframes.length - 1].transform).toBe("scale(1)");
  });
});
