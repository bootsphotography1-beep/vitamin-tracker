import { startTransition } from "react";
import { flushSync } from "react-dom";
import { DROPDOWN_SPRING, springCss } from "../../lib/spring";
import { anchors, animateArrival } from "./onboardingArrival";

type Scope = "journey" | "setup" | "food" | "intro" | "targets";

/** The step host that is lifted into its own visual layer for each scope. The
 *  host is the ONLY live content tree: it is never cloned or mounted twice.
 *  The browser's View Transition API paints a still picture of the old step
 *  and the live new step, and animates the two together; onboarding-motion.css
 *  owns how (named `onb-step`). */
const HOST_SELECTOR: Partial<Record<Scope, string>> = {
  journey: ".fm-step-host",
  food: ".fm-journey .fm-food-view",
  setup: ".ns-step-content",
  intro: ".v7-intro-step",
  targets: ".tv3-targets-step",
};

/** How long the next step may take to commit before the snapshot overlap is
 *  dropped. Past this the page is released and the screen simply arrives with
 *  the plain short fade when it does (the old step is never hidden while it
 *  waits). Preloaded screens commit in one task. The React transition that
 *  commits the next step is not always that quick on a phone: on iOS the name
 *  step took 80 ms to over 100 ms to commit behind the welcome's own running
 *  animations, and at the old 100 ms limit the overlap was dropped and the
 *  step cut in. While the picture of the old step is held it is a still,
 *  never a blank, so a longer wait costs a beat of latency, not a flash. */
export const ONBOARDING_LAZY_WAIT_MS = 400;

/** If the browser never calls the transition's update callback (a hidden or
 *  throttled tab), the update runs anyway after this long. */
const CALLBACK_SAFETY_MS = 250;

interface ViewTransitionLike {
  finished: Promise<unknown>;
  ready: Promise<unknown>;
  updateCallbackDone: Promise<unknown>;
  skipTransition: () => void;
}

type StartViewTransition = (update: () => void | Promise<void>) => ViewTransitionLike;

interface Active {
  transition: ViewTransitionLike;
  cleanup: () => void;
  /** Runs the transition's update now if the browser has not called it yet. */
  commit: () => void;
}

/** The browser starts the step's two picture animations on the wall clock the
 *  moment it has built them, but the first frame that shows them can arrive
 *  much later: the captured pictures (the welcome's full-bleed photo layers
 *  are the heaviest) are rasterised and the new step is laid out in that same
 *  frame. In WKWebView that first frame has measured at 50 to 300 ms, so by
 *  the time anything is on screen the 260 ms exit is nearly over and the
 *  crossfade reads as a cut. Hold both animations at their first keyframe,
 *  and let them run from there once the page has gone through two frames, so
 *  the whole overlap is on screen. A timer bounds the hold if frames are
 *  throttled. */
const MOTION_HOLD_MAX_MS = 120;

function startMotionAfterFirstPaint(): void {
  let animations: Animation[] = [];
  try {
    animations = document.getAnimations().filter((animation) => {
      if (animation.playState === "finished") return false;
      const effect = animation.effect as unknown as { pseudoElement?: string | null; target?: Element | null } | null;
      const pseudo = effect?.pseudoElement ?? "";
      if (pseudo) return pseudo.includes("view-transition") && pseudo.includes("onb-");
      return animation.id?.startsWith("onb-") || effect?.target?.matches?.("[data-onb-in], .onb-fill") === true ||
        (animation as CSSAnimation).animationName?.startsWith("onb-");
    });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 0;
    }
  } catch {
    return;
  }
  if (animations.length === 0) return;
  let released = false;
  let timer = 0;
  const release = () => {
    if (released) return;
    released = true;
    window.clearTimeout(timer);
    for (const animation of animations) {
      try {
        if (animation.playState === "paused") {
          animation.currentTime = 0;
          animation.play();
        }
      } catch {
        // the transition ended meanwhile
      }
    }
  };
  timer = window.setTimeout(release, MOTION_HOLD_MAX_MS);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(release));
  }
}

let active: Active | null = null;
/** True while an update runs, so a transition that an update itself triggers
 *  (the setup finishing hands off to the flow) commits at once instead of
 *  stacking a second transition on top of the first. */
let committing = false;

/** Reduce Motion: the system setting and the app's own (the `data-motion`
 *  flag the walkthrough sets from `useReducedMotion`). */
