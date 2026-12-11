import { NUTRIENT_MAP } from "../../src/data/nutrients";
import { SCORE_NUTRIENT_IDS } from "../../src/components/diaryNutrientPreviewModel";
import { todayKey } from "../../src/lib/dates";
import { saveState, type CustomFood, type DiaryEntry, type PersistedState } from "../../src/lib/storage";
import { toneOf } from "../../src/lib/v7Micros";
import { getWorld, refreshWorld } from "../../src/components/mascot/mascotWorld";
import { at, homePerch, nearest, perches, type Point } from "../../src/components/mascot/mascotPaths";
import { emptyLedger, getLedger, setLedger } from "../../src/components/mascot/rewardLedger";
import { ADOPTION_KEY } from "../../src/lib/sync/adoption";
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
const userId = "11111111-1111-4111-8111-111111111111";
const claimed = "2026-12-01T10:00:00.000Z";
localStorage.setItem("mike:auth-session:v1", JSON.stringify({
  accessToken: "local-v7", refreshToken: "local-v7-r", expiresAt: 4102444800000,
  user: { id: userId, email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: claimed },
}));
localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "cap", introDone: true, glp1: "no" }));
localStorage.setItem("mike:get-started-dismissed:v1", "true");
localStorage.setItem(ADOPTION_KEY, JSON.stringify({ v: 1, decisions: { [userId]: { choice: "keep", at: Date.now() } } }));
localStorage.removeItem("bloom:nutrition-profile:v1");
saveState(starter);
setLedger(emptyLedger());
void import("../../src/main");

interface ControllerProbe {
  renderer: BuddyRenderer;
  interrupt: (messages?: boolean) => void;
  position: (point: Point, opacity?: number) => void;
  state: (phase: string, hit?: boolean) => void;
  tap: () => void;
  ui: { phase: string; toast?: unknown };
  scrollEnd?: number;
  resume?: number;
  travel: (point: Point, kind: "walk" | "dodge") => Promise<boolean>;
}
const clock = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate: () => boolean, label: string) {
  const deadline = performance.now() + 7000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`Fixture did not reach ${label}`);
    await clock(32);
  }
}
const mark = (scene: string) => { document.documentElement.dataset.mascotQaScene = scene; };
function setDay(key?: Scenario) {
  const extra: DiaryEntry[] = key ? [{
    id: `qa-entry-${key}`, foodId: `qa-${key}`, name: "QA label fixture", date: todayKey(),
    meal: "dinner", grams: 100, addedAt: 100,
  }] : [];
  saveState({ ...starter, diary: [...diary, ...extra] });
  dispatchEvent(new StorageEvent("storage", { key: "bloom:v1" }));
}

function sceneContext() {
  const controller = (window as unknown as { mascotFixtureController: ControllerProbe }).mascotFixtureController;
  const scroller = document.querySelector<HTMLElement>(".phone-shell .scroll-viewport");
  if (!controller || !scroller) throw new Error("Fixture controller or scroller missing");
  refreshWorld();
  const world = getWorld();
  const ledges = perches(world).filter(({ platform }) => platform.kind === "card" && platform.x2 - platform.x1 >= 20);
  const broad = (candidates: typeof ledges) => [...candidates].sort((a, b) =>
    (b.platform.x2 - b.platform.x1) - (a.platform.x2 - a.platform.x1))[0];
  const meal = broad(ledges.filter((p) => p.y > 460)) ?? broad(ledges);
  const home = homePerch(world);
  if (!meal || !home) throw new Error("Fixture could not find the home and card ledges");
  const start = at(meal.platform, meal.platform.x1 + 2);
  const end = at(meal.platform, meal.platform.x2 - 2);
  const caloriesLedge = () => {
    const w = getWorld();
    const cands = perches(w).filter((p) => Math.abs(p.y - (w.calories?.y ?? 0)) < 24);
    const chosen = nearest(cands, { x: 280, y: w.calories?.y ?? 0 });
    return chosen ?? home;
  };
  const place = (where: Point, pose: "idle" | "sit" = "idle") => {
    controller.interrupt(true);
    controller.position(where);
    controller.renderer.setLocomotion(pose);
    controller.state(pose, true);
  };
  return { controller, scroller, meal, home, start, end, calories: caloriesLedge, place };
}

