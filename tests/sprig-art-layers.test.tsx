import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { splitSprigArt, SPRIG_BODY, SPRIG_GRID } from "../src/lib/sprigArtLayers";
import { sprigArtLayers, sprigCoreArt } from "../src/components/v7/sprigCoreArt";
import { MikeMascot } from "../src/components/motion/MikeMascot";
import { rigSvg } from "../src/components/mascot/renderers/svg/rigSvg";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = (name: string) => readFileSync(join(__dirname, "../src/assets/v7/buddies", name), "utf8");
const ids = (markup: string) => Array.from(markup.matchAll(/\bid="([^"]+)"/g), (m) => m[1]);

describe("Sprig's card art, split for the splash morph", () => {
  it.each(["sprig-light.svg", "sprig-dark.svg"])("%s splits into body, leaf, face, limbs and sparkles", (file) => {
    const layers = splitSprigArt(asset(file))!;
    expect(layers).not.toBeNull();
    expect(ids(layers.parts.body)).toEqual(["Vector_7"]);
    expect(ids(layers.parts.leaf)).toEqual(["Vector_8", "Vector_9", "Vector_10"]);
    expect(ids(layers.parts.face)).toEqual(["Vector_11", "Vector_12", "Vector_13", "Vector_14", "Vector_15", "Vector_16"]);
    expect(ids(layers.parts.limbs)).toEqual(["Vector", "Vector_2", "Vector_3", "Vector_4", "Vector_5", "Vector_6"]);
    expect(ids(layers.parts.sparkles)).toEqual(["Vector_17", "Vector_18"]);
    // The body the morph lands is the ellipse the geometry constants describe.
    expect(layers.parts.body).toContain('fill="#34D399"');
    expect(layers.parts.body).toContain(`M${SPRIG_BODY.cx} ${(SPRIG_BODY.cy + SPRIG_BODY.h / 2).toFixed(3)}`);
    // The core art (what shows under the limb fade) is the art minus limbs and sparkles, on the same grid.
    expect(layers.coreSvg).toContain(`viewBox="0 0 ${SPRIG_GRID} ${SPRIG_GRID}"`);
    expect(ids(layers.coreSvg)).toEqual([...ids(layers.parts.body), ...ids(layers.parts.leaf), ...ids(layers.parts.face)]);
  });

  it("refuses an export it was not written for (the splash then crossfades)", () => {
    expect(splitSprigArt(asset("cap-light.svg"))).toBeNull();
    expect(splitSprigArt("<svg/>")).toBeNull();
  });

  it("serves the core art as image URLs for light and dark", () => {
    const core = sprigCoreArt()!;
    expect(core.light.startsWith("data:image/svg+xml,")).toBe(true);
    expect(core.dark.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(core.dark)).not.toContain('id="Vector_5"');
    expect(sprigArtLayers().dark).not.toBeNull();
  });
});

/**
 * Fin, Dec 12: "His eyes are currently white in dark mode with no glasses or pupil, be sure to fix that." The fault was in
 * Figma's "Original M (dark)" (glasses, pupils and mouth recoloured to the limb mint #DDF7E6); the app already drew them in
 * ink. These lock the app art so a dark override can never do the same here.
 */