export function motionIsStill(host: HTMLElement): boolean {
  try {
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return true;
    }
  } catch {
    // An engine that cannot answer is treated as "motion allowed" below.
  }
  return host.closest('[data-motion="still"]') !== null;
}

function viewTransitionStarter(): StartViewTransition | null {
  if (typeof document === "undefined") return null;
  const start = (document as unknown as { startViewTransition?: StartViewTransition }).startViewTransition;
  if (typeof start !== "function") return null;
  try {
    // The flag attributes below are how the stylesheet names the step; an
    // engine whose CSS cannot name a transition element gets the plain fade.
    if (typeof CSS === "undefined" || !CSS.supports("view-transition-name", "onb-step")) return null;
  } catch {
    return null;
  }
  return start.bind(document);
}

function runUpdate(scope: Scope, update: () => void, settleSync: boolean, sync = false): void {
  const wasCommitting = committing;
  committing = true;
  try {
    if (scope === "journey" && !sync) {
      // The next screen's code may not have arrived. A transition keeps the
      // current step on screen until it has, instead of a blank loading frame.
      startTransition(update);
    } else if ((settleSync || sync) && !wasCommitting) {
      // The setup's steps never wait on a chunk, so the new step is in the DOM
      // by the time the browser takes the "after" picture.
      flushSync(update);
    } else {
      update();
    }
  } finally {
    committing = wasCommitting;
  }
}

/** Resolves once the old host has been replaced by the committed update, or
 *  after the lazy wait, whichever comes first. It resolves true when the wait
 *  ran out with the old host still in place. */
function untilHostReplaced(host: HTMLElement, toToday: boolean): { promise: Promise<boolean>; stop: () => void } {
  let stop = () => {};
  const promise = new Promise<boolean>((resolve) => {
    // When the walkthrough closes, its ancestor is removed. The destination
    // ring can mount a render later as the diary's widgets initialise.
    const ready = () => !host.isConnected && (!toToday || !!document.querySelector(OVERLAY) ||
      !!document.querySelector(".mike-today .mike-score-stage"));
    if (ready()) {
      resolve(false);
      return;
    }
    let observer: MutationObserver | null = null;
    let timer = 0;
    const finish = (gaveUp: boolean) => {
      observer?.disconnect();
      window.clearTimeout(timer);
      stop = () => {};
      resolve(gaveUp);
    };
    stop = () => finish(false);
    try {
      const parent = toToday ? document.body : host.parentElement;
      if (parent && typeof MutationObserver === "function") {
        observer = new MutationObserver(() => {
          if (ready()) finish(false);
        });
        observer.observe(parent, { childList: true, subtree: toToday });
      }
    } catch {
      observer = null;
    }
    timer = window.setTimeout(() => finish(host.isConnected), ONBOARDING_LAZY_WAIT_MS);
  });
  return { promise, stop: () => stop() };
}

function setFlags(scope: Scope, direction: "forward" | "back"): void {
  const root = document.documentElement;
  root.setAttribute("data-onb-vt", scope);
  root.setAttribute("data-onb-dir", direction);
}

/** The motion ends (it finished, was cut short by a tap or an interrupt, or the
 *  walkthrough left). The step that is live has already been through the
 *  browser's transition, so it must not also replay the plain short fade the
 *  moment the transition's flag lifts (that fade is for steps that arrive
 *  without the transition; replaying it here dips the finished step to 35%
 *  opacity for a beat). */
function endMotion(): void {
  const root = document.documentElement;
  for (const element of document.querySelectorAll("[data-onb-in]")) element.removeAttribute("data-onb-in");
  if (root.hasAttribute("data-onb-vt")) {
    for (const element of document.querySelectorAll(".fm-overlay.fm-journey [data-enter='true'][data-direction]")) {
      element.setAttribute("data-onb-played", "true");
    }
  }
  clearFlags();
}

/** Find the newly committed host, including the handoff from the intro. */
function incomingHost(scope: Scope): HTMLElement | null {
  return document.querySelector<HTMLElement>(HOST_SELECTOR[scope]!) ??
    (scope === "intro" ? document.querySelector<HTMLElement>(HOST_SELECTOR.journey!) : null);
}

/** Where the old picture sits and how big it is, relative to the new step's
 *  box (see pinOldPicture). The stylesheet reads these; nothing else does. */
