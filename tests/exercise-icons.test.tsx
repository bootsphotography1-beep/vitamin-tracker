// @vitest-environment happy-dom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ExerciseThumb } from "../src/components/train/ExerciseThumb";
import { EXERCISE_ICONS } from "../src/lib/train/exerciseIcons";
import { exercises } from "../src/lib/train/catalog";
import { byId } from "../src/lib/train/workout";

const FOLDER = "public/exercises/icons";
const LOOPS = "public/exercises/loops";
const plan = JSON.parse(readFileSync("native/ios/Exercise3D/Tools/icons.json", "utf8")) as Record<string, { lift: string; match: string; from?: string[] }>;

let root: Root | null = null;
function show(exerciseId: string): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ExerciseThumb, { exerciseId })));
  return host.querySelector<HTMLElement>(".tr-thumb")!;
}
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; });

describe("3D exercise art", () => {
  it("cover every exercise Mike ships and follow the drawing plan", () => {
    expect([...EXERCISE_ICONS].sort()).toEqual(exercises.map(e => e.id).sort());
    expect([...EXERCISE_ICONS].sort()).toEqual(Object.keys(plan).sort());
    for (const [id, icon] of Object.entries(plan)) {
      expect(["exact", "close", "made"], id).toContain(icon.match);
      // A lift built from other movements says which.
      expect(Boolean(icon.from?.length), id).toBe(icon.match === "made");
    }
  });

  it("ship one small picture per theme, nothing else but the licences", () => {
    const wanted = [...EXERCISE_ICONS].flatMap(id => [`${id}-dark.webp`, `${id}-light.webp`]);
    expect(readdirSync(FOLDER).sort()).toEqual([...wanted, "THIRD-PARTY-NOTICES.txt"].sort());
    const sizes = wanted.map(file => statSync(`${FOLDER}/${file}`).size);
    expect(Math.min(...sizes)).toBeGreaterThan(500);
    expect(Math.max(...sizes)).toBeLessThan(12_000);
    expect(sizes.reduce((a, b) => a + b)).toBeLessThan(1_600_000);
  });

  it("ship one small loop per theme, nothing else but the licences", () => {
    const wanted = [...EXERCISE_ICONS].flatMap(id => [`${id}-dark.mp4`, `${id}-light.mp4`]);
    expect(readdirSync(LOOPS).sort()).toEqual([...wanted, "THIRD-PARTY-NOTICES.txt"].sort());
    const sizes = wanted.map(file => statSync(`${LOOPS}/${file}`).size);
    expect(Math.min(...sizes)).toBeGreaterThan(2_000);
    expect(Math.max(...sizes)).toBeLessThan(150_000);
    expect(sizes.reduce((a, b) => a + b)).toBeLessThan(10_000_000);
  });

  it("have no old exercise pictures left beside them", () => {
    expect(readdirSync("public/exercises").sort()).toEqual(["icons", "loops"]);
  });

  it.each([FOLDER, LOOPS])("keep both MIT notices and no upstream branding in %s", folder => {
    const notices = readFileSync(`${folder}/THIRD-PARTY-NOTICES.txt`, "utf8");
    expect(notices).toContain("Mustafa Cihat Aykaş");
    expect(notices).toContain("devteamdrew");
    expect(notices.match(/Permission is hereby granted/g)).toHaveLength(2);
    expect(notices).not.toMatch(/talktofit/i);
  });

  it("are plain lazy pictures, one for each theme", () => {
    const thumb = show("barbell-back-squat");
    const images = [...thumb.querySelectorAll("img")];
    expect(images.map(i => [i.dataset.for, i.getAttribute("src"), i.getAttribute("loading")])).toEqual([
      ["light", "/exercises/icons/barbell-back-squat-light.webp", "lazy"],
      ["dark", "/exercises/icons/barbell-back-squat-dark.webp", "lazy"],
    ]);
    expect(thumb.querySelector("canvas, model, video")).toBeNull();
  });

  it("fall back to the initial for an exercise someone added", () => {
    byId.set("custom-test", { ...byId.get("leg-press")!, id: "custom-test", name: "Zercher squat" });
    try {
      const thumb = show("custom-test");
      expect(thumb.textContent).toBe("Z");
      expect(thumb.querySelector("img")).toBeNull();
    } finally { byId.delete("custom-test"); }
  });
});
