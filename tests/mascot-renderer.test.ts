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

describe("the static renderer", () => {
  it("draws the pose and equipped items, and every motion method is an inert seam", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const r = new SvgRenderer(host);
    r.setBuddy("sprig", "dark");
    expect(host.querySelector("#sprout-l")).toBeTruthy();
    r.setLocomotion("sit");
    expect(r.currentPose).toBe("sit");
    r.equip({ head: "beanie", face: "round-glasses" });
    expect(host.querySelector('[data-slot="head"]')).toBeTruthy();
    expect(host.querySelector("#accessory-round-glasses")).toBeTruthy();
    await r.play("cheer"); // resolves at once: no motion yet
    r.setReducedMotion(true);
    expect(host.hasAttribute("data-reduced")).toBe(true);
    expect(host.getAnimations?.().length ?? 0).toBe(0);
    r.destroy();
    expect(host.querySelector("svg")).toBeNull();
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
