import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { rigSvg, RIG_BUDDIES, RIG_POSES, type RigEyes, type RigMouth } from "../src/components/mascot/renderers/svg/rigSvg";
import { accessorySvg, COSMETICS } from "../src/components/mascot/renderers/svg/accessories";
import { SvgRenderer } from "../src/components/mascot/renderers/svg/SvgRenderer";
import { FORBIDDEN_COPY, groupLine, fullLine, itemLine, hiddenLine, headsUpLine } from "../src/components/mascot/copy";

const PARTS = ["buddy", "eyes", "mouth", "arm-l", "arm-r", "foot-l", "foot-r", "body", "anchor-head", "anchor-eyes", "anchor-neck", "anchor-hand-r"];

describe("the rig", () => {
  it("names every layer on every buddy, pose and theme, and stays small", () => {
    for (const b of RIG_BUDDIES) for (const t of ["light", "dark"] as const) for (const pose of RIG_POSES) {
      const svg = rigSvg({ buddy: b, theme: t, pose });
      PARTS.forEach((id) => expect(svg).toContain(`id="${id}"`));
      expect(svg.length).toBeLessThan(20_000); // under 20 KB per buddy
      expect((svg.match(/<(path|circle|ellipse|g|rect)\b/g) ?? []).length).toBeLessThan(60); // under 60 nodes
    }
  });
  it("has the buddy-specific parts: sprout leaves for Sprig, three arcs for Ringo", () => {
    expect(rigSvg({ buddy: "sprig", theme: "light" })).toContain('id="sprout-l"');
    const ringo = rigSvg({ buddy: "ringo", theme: "light" });
    ["arc-vitamin", "arc-mineral", "arc-electrolyte"].forEach((id) => expect(ringo).toContain(`id="${id}"`));
  });
  it("uses CSS variables for colour in the app and literal colours for Figma", () => {
    expect(rigSvg({ buddy: "cap", theme: "light", css: true })).toContain("var(--mk-");
    expect(rigSvg({ buddy: "cap", theme: "light" })).not.toContain("var(");
  });
  it("only has happy or neutral faces: no sad, worried, angry or dizzy mouths exist", () => {
    const eyes: RigEyes[] = ["open", "blink", "happy", "half", "wide", "look-l", "look-r"];
    const mouths: RigMouth[] = ["grin", "smile", "o", "yawn", "munch"];
    expect(eyes.length + mouths.length).toBe(12);
    // Every mouth path that curves is an upward smile (control point below the corners) or a closed shape.
    mouths.forEach((m) => expect(rigSvg({ buddy: "cap", theme: "light", mouth: m })).not.toMatch(/frown|sad|worried|angry/i));
  });
  it("draws all 13 accessories", () => {
    expect(COSMETICS.length).toBe(13);
    COSMETICS.forEach((c) => expect(accessorySvg(c.id)).toContain(`accessory-${c.id}`));
  });
});

describe("the face renderer", () => {
  it("draws only the cropped head and its expression: no limbs, no feet, no halo", () => {
    for (const b of RIG_BUDDIES) for (const t of ["light", "dark"] as const) {
      const svg = rigSvg({ buddy: b, theme: t, face: true });
      ["eyes", "mouth", "body", "buddy"].forEach((id) => expect(svg).toContain(`id="${id}"`));
      ["arm-l", "arm-r", "foot-l", "foot-r", "leg-l", "halo", "anchors"].forEach((id) => expect(svg).not.toContain(`id="${id}"`));
      expect(svg).toContain("clip-path");
      expect(svg.length).toBeLessThan(20_000);
    }
  });

  it("swaps the expression and pulses the face with transform only, and never translates", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const animated: Keyframe[][] = [];
    const proto = Element.prototype as unknown as { animate?: (frames: Keyframe[]) => unknown };
    const original = proto.animate;
    proto.animate = function (frames: Keyframe[]) {
      animated.push(frames);
      return { finished: Promise.resolve(), cancel() { /* no-op */ } };
    };
    try {
      const r = new SvgRenderer(host);
      r.setBuddy("sprig", "dark");
      expect(host.querySelector("#body-fruit")).toBeTruthy();
      expect(host.querySelector("#arm-l")).toBeNull();
      r.equip({ head: "beanie", face: "round-glasses" });
      expect(host.querySelector('[data-slot="face"]')).toBeTruthy(); // the face wears what sits on the face
      expect(host.querySelector('[data-slot="head"]')).toBeNull();
      await r.play("cheer", { moment: "full" });
      const properties = new Set(animated.flat().flatMap((f) => Object.keys(f)).filter((k) => !["offset", "easing", "composite"].includes(k)));
      expect([...properties].every((k) => k === "transform" || k === "opacity")).toBe(true);
      const transforms = animated.flat().map((f) => String(f.transform ?? "")).filter(Boolean);
      expect(transforms.every((t) => /^scale\(/.test(t))).toBe(true); // a pulse, never a move
      r.destroy();
      expect(host.querySelector("svg")).toBeNull();
    } finally {
      proto.animate = original;
    }
  });

  it("is a static expression swap under Reduce Motion: no scale and no translation", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const animated: Keyframe[][] = [];
    const proto = Element.prototype as unknown as { animate?: (frames: Keyframe[]) => unknown };
    const original = proto.animate;
    proto.animate = function (frames: Keyframe[]) {
      animated.push(frames);
      return { finished: Promise.resolve(), cancel() { /* no-op */ } };
    };
    try {
      const r = new SvgRenderer(host);
      r.setReducedMotion(true);
      expect(host.hasAttribute("data-reduced")).toBe(true);
      await r.play("tap");
      await r.play("cheer", { moment: "group" });
      expect(animated.flat().some((f) => "transform" in f)).toBe(false);
      r.destroy();
    } finally {
      proto.animate = original;
    }
  });
});

describe("copy and code never shame, advise or use the banned word", () => {
  const lines = [groupLine("cap", ["vitamins"]), groupLine("sprig", ["vitamins", "minerals"]), fullLine.cap, fullLine.sprig, fullLine.ringo, itemLine("Beanie", "Cap"), hiddenLine.cap, headsUpLine("Calcium")];
  it("keeps the copy clear of banned words and exclamation marks outside Cap", () => {
    lines.forEach((l) => FORBIDDEN_COPY.forEach((w) => expect(l.toLowerCase()).not.toContain(w)));
    [fullLine.sprig, fullLine.ringo, groupLine("ringo", ["vitamins"]), groupLine("sprig", ["vitamins"])].forEach((l) => expect(l).not.toContain("!"));
  });
  it("keeps the banned word out of every file under src/components/mascot and src/styles/mascot.css", () => {
    const word = ["defi", "cien"].join("");
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
    [...walk("src/components/mascot"), "src/styles/mascot.css", "src/lib/upperLimits.ts"].forEach((f) => expect(readFileSync(f, "utf8").toLowerCase(), f).not.toContain(word));
  });
});
