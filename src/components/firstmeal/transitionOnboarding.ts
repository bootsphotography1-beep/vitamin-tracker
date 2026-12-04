import { startTransition } from "react";

type Scope = "journey" | "setup" | "food";

/** The outgoing step blurs, fades and scales down for this long (ms) before
 *  the next step is committed. It must match `onb-host-out` in
 *  src/styles/onboarding-motion.css. */
export const ONBOARDING_EXIT_MS = 140;

/** If the committed update never replaces the leaving step (a failed write
 *  that keeps the person where they are, a chunk that is slow to load), the
 *  leaving look is lifted after this long so a step is never stuck blurred.
 *  The setup's steps never wait on a chunk, so its fallback is short. */
const SETTLE_FALLBACK_MS: Record<Scope, number> = { journey: 1200, setup: 200, food: 0 };

/** The step host that carries the leaving look for each scope. The host is
 *  the ONLY live content tree: it is never cloned. The outgoing step simply
 *  plays its exit while it is still the real, mounted step, and the incoming
 *  step mounts (keyed) in its place once the exit is done. */
const HOST_SELECTOR: Partial<Record<Scope, string>> = {
  journey: ".fm-step-host",
  setup: ".ns-step-content",
};

interface Pending {
  timer: number;
  host: HTMLElement;
  run: () => void;
}

let pending: Pending | null = null;
/** True while an update runs, so a transition that an update itself triggers
 *  (the setup finishing hands off to the flow) commits at once instead of
 *  stacking a second exit on top of the first. */
let committing = false;

/** Reduce Motion: the system setting and the app's own (the `data-motion`
 *  flag the walkthrough sets from `useReducedMotion`). */
function motionIsStill(host: HTMLElement): boolean {
  try {
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return true;
    }
  } catch {
    // An engine that cannot answer is treated as "motion allowed" below.
  }
  return host.closest('[data-motion="still"]') !== null;
}

/** True while the step is still playing its own entrance. Interrupting that
 *  with an exit would snap it sharp for a frame, so rapid taps commit at once. */
function isEntering(host: HTMLElement): boolean {
  try {
    return host.getAnimations().some((animation) => animation.playState === "running");
  } catch {
    return false;
  }
}

/** Put the leaving look on the host. Returns false when the stylesheet did not
 *  produce an exit animation (not loaded, unsupported, test DOM), so the caller
 *  commits at once and never waits for an animation that is not there. */
function armExit(host: HTMLElement, direction: "forward" | "back"): boolean {
  try {
    host.setAttribute("data-leaving", direction);
    const name = window.getComputedStyle(host).animationName;
    if (name && name.includes("onb-host-out")) return true;
  } catch {
    // fall through
  }
  host.removeAttribute("data-leaving");
  return false;
}

/** While a step is leaving, taps anywhere on the walkthrough (the header's Back
 *  included) are ignored, exactly as if the button were disabled for that
 *  moment. Otherwise a tap could reach a handler that still belongs to the step
 *  that is on its way out. */
function setLocked(host: HTMLElement, locked: boolean): void {
  const overlay = host.closest(".fm-overlay");
  if (!overlay) return;
  if (locked) overlay.setAttribute("data-transitioning", "true");
  else overlay.removeAttribute("data-transitioning");
}

/** Lift the leaving look once the host has been replaced (the normal case: the
 *  keyed host unmounts) or, failing that, after SETTLE_FALLBACK_MS. */
function releaseWhenSettled(host: HTMLElement, overlay: Element | null, scope: Scope): void {
  if (!host.isConnected) {
    overlay?.removeAttribute("data-transitioning");
    return;
  }
  let done = false;
  let observer: MutationObserver | null = null;
  let timer = 0;
  const finish = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    window.clearTimeout(timer);
    host.removeAttribute("data-leaving");
    overlay?.removeAttribute("data-transitioning");
  };
  try {
    const parent = host.parentElement;
    if (parent && typeof MutationObserver === "function") {
      observer = new MutationObserver(() => {
        if (!host.isConnected) finish();
      });
      observer.observe(parent, { childList: true });
    }
  } catch {
    observer = null;
  }
  timer = window.setTimeout(finish, SETTLE_FALLBACK_MS[scope]);
}

function commit(scope: Scope, update: () => void): void {
  const wasCommitting = committing;
  committing = true;
  try {
    if (scope === "journey") startTransition(update);
    else update();
  } finally {
    committing = wasCommitting;
  }
}

function flushPending(): boolean {
  if (!pending) return false;
  const { timer, run } = pending;
  window.clearTimeout(timer);
  pending = null;
  run();
  return true;
}

/** Drop a transition that has not committed yet (the walkthrough unmounted). */
export function cancelOnboardingTransition(): void {
  if (!pending) return;
  window.clearTimeout(pending.timer);
  pending.host.removeAttribute("data-leaving");
  setLocked(pending.host, false);
  pending = null;
}

/** Move to the next onboarding step.
 *
 *  With motion allowed, the current step plays a short exit (blur, fade, a
 *  slight scale down; see onboarding-motion.css) and the update is committed
 *  when it ends, so the incoming step can sharpen in. React state, persistence,
 *  focus and scroll all run inside `update`, exactly as before; only the moment
 *  it runs moves later by ONBOARDING_EXIT_MS.
 *
 *  The update runs at once (no exit) for Reduce Motion, a nested transition,
 *  a step that is still entering, a transition that is already pending (it is
 *  flushed first so rapid progression never drops or reorders a step), and any
 *  engine where the exit cannot be measured. */
export function transitionOnboarding(
  direction: "forward" | "back",
  update: () => void,
  scope: Scope = "journey",
): void {
  const flushed = flushPending();
  const selector = HOST_SELECTOR[scope];
  const host = selector && typeof document !== "undefined"
    ? document.querySelector<HTMLElement>(selector)
    : null;

  if (
    flushed ||
    committing ||
    !host ||
    !host.isConnected ||
    host.hasAttribute("data-leaving") ||
    motionIsStill(host) ||
    isEntering(host) ||
    !armExit(host, direction)
  ) {
    commit(scope, update);
    return;
  }

  const overlay = host.closest(".fm-overlay");
  setLocked(host, true);
  const run = () => {
    commit(scope, update);
    releaseWhenSettled(host, overlay, scope);
  };
  pending = { host, run, timer: window.setTimeout(() => {
    pending = null;
    run();
  }, ONBOARDING_EXIT_MS) };
}
