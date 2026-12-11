import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { pickSplashFigure, splashFliesToPerch } from "../src/lib/splashFigure";

describe("who stands in the launch ring", () => {
  it("is the picked buddy for a returning user", () => {
    for (const b of ["cap", "sprig", "ringo"] as const) expect(pickSplashFigure({ buddy: b, introDone: true, showBuddy: true })).toBe(b);
  });
  it("falls back to the original M before a buddy is picked or the intro is done", () => {
    expect(pickSplashFigure({ buddy: null, introDone: false, showBuddy: true })).toBe("mark");
    expect(pickSplashFigure({ buddy: "cap", introDone: false, showBuddy: true })).toBe("mark");
  });
  it("shows the M, and no flight, when the buddy is turned off in Settings", () => {
    expect(pickSplashFigure({ buddy: "sprig", introDone: true, showBuddy: false })).toBe("mark");
    expect(splashFliesToPerch("mark")).toBe(false);
    expect(splashFliesToPerch("ringo")).toBe(true);
  });
});

describe("native launch screen and web splash agree on the v7 ground", () => {
  it("uses #FFFFFF light and #000000 dark in the colour set, the storyboard, the veil and the web fallback", () => {
    const colorset = readFileSync("native/ios/App/App/Assets.xcassets/LaunchCanvas.colorset/Contents.json", "utf8");
    expect(colorset).toMatch(/"blue" : "1.000000", "green" : "1.000000", "red" : "1.000000"/);
    expect(colorset).toMatch(/"blue" : "0.000000", "green" : "0.000000", "red" : "0.000000"/);
    expect(readFileSync("native/ios/App/App/Base.lproj/LaunchScreen.storyboard", "utf8")).toMatch(/<namedColor name="LaunchCanvas">\s*<color red="1" green="1" blue="1"/);
    const swift = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
    expect(swift).toMatch(/UIColor\(red: 0, green: 0, blue: 0, alpha: 1\)/);
    expect(swift).not.toMatch(/244\.0 \/ 255/);
    expect(readFileSync("src/styles/cold-start-splash.css", "utf8")).toMatch(/background: var\(--mike-canvas, #FFFFFF\)/);
    expect(readFileSync("index.html", "utf8")).toMatch(/background: #FFFFFF/);
  });
  it("keeps the first web frame the original M: the buddy layer is invisible until the swap", () => {
    expect(readFileSync("src/styles/cold-start-splash.css", "utf8")).toMatch(/\.cold-start-splash__buddy \{[^}]*opacity: 0;/);
  });
});
