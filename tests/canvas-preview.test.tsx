import { readdirSync, readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CanvasSlot, showCanvasScreens } from "../src/components/canvas/slot";

/* The canvas preview (src/lib/canvasPreview.ts) must never change the app people use: it loads only in development and in
 * the preview build, and with nothing picked every screen draws exactly what it drew before. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const read = (path: string) => readFileSync(path, "utf8");
const list = (dir: string) => readdirSync(dir).filter(name => /\.(css|tsx?)$/.test(name)).map(name => `${dir}/${name}`);
const styles = list("src/styles/canvas");
const parts = [...list("src/components/canvas"), "src/lib/canvasPreview.ts"];

describe("canvas slot", () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => { showCanvasScreens({}); root.unmount(); });
    host.remove();
  });

  it("draws the normal screen, swaps when one is picked and comes back", () => {
    act(() => root.render(<CanvasSlot screen="train" data={{}}><p>Normal</p></CanvasSlot>));
    expect(host.innerHTML).toBe("<p>Normal</p>");
    act(() => showCanvasScreens({ train: () => <p>Picked</p> }));
    expect(host.innerHTML).toBe("<p>Picked</p>");
    act(() => showCanvasScreens({}));
    expect(host.innerHTML).toBe("<p>Normal</p>");
  });
});

describe("canvas preview stays out of the way", () => {
  it("is imported only behind the development and preview-build check", () => {
    const main = read("src/main.tsx");
    expect(main.match(/import[^;]*canvasPreview/g)).toHaveLength(1);
    expect(main).toMatch(/if \(import\.meta\.env\.MODE === "canvas-preview" \|\|\s*\(import\.meta\.env\.DEV && [^\n]+\) \{\s*\(await import\("\.\/lib\/canvasPreview"\)\)/);
    expect(main).toContain('(await import("./components/canvas/dashboard")).installDashboard()');
    const dashboard = read("src/components/canvas/dashboard.ts");
    expect(dashboard).toContain("todayCard: TodayCard");
    expect(dashboard).toContain("todayMealStatus: MealStatus");
    expect(dashboard).not.toMatch(/location\.search|URLSearchParams|import\.meta\.env/);
    expect(dashboard).not.toMatch(/canvasPreview|EatenBar|EatenRider|EatenLanes|switcher\.css/);
  });

  it("is reached from the app only through the slot", () => {
    for (const screen of ["src/components/DiaryScreen.tsx", "src/components/NutrientsScreen.tsx", "src/components/train/TrainScreen.tsx", "src/components/train/MuscleMap.tsx"]) {
      expect([...read(screen).matchAll(/from "[^"]*canvas\/([^"]+)"/g)].map(found => found[1])).toEqual(["slot"]);
    }
  });

  it("leaves the dock and the desktop app alone", () => {
    for (const path of [...styles, ...parts]) expect(read(path), path).not.toMatch(/components\/desktop|\.\.\/desktop|\.mike-dock|\.tab-bar/);
  });
});

describe("canvas styles keep Mike's rules", () => {
  const css = styles.map(read).join("\n");
  it("moves on the S-curve only", () => {
    expect(new Set(css.match(/cubic-bezier\([^)]*\)/g))).toEqual(new Set(["cubic-bezier(0.65, 0, 0.35, 1)"]));
    expect(css).not.toMatch(/(?<![-\w])(ease|linear)(-in|-out|-in-out)?(?![-\w])/);
  });
  it("answers reduced motion", () => {
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
  it("applies nothing until a direction is on", () => {
    const loose = css.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter(line => /^[^@\s}][^{]*\{/.test(line) && !/\.(cv|lg|dl|tl|hl|mz|bd|pl|ez|dc|canvas-switch)|data-canvas/.test(line));
    expect(loose).toEqual([]);
  });
  it("uses no violet", () => {
    for (const [, r, g, b] of css.matchAll(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi)) {
      const [red, green, blue] = [r, g, b].map(part => parseInt(part, 16));
      expect(red > green + 24 && blue > green + 24, `#${r}${g}${b}`).toBe(false);
    }
  });
});