describe("Sprig and the M keep their glasses and pupils in dark mode", () => {
  it("dark Sprig art draws his eyes, mouth and tongue exactly as light does: ink eyes, never white", () => {
    const light = splitSprigArt(asset("sprig-light.svg"))!;
    const dark = splitSprigArt(asset("sprig-dark.svg"))!;
    expect(dark.parts.face).toBe(light.parts.face);
    const eyes = dark.parts.face.match(/<path id="Vector_1[12]"[^>]*>/g)!;
    expect(eyes).toHaveLength(2);
    for (const eye of eyes) {
      expect(eye).toContain('stroke="#1A1A1A"');
      expect(eye).not.toMatch(/(?:stroke|fill)="(?:white|#fff|#ffffff)"/i);
    }
  });

  it("the splash M draws glasses frames and pupils in ink #102B3F, not the dark limb mint", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<MikeMascot size={104} pose="smile" variant="stage" />));
    try {
      const glasses = host.querySelector('[data-mike-part="glasses"]')!;
      const strokes = Array.from(glasses.querySelectorAll("[stroke]"), (el) => el.getAttribute("stroke"));
      expect(strokes.length).toBeGreaterThan(0);
      expect(new Set(strokes)).toEqual(new Set(["#102B3F"]));
      const lensFill = glasses.querySelector("g[fill]")!.getAttribute("fill");
      expect(lensFill).toBe("#FFFDF2");
      const eyes = host.querySelector('[data-mike-part="eyes"]')!;
      const fills = Array.from(eyes.querySelectorAll("path"), (el) => el.getAttribute("fill"));
      // two ink pupils, each with a small catch-light
      expect(fills.filter((f) => f === "#102B3F")).toHaveLength(2);
      const mouth = host.querySelector('[data-mike-part="mouth"] path')!;
      expect(mouth.getAttribute("fill")).toBe("#102B3F");
      // only limbs use the dark-mode mint variable
      expect(glasses.outerHTML).not.toContain("--mike-mascot-limb");
      expect(eyes.outerHTML).not.toContain("--mike-mascot-limb");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("no stylesheet recolours or hides the mascot's glasses, eyes, pupils or mouth", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith(".css")) files.push(path);
      }
    };
    walk(join(__dirname, "../src/styles"));
    expect(files.length).toBeGreaterThan(10);
    const part = /(\.mike-glasses|\.mike-eyes|\[data-mike-part="(?:glasses|eyes|mouth)"\]|\[data-pupil\]|#eyes)[^{]*\{([^}]*)\}/g;
    const offenders: string[] = [];
    for (const file of files) {
      const css = readFileSync(file, "utf8");
      for (const match of css.matchAll(part)) {
        if (/(^|;|\s)(fill|stroke|color|display\s*:\s*none|visibility\s*:\s*hidden|filter)\s*:/.test(match[2])) {
          offenders.push(`${file.split("/src/")[1]}: ${match[0].slice(0, 120)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the rig's dark Sprig (Today's face) keeps white eyes with ink pupils", () => {
    const svg = rigSvg({ buddy: "sprig", theme: "dark", css: true, face: true });
    const eyes = svg.match(/<g id="eyes">(.*?)<\/g>/)![1];
    expect(eyes.match(/data-pupil="" cx="[^"]+" cy="[^"]+" r="2\.5" fill="#1A1A1A"/g)).toHaveLength(2);
  });
});

describe("the intro's side of the hand-off", () => {
  const intro = readFileSync(join(__dirname, "../src/styles/v7/intro.css"), "utf8");
  const splash = readFileSync(join(__dirname, "../src/styles/cold-start-splash.css"), "utf8");

  it("lands Sprig at the selected card art's own scale, so the preselect adds no second pop", async () => {
    const { SELECTED_ART_SCALE } = await import("../src/components/ColdStartSplash");
    expect(intro).toContain(`.v7-buddy-card[aria-checked="true"] .v7-art { transform: scale(${SELECTED_ART_SCALE}); }`);
    expect(intro).toMatch(/html\[data-sprig-morph\] \.v7-intro \.v7-buddy-card\[data-buddy="sprig"\] \.v7-art \{ transition: none; \}/);
  });

  it("hides the card's Sprig while the splash owns him, then fades only his limbs in: 140 ms ease-out, opacity only", () => {
    expect(intro).toContain('html[data-sprig-morph="owned"] .v7-intro .v7-buddy-card[data-buddy="sprig"] .v7-art img { visibility: hidden; }');
    expect(intro).toMatch(/\.v7-art-full \{\s*animation: v7-sprig-limbs-in 140ms cubic-bezier\(0, 0, 0\.58, 1\) both;/);
    expect(intro).toContain("@keyframes v7-sprig-limbs-in { from { opacity: 0; } }");
  });

  it("the morph's CSS animates only transform and opacity (the splash rule)", () => {
    const morph = splash.slice(splash.indexOf("---- First run with the buddy intro showing"), splash.indexOf("---- Reduce Motion"));
    expect(morph.length).toBeGreaterThan(500);
    for (const m of morph.matchAll(/transition:\s*([^;]+);/g)) {
      for (const part of m[1].split(/,(?![^(]*\))/)) {
        const prop = part.trim().split(/\s+/)[0];
        expect(["opacity", "transform", "none"]).toContain(prop);
      }
    }
    expect(morph).not.toMatch(/\bfilter\s*:/);
  });
});
