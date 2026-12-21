import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MikePillMark } from "../src/components/v7/MikePillMark";
import { splitMark } from "../src/lib/mikeMarkLayers";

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

/** Fin, Dec 21 2026: "change the logo everywhere to be sprig not the M logo". */
describe("The logo is Sprig everywhere", () => {
  const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
  const bodyPath = shapes(raw)[0];

  it("draws Sprig in the repo icon, the landing page, its 3D scene and the agent sign-in pages", () => {
    for (const file of [
      "assets/icon.svg",
      "landing/assets/brand/mike-3d.svg",
      "landing/index.html",
      "landing/story3d.js",
      "services/mike-mcp/src/ui/html.ts",
      "services/mike-mcp/public/index.html",
    ]) {
      expect(read(file), file).toContain(bodyPath);
      // The old M's silhouette.
      expect(read(file), file).not.toContain("M144 357 V215");
    }
  });

  it("uses the app icon itself for the landing page, the web and the watch", () => {
    const bytes = (path: string) => readFileSync(join(__dirname, "..", path));
    const icon = bytes("native/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png");
    expect(bytes("landing/assets/brand/mike-mark.png").equals(icon)).toBe(true);
    expect(bytes("native/ios/App/MikeWatch/Assets.xcassets/AppIcon.appiconset/Mike.png").equals(icon)).toBe(true);
  });
});
