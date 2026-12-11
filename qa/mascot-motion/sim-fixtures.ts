import { NUTRIENT_MAP } from "../../src/data/nutrients";
import { SCORE_NUTRIENT_IDS } from "../../src/components/diaryNutrientPreviewModel";
import { todayKey } from "../../src/lib/dates";
import { saveState, type CustomFood, type DiaryEntry, type PersistedState } from "../../src/lib/storage";
import { toneOf } from "../../src/lib/v7Micros";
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
  tap: () => void;
  skip: () => void;
  ui: { phase: string; toast?: unknown };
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
  return { controller, scroller };
}

/** The simulator's clock may be late evening, when the production buddy dozes. A tap wakes it for three minutes, as in the app. */
async function wake(controller: ControllerProbe) {
  if (controller.ui.phase === "drowse" || controller.ui.phase === "sleep") {
    controller.tap();
    await clock(1500);
  }
}

/** Samples the face against the scroll content on every frame. The face is a child of the content, so this must stay at zero. */
function startAnchorProbe(scroller: HTMLElement) {
  const host = document.querySelector<HTMLElement>('[data-testid="mascot-buddy"]');
  if (!host) throw new Error("Fixture could not find the face");
  const docY = () => host.getBoundingClientRect().y + scroller.scrollTop;
  const baseline = docY();
  let drift = 0, frames = 0, travel = 0, stopped = false, last = scroller.scrollTop, reach = 0;
  const stage = host.querySelector<HTMLElement>(".mk-stage")!;
  const loop = () => {
    if (stopped) return;
    drift = Math.max(drift, Math.abs(docY() - baseline));
    const m = new DOMMatrixReadOnly(getComputedStyle(stage).transform);
    travel = Math.max(travel, Math.abs(m.m41), Math.abs(m.m42));
    reach = Math.max(reach, Math.abs(scroller.scrollTop - last));
    last = scroller.scrollTop;
    frames++;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return () => { stopped = true; return { drift, frames, travel, reach }; };
}

/** The probe result is always written to the document element and the console. The on-screen banner is a debug aid only:
 * it shows when localStorage "mascot-qa-banner" is "1", and never otherwise, so recordings stay clean. */
function report(label: string, result: { drift: number; frames: number; travel: number; reach: number }) {
  const text = `${label}: face drift ${result.drift.toFixed(3)} px, face travel ${result.travel.toFixed(3)} px, ${result.frames} frames, largest scroll step ${result.reach.toFixed(0)} px`;
  document.documentElement.dataset.mascotQaReport = text;
  console.info(text);
  mark(`${label}:report`);
  let debug = false;
  try { debug = localStorage.getItem("mascot-qa-banner") === "1"; } catch { /* storage unavailable: no banner */ }
  if (!debug) return;
  document.querySelectorAll(".mk-qa-report").forEach((n) => n.remove());
  const note = document.createElement("div");
  note.className = "mk-qa-report";
  note.setAttribute("data-mascot-layer", "");
  note.style.cssText = "position:fixed;z-index:20;left:12px;right:12px;top:calc(env(safe-area-inset-top,0px) + 4px);padding:6px 10px;border-radius:10px;background:#000c;color:#fff;font:600 11px/1.3 -apple-system,sans-serif;pointer-events:none";
  note.textContent = text;
  document.body.append(note);
}

async function captureStills() {
  const { controller, scroller } = sceneContext();
  const still = async (label: string, settle = 0) => {
    await clock(settle);
    mark(label);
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

  await wake(controller);
  await clock(350);
  // 01 face at home, resting
  mark("01 rest");
  await still("01 still", 400);

  // 02 face glances at the ring
  await wake(controller);
  controller.renderer.look(1, .4);
  mark("02 look");
  await still("02 still", 500);
  controller.renderer.look(0, 0);

  // 03 scrolled: the face is part of the content and goes up with it
  scroller.scrollTop = 24;
  mark("03 scrolled");
  await still("03 still", 500);
  scroller.scrollTop = 0;
  await clock(500);

  // 04 small tier 1 reaction: expression swap and a small pulse
  await wake(controller);
  setDay("small");
  await waitFor(() => controller.ui.phase === "micro", "tier 1");
  await still("04 still", 160);
  await clock(900);

  // 05 group tier 2 moment (vitamins covered)
  setDay("group");
  await waitFor(() => controller.ui.phase === "group", "tier 2");
  await waitFor(() => !!controller.ui.toast, "group toast");
  await still("05 still", 240);
  await clock(900);

  // 06 full score tier 3 moment (28 of 28 covered)
  setDay("full");
  await waitFor(() => controller.ui.phase === "full", "tier 3");
  await waitFor(() => !!controller.ui.toast, "full toast");
  await still("06 still", 260);
  await clock(900);

  // 07 upper-limit heads-up (clear the speech cooldown, keep earned items; let the full-score toast leave first)
  await waitFor(() => !controller.ui.toast, "toast to leave");
  await clock(600);
  setLedger({ ...getLedger(), flags: [] });
  setDay("upper");
  await waitFor(() => controller.ui.phase === "headsup", "upper-limit message");
  await still("07 still", 260);
  await clock(350);

  // Earned items page
  await waitFor(() => [...document.querySelectorAll<HTMLButtonElement>("button")].some((button) =>
    button.textContent === "Open earned items"), "open earned items shortcut");
  openItems();
  await waitFor(() => !!document.querySelector("[data-testid=buddy-earned-items]"), "earned items");
  mark("Items still");
}

/** Pairs with a real finger fling from the harness: a reaction fires in the middle of the scroll, and the probe watches the face. */
async function clipScroll() {
  const { controller, scroller } = sceneContext();
  await wake(controller);
  mark("clip:scroll");
  const stop = startAnchorProbe(scroller);
  await clock(900);
  for (let i = 0; i < 9; i++) {
    // A reaction every 1.2 s, so one is on the face whenever it comes into view mid-fling.
    controller.tap();
    await clock(1200);
    if (i === 2) setDay("group");
  }
  await clock(1500);
  report("scroll", stop());
}

/** The face alone: tap, giggle, dizzy, a small moment, a group moment and the full-score moment, spaced so each reads. */
async function clipFace() {
  const { controller } = sceneContext();
  await wake(controller);
  mark("clip:face");
  await clock(900);
  controller.tap();
  await clock(1300);
  for (let i = 0; i < 2; i++) { controller.tap(); await clock(170); }
  await clock(1900);
  setDay("small");
  await waitFor(() => controller.ui.phase === "micro", "tier 1");
  await clock(1700);
  setDay("group");
  await waitFor(() => controller.ui.phase === "group", "tier 2");
  await clock(3300);
  setDay("full");
  await waitFor(() => controller.ui.phase === "full", "tier 3");
  await clock(4800);
  mark("clip:face:done");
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
    ["Clip scroll", clipScroll],
    ["Clip face", clipFace],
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
  if (!document.querySelector(".mk-buddy[data-motion]") || document.querySelector("[data-testid=cold-start-splash]")) return;
  window.clearInterval(timer);
  showControls();
}, 400);
