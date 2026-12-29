// @vitest-environment happy-dom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ExerciseThumb } from "../src/components/train/ExerciseThumb";
import { EXERCISE_ICONS } from "../src/lib/train/exerciseIcons";
import { EXERCISE_MEDIA } from "../src/lib/train/exerciseMedia";
import { byId } from "../src/lib/train/workout";

const FOLDER = "public/exercises/icons";
const plan = JSON.parse(readFileSync("native/ios/Exercise3D/Tools/icons.json", "utf8")) as Record<string, { lift: string; match: string }>;

let root: Root | null = null;
function show(exerciseId: string): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ExerciseThumb, { exerciseId })));
  return host.querySelector<HTMLElement>(".tr-thumb")!;
}
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; });

describe("3D exercise icons", () => {
  it("belong to real Mike exercises and follow the drawing plan", () => {
    for (const id of EXERCISE_ICONS) expect(byId.has(id), id).toBe(true);
    expect([...EXERCISE_ICONS].sort()).toEqual(Object.keys(plan).sort());
    for (const [id, icon] of Object.entries(plan)) expect(["exact", "close"], id).toContain(icon.match);
  });

  it("ship one small picture per theme, nothing else but the licences", () => {
    const wanted = [...EXERCISE_ICONS].flatMap(id => [`${id}-dark.webp`, `${id}-light.webp`]);
    expect(readdirSync(FOLDER).sort()).toEqual([...wanted, "THIRD-PARTY-NOTICES.txt"].sort());
    const sizes = wanted.map(file => statSync(`${FOLDER}/${file}`).size);
    expect(Math.min(...sizes)).toBeGreaterThan(500);
    expect(Math.max(...sizes)).toBeLessThan(12_000);
    expect(sizes.reduce((a, b) => a + b)).toBeLessThan(1_500_000);
  });

  it("keep both MIT notices and no upstream branding", () => {
    const notices = readFileSync(`${FOLDER}/THIRD-PARTY-NOTICES.txt`, "utf8");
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

  it("leave exercises without a match as they were", () => {
    expect(EXERCISE_ICONS.has("hip-thrust")).toBe(false);
    expect(show("hip-thrust").querySelector("img")!.getAttribute("src")).toBe(`/${EXERCISE_MEDIA["hip-thrust"].thumb}`);
    act(() => root?.unmount());
    expect(show("assisted-dip").textContent).toBe("A");
  });
});