async function captureStills() {
  const { controller, scroller, home, start, end, calories, place } = sceneContext();
  const still = async (label: string, settle = 0) => {
    await clock(settle);
    mark(label);
    if (controller.ui.phase === "peek") {
      clearTimeout(controller.scrollEnd);
      clearTimeout(controller.resume);
    }
    const running = document.getAnimations().filter((animation) => animation.playState === "running");
    for (const animation of running) animation.pause();
    await new Promise<void>((resume) => {
      const control = document.createElement("button");
      control.setAttribute("aria-label", `Next capture ${label.slice(0, 2)}`);
      control.setAttribute("data-mascot-layer", "");
      control.style.cssText = "position:fixed;z-index:20;top:65px;left:120px;width:140px;height:50px;background:transparent;border:0;color:transparent";
      control.addEventListener("pointerdown", (event) => event.stopPropagation(), true);
      control.addEventListener("click", () => {
        control.remove();
        resume();
      }, { once: true });
      document.body.append(control);
    });
    for (const animation of running) if (animation.playState === "paused") animation.play();
  };

  await clock(350);
  // 01 walking on Meals row (pause near midpoint mid-stride)
  place(start);
  mark("01 walking");
  const walkMidMs = Math.max(360, Math.min(1150, Math.round(((end.x - start.x) / 2 / 48) * 1000)));
  const crossing = controller.travel(end, "walk");
  await still("01 still", walkMidMs);
  controller.interrupt(true);
  await crossing.catch(() => undefined);

  // 02 perched on Calories card
  place(calories(), "sit");
  mark("02 perched");
  await still("02 still", 260);

  // 03 peeking at right edge during scroll
  place(start);
  mark("03 peek");
  scroller.scrollTop = 68;
  await still("03 still", 320);
  scroller.scrollTop = 0;
  await clock(850);
  refreshWorld();

  // 04 small tier 1 micro reaction
  place(calories());
  mark("04 micro");
  setDay("small");
  await waitFor(() => controller.ui.phase === "micro", "tier 1");
  await still("04 still", 200);
  await clock(850);

  // 05 group tier 2 celebration (Vitamins covered)
  place(calories());
  mark("05 group");
  setDay("group");
  await waitFor(() => controller.ui.phase === "group", "tier 2");
  await waitFor(() => !!controller.ui.toast, "group toast");
  await still("05 still", 210);
  await clock(900);

  // 06 full score tier 3 celebration (28 of 28 covered)
  place(calories());
  mark("06 full");
  setDay("full");
  await waitFor(() => controller.ui.phase === "full", "tier 3");
  await waitFor(() => !!controller.ui.toast, "full toast");
  await still("06 still", 260);
  await clock(900);

  // 07 upper-limit heads-up (clear speech cooldown, keep earned items)
  place(calories());
  setLedger({ ...getLedger(), flags: [] });
  mark("07 upper");
  setDay("upper");
  await waitFor(() => controller.ui.phase === "headsup", "upper-limit message");
  await still("07 still", 260);
  await clock(350);

  // Earned items page
  place(home);
  await waitFor(() => [...document.querySelectorAll<HTMLButtonElement>("button")].some((button) =>
    button.textContent === "Open earned items"), "open earned items shortcut");
  openItems();
  await waitFor(() => !!document.querySelector("[data-testid=buddy-earned-items]"), "earned items");
  mark("Items still");
}

const LEAD_IN_MS = 450;

async function clipWalk() {
  const { controller, start, end, calories, place } = sceneContext();
  place(start);
  mark("clip:walk");
  await clock(LEAD_IN_MS);
  await controller.travel(end, "walk");
  await clock(240);
  await controller.travel(at(start.platform, (start.x + end.x) / 2), "walk");
  await clock(200);
  const cal = calories();
  await controller.travel(cal, "walk");
  if (cal.platform.x2 - cal.platform.x1 >= 18) {
    const left = at(cal.platform, cal.platform.x1 + 2);
    const right = at(cal.platform, cal.platform.x2 - 2);
    await controller.travel(Math.abs(cal.x - left.x) > Math.abs(cal.x - right.x) ? left : right, "walk");
  }
  controller.renderer.setLocomotion("sit");
  await clock(900);
  mark("clip:walk:done");
}

