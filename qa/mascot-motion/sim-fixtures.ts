import { NUTRIENT_MAP } from "../../src/data/nutrients";
import { SCORE_NUTRIENT_IDS } from "../../src/components/diaryNutrientPreviewModel";
import { todayKey } from "../../src/lib/dates";
import { saveState, type CustomFood, type DiaryEntry, type PersistedState } from "../../src/lib/storage";
import { toneOf } from "../../src/lib/v7Micros";
import { getWorld, refreshWorld } from "../../src/components/mascot/mascotWorld";
import { at, homePerch, nearest, perches, type Point } from "../../src/components/mascot/mascotPaths";
import { emptyLedger, setLedger } from "../../src/components/mascot/rewardLedger";
import { setScoreRing3DEnabled } from "../../src/components/ScoreRing3D";
import type { BuddyRenderer } from "../../src/components/mascot/renderers/types";

// The production registry leaves preformed niacin unmatched and FDA fluoride
// has no target. This isolated QA registry models a complete, comparable label
// solely to exercise the production ring, score gates and reward animation.
NUTRIENT_MAP.niacin.referenceFormNote = undefined;
NUTRIENT_MAP.fluoride.dailyValue = 3500;
setScoreRing3DEnabled(false);

const foods = [
  ["breakfast", "usda-173904", "Rolled oats, dry", 28],
  ["breakfast", "usda-173944", "Banana", 118],
  ["breakfast", "usda-173424", "Egg, hard-boiled", 50],
  ["lunch", "usda-171477", "Chicken breast, roasted", 120],
  ["lunch", "usda-169704", "Brown rice, cooked", 150],
  ["lunch", "usda-171705", "Avocado, raw", 50],
  ["snacks", "usda-170567", "Almonds", 28],
  ["snacks", "usda-169097", "Orange", 130],
] as const;
const diary: DiaryEntry[] = foods.map(([meal, foodId, name, grams], i) => ({
  id: `qa-meal-${i}`, date: todayKey(), meal, foodId, name, grams, addedAt: i + 1,
}));
const scenarios = ["small", "group", "full", "upper"] as const;
type Scenario = typeof scenarios[number];
const fixtureFoods: CustomFood[] = scenarios.map((key) => {
  const ids = key === "full" ? SCORE_NUTRIENT_IDS
    : key === "group" ? SCORE_NUTRIENT_IDS.filter((id) => toneOf(id) === "vitamin")
      : key === "small" ? ["vitaminC"] as const : ["vitaminD"] as const;
  const perServing = Object.fromEntries(ids.map((id) => [id, key === "upper" ? 150 : NUTRIENT_MAP[id].dailyValue]));
  return { id: `qa-${key}`, name: "QA label fixture", servingGrams: 100, servingLabel: "Serving", createdAt: 1, perServing };
});
const starter: PersistedState = {
  version: 1, diary, customFoods: fixtureFoods, preferences: { diet: "none", exclusions: [] },
  demo: false, savedPortions: [],
  firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
};
const claimed = "2026-12-01T10:00:00.000Z";
localStorage.setItem("mike:auth-session:v1", JSON.stringify({
  accessToken: "local-v7", refreshToken: "local-v7-r", expiresAt: 4102444800000,
  user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: claimed },
}));
localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "cap", introDone: true, glp1: "no" }));
localStorage.setItem("mike:get-started-dismissed:v1", "true");
localStorage.removeItem("bloom:nutrition-profile:v1");
saveState(starter);
setLedger(emptyLedger());
void import("../../src/main");

interface ControllerProbe {
  renderer: BuddyRenderer;
  interrupt: (messages?: boolean) => void;
  position: (point: Point, opacity?: number) => void;
  state: (phase: string, hit?: boolean) => void;
  travel: (point: Point, kind: "walk" | "dodge") => Promise<boolean>;
}
const clock = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function setDay(key?: Scenario) {
  const extra: DiaryEntry[] = key ? [{
    id: `qa-entry-${key}`, foodId: `qa-${key}`, name: "QA label fixture", date: todayKey(),
    meal: "dinner", grams: 100, addedAt: 100,
  }] : [];
  saveState({ ...starter, diary: [...diary, ...extra] });
  dispatchEvent(new StorageEvent("storage", { key: "bloom:v1" }));
}

async function tour() {
  const controller = (window as unknown as { mascotFixtureController: ControllerProbe }).mascotFixtureController;
  const scroller = document.querySelector<HTMLElement>(".phone-shell .scroll-viewport");
  if (!controller || !scroller) return;
  const place = (where: Point, pose: "idle" | "sit" = "idle") => {
    controller.interrupt(true);
    controller.position(where);
    controller.renderer.setLocomotion(pose);
    controller.state(pose, true);
  };
  const world = getWorld();
  const meal = perches(world).find(({ platform }) => platform.x2 - platform.x1 > 65 && platform.y > 470);
  const home = homePerch(world);
  if (!meal || !home) return;
  const start = at(meal.platform, meal.platform.x1 + 7);
  const end = at(meal.platform, meal.platform.x2 - 7);
  const calories = () => nearest(perches(getWorld()).filter((p) => Math.abs(p.y - (getWorld().calories?.y ?? 0)) < 20),
    { x: 270, y: getWorld().calories?.y ?? 0 }) ?? home;
  // Times measured from tapping the fixture runner. Natural motion curves and
  // durations are unchanged. Staging only places the buddy on a measured perch.
  await clock(900);
  place(start);
  await controller.travel(end, "walk");             // frame 01
  place(calories(), "sit");                         // frame 02
  await clock(1250);
  place(home);
  await controller.travel(calories(), "dodge");     // dodge clip
  await clock(470);
  place(start);
  scroller.scrollTop = 68;                          // frame 03
  await clock(950);
  scroller.scrollTop = 0;
  await clock(950);
  refreshWorld();
  place(calories());
  setDay("small");                                  // frame 04
  await clock(1600);
  place(calories());
  setDay("group");                                  // frame 05
  await clock(3500);
  place(calories());
  setDay("full");                                   // frame 06
  await clock(4750);
  place(calories());
  // Clear the speech cooldown between independently staged reference scenes.
  const baseline = emptyLedger();
  baseline.celebrated[todayKey()] = { groups: ["vitamins", "minerals", "electrolytes"],
    full: true, moments: 1, lastMomentAt: 0, headsUp: [] };
  setLedger(baseline);
  setDay("upper");                                  // frame 07
  await clock(3000);
}

const timer = window.setInterval(() => {
  if (!document.querySelector(".mk-buddy[data-motion]") || document.querySelector("[data-testid=cold-start-splash]")) return;
  window.clearInterval(timer);
  const button = document.createElement("button");
  button.textContent = "Run mascot capture";
  button.style.cssText = "position:fixed;z-index:20;top:78px;left:120px;padding:6px 10px";
  button.addEventListener("click", () => {
    button.remove();
    void tour();
  }, { once: true });
  document.body.append(button);
}, 400);
