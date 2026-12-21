import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MikePillMark } from "../src/components/v7/MikePillMark";
import { splitMark } from "../src/lib/mikeMarkLayers";
import { MikeMascot } from "../src/components/motion/MikeMascot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const raw = readFileSync(join(__dirname, "../src/assets/mike-mark.svg"), "utf8");
const shapes = (markup: string) => Array.from(markup.matchAll(/ d="([^"]+)"/g), (m) => m[1]);

describe("Mike's mark, split for the splash", () => {
  it("splits into the body, the leaves and the face, and refuses any other file", () => {
    const layers = splitMark(raw)!;
    expect(shapes(layers.body)).toHaveLength(1);
    expect(shapes(layers.leaf)).toHaveLength(3);
    expect(shapes(layers.face)).toHaveLength(6);
    expect(splitMark("<svg/>")).toBeNull();
  });

  it("is the same art as the in-app mark", () => {
    expect(shapes(renderToStaticMarkup(<MikePillMark />))).toEqual(shapes(raw));
  });
});

/**
 * Fin, Dec 12: "His eyes are currently white in dark mode with no glasses or pupil, be sure to fix that." The fault was in
 * Figma's "Original M (dark)" (glasses, pupils and mouth recoloured to the limb mint #DDF7E6); the app already drew them in
 * ink. These lock the app art so a dark override can never do the same here.
 */
describe("The M keeps its glasses and pupils in dark mode", () => {
  it("draws glasses frames and pupils in ink #102B3F, not the dark limb mint", () => {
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
});