async function clipDodge() {
  const { controller, home, start, calories, place } = sceneContext();
  place(home);
  mark("clip:dodge");
  await clock(LEAD_IN_MS);
  // Real nearby pointerdown within 80pt triggers production dodge logic.
  document.body.dispatchEvent(new PointerEvent("pointerdown", {
    clientX: home.x + 36, clientY: home.y - 12, isPrimary: true, button: 0, bubbles: true,
  }));
  await clock(1100);
  await controller.travel(calories(), "dodge");
  await clock(950);
  await controller.travel(start, "dodge");
  await clock(850);
  mark("clip:dodge:done");
}

async function clipPeek() {
  const { scroller, start, place } = sceneContext();
  place(start);
  mark("clip:peek");
  await clock(LEAD_IN_MS);
  for (let y = 16; y <= 112; y += 16) {
    scroller.scrollTop = y;
    await clock(45);
  }
  await clock(1400);
  for (let y = 96; y >= 0; y -= 16) {
    scroller.scrollTop = y;
    await clock(45);
  }
  await clock(1450);
  mark("clip:peek:done");
}

async function clipTap() {
  const { controller, calories, place } = sceneContext();
  place(calories());
  mark("clip:tap");
  await clock(LEAD_IN_MS);
  controller.tap();
  await clock(1150);
  controller.tap();
  await clock(170);
  controller.tap();
  await clock(170);
  controller.tap();
  await clock(2000);
  mark("clip:tap:done");
}

async function clipMicro() {
  const { controller, calories, place } = sceneContext();
  place(calories());
  mark("clip:micro");
  await clock(LEAD_IN_MS);
  setDay("small");
  await waitFor(() => controller.ui.phase === "micro", "tier 1");
  await clock(1350);
  place(calories());
  setDay("group");
  await waitFor(() => controller.ui.phase === "group", "tier 2");
  await clock(3400);
  mark("clip:micro:done");
}

async function clipFull() {
  const { controller, calories, place } = sceneContext();
  place(calories());
  mark("clip:full");
  await clock(LEAD_IN_MS);
  setDay("full");
  await waitFor(() => controller.ui.phase === "full", "tier 3");
  await clock(4500);
  mark("clip:full:done");
}

async function clipReduced() {
  const { controller, home, place } = sceneContext();
  place(home);
  mark("clip:reduced");
  await clock(LEAD_IN_MS);
  controller.tap();
  await clock(1100);
  setDay("group");
  await waitFor(() => controller.ui.phase === "group", "reduced tier 2");
  await clock(3000);
  setDay("full");
  await waitFor(() => controller.ui.phase === "full", "reduced tier 3");
  await clock(3600);
  mark("clip:reduced:done");
}

function openItems() {
  // Open through the buddy's production accessibility action.
  const open = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    button.textContent === "Open earned items");
  open?.click();
}

function showControls() {
  document.querySelectorAll(".mk-qa-controls").forEach((control) => control.remove());
  const bar = document.createElement("div");
  bar.className = "mk-qa-controls";
  bar.setAttribute("data-mascot-layer", "");
  bar.style.cssText = "position:fixed;z-index:20;top:58px;left:104px;right:56px;display:flex;flex-wrap:wrap;gap:4px;justify-content:center";
  const actions: [string, () => Promise<void>][] = [
    ["Capture stills", captureStills],
    ["Clip walk", clipWalk],
    ["Clip dodge", clipDodge],
    ["Clip peek", clipPeek],
    ["Clip tap", clipTap],
    ["Clip micro", clipMicro],
    ["Clip full", clipFull],
    ["Clip reduced", clipReduced],
  ];
  for (const [label, run] of actions) {
    const button = document.createElement("button");
    button.textContent = label;
    button.setAttribute("aria-label", label);
    button.style.cssText = "width:54px;height:22px;padding:0;margin:0;background:transparent;border:0;color:transparent;outline:none;font-size:1px";
    button.addEventListener("click", () => {
      bar.remove();
      void run().catch((error: unknown) => {
        console.error(error);
        mark(String(error));
        showControls();
      });
    }, { once: true });
    bar.append(button);
  }
  document.body.append(bar);
}

const timer = window.setInterval(() => {
  if (!homePerch(getWorld()) || !document.querySelector(".mk-buddy[data-motion]") ||
    document.querySelector("[data-testid=cold-start-splash]")) return;
  window.clearInterval(timer);
  showControls();
}, 400);