const PICTURE_VARS = ["--onb-old-left", "--onb-old-top", "--onb-old-w", "--onb-old-h"];
const SHARED = ["buddy", "ring", "cta"] as const;
const OVERLAY = ".v7-intro, .fm-overlay.fm-journey";

function sharedRect(name: typeof SHARED[number], overlay: Element | null): DOMRect | undefined {
  const elements = overlay?.querySelectorAll(name === "ring" ? "[data-onb-ring], .mike-score-stage" : `[data-onb-${name}]`);
  for (const element of elements ?? []) {
    const rect = element.getBoundingClientRect();
    if (rect.width && rect.height) return rect;
  }
}

// Use the final snapshot size for the whole flight. Interpolating the browser's
// default group dimensions would resize the layer during the transition.
function moveShared(name: typeof SHARED[number], before: DOMRect | undefined, after: DOMRect | undefined): void {
  if (!before || !after) return;
  const style = document.documentElement.style;
  document.documentElement.setAttribute(`data-onb-move-${name}`, "");
  if (name === "buddy") style.setProperty("--onb-buddy-spring", springCss(DROPDOWN_SPRING.response, DROPDOWN_SPRING.dampingFraction).easing);
  style.setProperty(`--onb-${name}-from`, `translate(${before.x}px, ${before.y}px) scale(${before.width / after.width}, ${before.height / after.height})`);
  style.setProperty(`--onb-${name}-to`, `translate(${after.x}px, ${after.y}px)`);
}

function clearFlags(): void {
  const root = document.documentElement;
  root.removeAttribute("data-onb-vt");
  root.removeAttribute("data-onb-dir");
  root.removeAttribute("data-onb-today");
  root.removeAttribute("data-onb-leaving");
  root.removeAttribute("data-onb-live");
  root.removeAttribute("data-onb-lift");
  document.querySelectorAll("[data-onb-item]").forEach(item => item.removeAttribute("data-onb-item"));
  root.style.removeProperty("--onb-buddy-spring");
  for (const name of PICTURE_VARS) root.style.removeProperty(name);
  for (const name of SHARED) {
    root.removeAttribute(`data-onb-move-${name}`);
    root.style.removeProperty(`--onb-${name}-from`);
    root.style.removeProperty(`--onb-${name}-to`);
  }
}

/** Only one tile can own the shared picture, including when the same food
 * appears twice. Editing keeps the row identity, adding targets the last row. */
function markFood(host: HTMLElement | null, foodId?: string, rowId?: string): void {
  if (!host || !foodId) return;
  const matches = Array.from(host.querySelectorAll<HTMLElement>(".v7-tile[data-food-id]"))
    .filter(tile => tile.dataset.foodId === foodId && tile.getClientRects().length);
  const item = rowId && matches.find(tile => tile.closest<HTMLElement>("[data-row-id]")?.dataset.rowId === rowId);
  (item || matches.at(-1))?.setAttribute("data-onb-item", "");
}

/** The step's box can differ between two steps (the welcome is full-bleed, the
 *  next step sits inside the overlay's padding, and a taller or shorter step
 *  changes the height). Left alone, the browser animates the named group's
 *  width, height and position from the old box to the new one and stretches
 *  both pictures with it, so the pictures are scaled and shifted for the length
 *  of the motion. The stylesheet turns that group animation off (the group is
 *  simply the new box) and pins the old picture at its own size and place with
 *  these four numbers; the new picture already fits the group exactly. Nothing
 *  but transform, opacity and filter ever moves. */
function pinOldPicture(before: DOMRect | null, next: HTMLElement | null): void {
  if (!before || !next) return;
  const after = next.getBoundingClientRect();
  const root = document.documentElement.style;
  root.setProperty("--onb-old-left", `${before.left - after.left}px`);
  root.setProperty("--onb-old-top", `${before.top - after.top}px`);
  root.setProperty("--onb-old-w", `${before.width}px`);
  root.setProperty("--onb-old-h", `${before.height}px`);
}

/** While the browser plays a View Transition it renders the page through its
 *  picture layer, and in Chromium that layer takes every pointer event (it
 *  reports the document as the target) even with `pointer-events: none`. A tap
 *  during the motion would be lost. So the first press that lands on the
 *  document itself ends the motion at once (the live step is already
 *  committed, so it simply stops animating), and the tap that follows is
 *  handed to the control under the finger. Keyboard input is never affected:
 *  focus stays on the live element. */
