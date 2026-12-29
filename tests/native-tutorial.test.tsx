// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ExerciseDetail } from "../src/components/train/ExerciseDetail";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { hasTutorial, openTutorial } from "../src/lib/nativeTutorial";
import { byId } from "../src/lib/train/workout";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";

const LIFTS = ["barbell-back-squat", "barbell-bench-press", "barbell-overhead-press", "barbell-deadlift",
  "leg-press", "lat-pulldown", "barbell-bent-over-row", "dumbbell-bicep-curl"];
const catalog = JSON.parse(readFileSync("native/ios/Exercise3D/Sources/MikeExercise3D/Lifts3D/catalog.json", "utf8")) as
  { id: string; muscles: { name: string }[] }[];

const open = vi.fn<(options: { lift: string; words: { muscles: Record<string, string> } & Record<string, unknown> }) => Promise<void>>();
const install = (platform = "ios") => vi.stubGlobal("Capacitor", { getPlatform: () => platform, Plugins: { MikeTutorial: { open } } });

function show(exerciseId: string) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(createElement(PremiumProvider, null, createElement(AppStateProvider, null,
    createElement(TrainingProvider, { suspended: true }, createElement(ExerciseDetail, { exerciseId }))))));
  const button = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Fullscreen tutorial");
  return { host, button, close: () => act(() => root.unmount()) };
}

describe("Fullscreen tutorial", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    open.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

  it("covers exactly the bundled lifts, each a real Mike exercise", async () => {
    install();
    for (const id of LIFTS) {
      expect(byId.has(id), id).toBe(true);
      await openTutorial(id, id);
    }
    expect(open.mock.calls.map(([o]) => o.lift).sort()).toEqual(catalog.map((l) => l.id).sort());
    expect([...byId.keys()].filter(hasTutorial).sort()).toEqual([...LIFTS].sort());
    const named = open.mock.calls[0][0].words.muscles;
    for (const lift of catalog) for (const m of lift.muscles) expect(named[m.name], m.name).toBeTruthy();
  });

  it("passes every word the native player shows", async () => {
    install();
    await openTutorial("leg-press", "Leg press");
    const swift = readFileSync("native/ios/Exercise3D/Sources/MikeExercise3D/LiftPlayer.swift", "utf8");
    const block = swift.slice(swift.indexOf("struct LiftWords"), swift.indexOf("public init() {}"));
    const names = [...block.matchAll(/(\w+) = "/g)].map((m) => m[1]).concat("title", "muscles");
    expect(Object.keys(open.mock.calls[0][0].words).sort()).toEqual(names.sort());
  });

  it("shows the button only on iOS and only for exercises with a model", () => {
    const web = show("leg-press");
    expect(web.button()).toBeUndefined();
    web.close();
    install("android");
    expect(hasTutorial("leg-press")).toBe(false);
    install();
    for (const [id, shown] of [["leg-press", true], ["push-up", false], ["toString", false]] as const) {
      const view = show(id);
      expect(Boolean(view.button()), id).toBe(shown);
      view.close();
    }
  });

  it("asks the phone for nothing until the button is tapped, and once per opening", async () => {
    install();
    let closeIt = () => {};
    open.mockImplementation(() => new Promise((done) => { closeIt = done; }));
    document.documentElement.dataset.theme = "dark";
    const view = show("barbell-back-squat");
    expect(open).not.toHaveBeenCalled();
    act(() => view.button()!.click());
    act(() => view.button()!.click());
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toMatchObject({ lift: "barbell-squat", body: "male", theme: "dark", words: { title: "Barbell back squat" } });
    await act(async () => closeIt());
    act(() => view.button()!.click());
    expect(open).toHaveBeenCalledTimes(2);
    delete document.documentElement.dataset.theme;
    view.close();
  });

  it("says so when it cannot open, and lets the person try again", async () => {
    install();
    open.mockRejectedValueOnce(new Error("no"));
    const view = show("lat-pulldown");
    await act(async () => view.button()!.click());
    expect(view.host.querySelector("[role=alert]")?.textContent).toBe("The tutorial did not open. Try again.");
    await act(async () => view.button()!.click());
    expect(view.host.querySelector("[role=alert]")).toBeNull();
    view.close();
  });
});