let replayUntil = 0;

function onPointerDown(event: PointerEvent): void {
  if (!active || event.target !== document.documentElement) return;
  active.commit();
  cancelOnboardingTransition();
  replayUntil = performance.now() + 1_000;
}

const REPLAY_TARGETS = "button, a[href], [role='button'], [role='tab'], summary, label, input, select, textarea";

function onTapOnDocument(event: MouseEvent): void {
  if (performance.now() > replayUntil || event.target !== document.documentElement || !event.isTrusted) return;
  replayUntil = 0;
  const under = document.elementFromPoint(event.clientX, event.clientY);
  const control = under?.closest<HTMLElement>(REPLAY_TARGETS);
  if (!control || (control as HTMLButtonElement).disabled) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  control.focus({ preventScroll: true });
  control.click();
}

let tapReleaseInstalled = false;

function installTapRelease(): void {
  if (tapReleaseInstalled || typeof window === "undefined") return;
  tapReleaseInstalled = true;
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("click", onTapOnDocument, true);
}

/** Drop a transition that is still playing (the walkthrough unmounted). The
 *  update has already been committed by then; this only lifts the snapshot
 *  layer and its flags so nothing stale is left behind. */
export function cancelOnboardingTransition(): void {
  if (!active) return;
  const current = active;
  active = null;
  current.cleanup();
  try {
    current.transition.skipTransition();
  } catch {
    // already finished
  }
  endMotion();
}

/** Move to the next onboarding step.
 *
 *  With motion allowed and a browser that can snapshot the page (the View
 *  Transition API: Chromium, WKWebView on current iOS), the browser takes a
 *  still picture of the step on screen, `update` commits the next step into
 *  the one live tree. The old picture exits as the incoming controls move
 *  from their previous positions (see onboardingArrival.ts and
 *  onboarding-motion.css). The update runs exactly once and is never held:
 *  nothing here waits on a write, a timer or the animation, and a tap during
 *  the motion ends it and goes through (see onPointerDown).
 *
 *  `options.sync` commits a journey update with `flushSync` instead of a React
 *  transition, for a handoff whose code is already in (the fast launch shell
 *  mounting the app under a queued tap): the new step is in the DOM when the
 *  update returns, so the browser's picture of it is whole.
 *
 *  The update runs at once with only the plain short fade (never a wait) for
 *  Reduce Motion, a nested transition, a browser without the API, a failed or
 *  refused capture, and a step change that lands while the previous
 *  transition is still playing (that one is released first). */
export function transitionOnboarding(
  direction: "forward" | "back",
  update: () => void,
  scope: Scope = "journey",
  options: { sync?: boolean; toToday?: boolean; lift?: boolean; foodId?: string; rowId?: string } = {},
): void {
  const sync = options.sync === true;
  const selector = HOST_SELECTOR[scope];
  const host = selector && typeof document !== "undefined"
    ? document.querySelector<HTMLElement>(selector)
    : null;

  if (committing || !host || !host.isConnected) {
    runUpdate(scope, update, false, sync);
    return;
  }

  // Search, portion and list can reuse the same React host element.
  const quick = scope === "intro" || scope === "targets" || scope === "food";
  const fade = () => {
    if (!quick) return;
    const next = incomingHost(scope);
    if (next !== host) next?.setAttribute("data-onb-fade", "");
  };
  const shortUpdate = () => {
    runUpdate(scope, update, quick, sync);
    fade();
  };

  if (active) {
    // Interrupted: release the one in flight and take the plain fade. Skipping
    // a transition that has not called its update yet makes the browser call it
    // later, which would land the OLDER step change after this newer one; run
    // it first so the last activation is the one that wins.
    active.commit();
    cancelOnboardingTransition();
    shortUpdate();
    return;
  }

  const start = motionIsStill(host) ? null : viewTransitionStarter();
  if (!start) {
    shortUpdate();
    return;
  }

  let called = false;
  let safety = 0;
  let waiting = null as { stop: () => void } | null;
  const commitOnce = (synchronous = sync): boolean => {
    if (called) return false;
    called = true;
    window.clearTimeout(safety);
    runUpdate(scope, update, scope !== "journey", synchronous);
    return true;
  };

  installTapRelease();
  const overlay = host.closest(OVERLAY);
  const oldFills = Array.from(overlay?.querySelectorAll<HTMLElement>(".onb-fill") ?? []);
  setFlags(scope, direction);
  if (options.lift) document.documentElement.setAttribute("data-onb-lift", "");
  if (options.toToday) document.documentElement.setAttribute("data-onb-leaving", "");
  markFood(host, options.foodId, options.rowId);
  let transition: ViewTransitionLike;
  let stopArrival: (() => void) | undefined;
  try {
    transition = start(() => {
      // The step the browser just pictured, measured before it is replaced.
      const before = host.isConnected ? host.getBoundingClientRect() : null;
      const live = scope !== "intro" && typeof host.animate === "function";
      const from = live ? anchors(host, !!options.lift) : null;
      const oldShared = from ? [] : SHARED.map((name) => sharedRect(name, overlay));
      // Today ships with the shell. Commit it inside the browser's update
      // so a busy React scheduler cannot miss the ring's measurement window.
      if (!commitOnce(sync || options.toToday)) return undefined;
      const prepare = () => {
        const next = incomingHost(scope);
        markFood(next, options.foodId, options.rowId);
        if (!from && next && scope === "journey") {
          next.setAttribute("data-onb-in", "true");
        }
        const destination = next?.closest(OVERLAY) ?? document.querySelector(OVERLAY);
        const toToday = !destination && options.toToday;
        if (toToday) document.documentElement.setAttribute("data-onb-today", "");
        const today = toToday ? document.querySelector<HTMLElement>(".phone-shell") : null;
        const incoming = next ?? today;
        if (incoming && from) {
          document.documentElement.setAttribute("data-onb-live", "");
          stopArrival = animateArrival(from, incoming, direction === "back", !!options.lift);
        } else {
          pinOldPicture(before, next);
          SHARED.forEach((name, index) => moveShared(name, oldShared[index], sharedRect(name, destination)));
        }
        // Persistent headers transition in CSS. A new header starts at the
        // previous screen's chapter fill so it can travel on the same clock.
        if (oldFills.length === 4) {
          destination?.querySelectorAll<HTMLElement>(".onb-fill").forEach((fill, index) => {
            const old = oldFills[index];
            if (!old || old === fill || old.style.transform === fill.style.transform) return;
            fill.animate?.([{ transform: old.style.transform }, { transform: fill.style.transform }], {
              duration: direction === "back" ? 357 : 420,
              easing: "cubic-bezier(.22,1,.36,1)",
            });
          });
        }
      };
      if (quick || sync || (!host.isConnected && !options.toToday)) {
        prepare();
        return undefined;
      }
      const replaced = untilHostReplaced(host, !!options.toToday);
      waiting = replaced;
      return replaced.promise.then((gaveUp) => {
        if (!gaveUp && active?.transition === transition) prepare();
        // The next screen is still loading: release the page now (the old step
        // stays put); it arrives with the plain fade when it lands.
        if (gaveUp && active?.transition === transition) cancelOnboardingTransition();
      });
    });
  } catch {
    // The capture was refused before it began.
    clearFlags();
    commitOnce();
    fade();
    return;
  }

  const mine: Active = {
    commit: () => { commitOnce(); },
    transition,
    cleanup: () => {
      window.clearTimeout(safety);
      waiting?.stop();
      stopArrival?.();
    },
  };
  active = mine;

  const finished = () => {
    if (active === mine) {
      active = null;
      mine.cleanup();
      endMotion();
    }
  };
  // `finished` settles for every outcome; `ready` and `updateCallbackDone`
  // reject when a capture fails or the transition is skipped. None of that is
  // an error here: the update has run (or runs below) and the page is live.
  transition.finished.then(finished, finished);
  transition.updateCallbackDone.catch(() => {});
  transition.ready.then(startMotionAfterFirstPaint, () => {});
  transition.ready.catch(() => {
    // Capture failed: the browser skips the transition itself and the update
    // callback still runs; make sure it has.
    commitOnce();
    if (active === mine) fade();
  });

  safety = window.setTimeout(() => {
    // A hidden or throttled tab may never call the update callback.
    if (!commitOnce()) return;
    if (active === mine) cancelOnboardingTransition();
    fade();
  }, CALLBACK_SAFETY_MS);
}
