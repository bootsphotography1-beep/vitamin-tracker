/* The Add food sheet's left-edge swipe-back.
 *
 * Two moves share one controller:
 *  - "pop": Food details (or Custom food) follows the finger as one page, footer included,
 *    and uncovers the results it was opened from. The results are a copy of the sheet taken
 *    just before Food details replaced them (`snapshotSheet`), at the same scroll offset, so
 *    there is always a real page under the finger. The copy stays on top for the few frames
 *    the live results need to mount, then goes; the swap changes no pixels.
 *  - "dismiss": a screen with nothing under it (Search itself, or details opened straight
 *    from Today) takes the whole sheet with it and uncovers Today.
 *
 * Every way out (commit, cancel, second finger, unmount) goes through `reset`, which clears
 * every inline style the drag wrote. */

import { MOTION_S_CURVE_RELEASE } from "./motionTokens";
import { readTranslateX, swipeDurationMs } from "./swipeMotion";

export type SheetSwipeMode = "pop" | "dismiss";

/** How far the results sit to the left while they are fully covered. */
const PARALLAX = 0.28;
const COVERED_OPACITY = 0.72;
export const SHEET_SWIPE_SETTLE_MS = 240;
/** Longest the copy may stand in for the live results. */
export const SHEET_SWIPE_HANDOFF_MAX_MS = 600;

/** What one screen of the sheet is made of: its scroller, its footer and the pinned summary. */
const PAGE_PARTS = ["mike-add-sheet-scroll", "mike-add-sheet-footer", "food-pinned"];

const px = (value: number) => (value === 0 ? "translate3d(0, 0, 0)" : `translate3d(${value.toFixed(1)}px, 0, 0)`);

/** An inert, anonymous copy of the sheet, with the scroll offset it had. */
export function snapshotSheet(sheet: HTMLElement): { node: HTMLElement; scrollTop: number } {
  const node = sheet.cloneNode(true) as HTMLElement;
  for (const el of [node, ...Array.from(node.querySelectorAll<HTMLElement>("[id], [data-testid], [role='dialog']"))]) {
    for (const name of ["id", "data-testid", "role", "aria-modal", "aria-label"]) el.removeAttribute(name);
  }
  for (const nested of Array.from(node.querySelectorAll(".mike-sheet-under"))) nested.remove();
  node.removeAttribute("style");
  node.removeAttribute("tabindex");
  node.removeAttribute("data-swiping");
  node.classList.remove("is-entering", "is-exiting");
  node.classList.add("mike-sheet-under");
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("inert", "");
  return { node, scrollTop: sheet.querySelector<HTMLElement>(".mike-add-sheet-scroll")?.scrollTop ?? 0 };
}

export interface SheetSwipe {
  readonly mode: SheetSwipeMode | null;
  /** Take over from wherever the page is painted now; returns that offset. */
  begin(mode: SheetSwipeMode, width: number, under?: { node: HTMLElement; scrollTop: number } | null): number;
  move(dx: number): void;
  settle(dx: number): void;
  /** Carry on from the finger to the edge, then call `done`. */
  commit(dx: number, vx: number, done: () => void): void;
  /** Keep the copy over the live results until `ready`, then clear everything. */
  handOff(ready: () => boolean): void;
  reset(): void;
}

export function createSheetSwipe(sheet: HTMLElement): SheetSwipe {
  let mode: SheetSwipeMode | null = null;
  let width = 1;
  let under: HTMLElement | null = null;
  let running: Animation[] = [];
  let timer = 0;
  let frame = 0;

  const child = (name: string) =>
    (Array.from(sheet.children) as HTMLElement[]).find((el) => el.classList.contains(name)) ?? null;
  const backdrop = () => {
    const el = sheet.previousElementSibling;
    return el instanceof HTMLElement && el.classList.contains("mike-add-sheet-backdrop") ? el : null;
  };
  const movers = (): HTMLElement[] =>
    mode === "dismiss"
      ? [sheet]
      : PAGE_PARTS.map(child).filter((el): el is HTMLElement => el !== null);

  const stop = () => {
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    const old = running;
    running = [];
    for (const animation of old) animation.cancel();
  };

  const reset = () => {
    stop();
    for (const el of [sheet, ...PAGE_PARTS.map(child)]) el?.style.removeProperty("transform");
    const scrim = backdrop();
    scrim?.style.removeProperty("opacity");
    scrim?.style.removeProperty("transition");
    under?.remove();
    under = null;
    sheet.removeAttribute("data-swiping");
    mode = null;
  };

  const underPose = (dx: number) => {
    const progress = Math.max(0, Math.min(1, dx / width));
    return { transform: px(-PARALLAX * width * (1 - progress)), opacity: COVERED_OPACITY + (1 - COVERED_OPACITY) * progress };
  };

  const move = (dx: number) => {
    for (const el of movers()) el.style.transform = px(dx);
    if (mode === "dismiss") {
      const scrim = backdrop();
      if (scrim) {
        scrim.style.transition = "none";
        scrim.style.opacity = (1 - dx / width).toFixed(3);
      }
    } else if (under) {
      const pose = underPose(dx);
      under.style.transform = pose.transform;
      under.style.opacity = pose.opacity.toFixed(3);
    }
  };

  /** Animate every part from `from` to `to`; `done` runs once, also if `finish` never fires. */
  const travel = (from: number, to: number, duration: number, done: () => void) => {
    const parts: Array<[HTMLElement, Keyframe[]]> = movers().map((el) => [el, [{ transform: px(from) }, { transform: px(to) }]]);
    const scrim = mode === "dismiss" ? backdrop() : null;
    if (scrim) parts.push([scrim, [{ opacity: 1 - from / width }, { opacity: 1 - to / width }]]);
    if (under) parts.push([under, [{ ...underPose(from) }, { ...underPose(to) }]]);
    if (typeof sheet.animate !== "function") {
      done();
      return;
    }
    let called = false;
    const finish = () => {
      if (called) return;
      called = true;
      window.clearTimeout(timer);
      done();
    };
    running = parts.map(([el, keyframes]) => el.animate(keyframes, { duration, easing: MOTION_S_CURVE_RELEASE, fill: "both" }));
    running[0]?.addEventListener?.("finish", () => { if (running.length > 0) finish(); }, { once: true });
    timer = window.setTimeout(finish, duration + 120);
  };

  return {
    get mode() {
      return mode;
    },
    begin(nextMode, nextWidth, copy) {
      mode = nextMode;
      width = Math.max(1, nextWidth);
      const lead = movers()[0];
      const at = lead ? Math.max(0, Math.min(width, readTranslateX(lead, width))) : 0;
      stop();
      sheet.setAttribute("data-swiping", nextMode);
      if (nextMode === "pop" && copy && !under) {
        under = copy.node;
        sheet.appendChild(under);
        const pane = under.querySelector<HTMLElement>(".mike-add-sheet-scroll");
        if (pane) pane.scrollTop = copy.scrollTop;
      }
      move(at);
      return at;
    },
    move,
    settle(dx) {
      if (!mode) return;
      if (dx <= 0.5) {
        reset();
        return;
      }
      travel(dx, 0, SHEET_SWIPE_SETTLE_MS, reset);
      // The animation owns the way back; nothing inline is left to hold the page if it is cut short.
      if (mode) for (const el of movers()) el.style.removeProperty("transform");
    },
    commit(dx, vx, done) {
      travel(dx, width, swipeDurationMs(dx, width, vx), done);
    },
    handOff(ready) {
      const copy = under;
      if (!copy) {
        reset();
        return;
      }
      // The live page goes back to rest underneath the copy that shows the same thing.
      stop();
      for (const el of movers()) el.style.removeProperty("transform");
      copy.style.removeProperty("transform");
      copy.style.removeProperty("opacity");
      sheet.setAttribute("data-swiping", "handoff");
      const started = performance.now();
      let calm = 0;
      const check = () => {
        calm = ready() ? calm + 1 : 0;
        if (calm > 2 || performance.now() - started > SHEET_SWIPE_HANDOFF_MAX_MS) reset();
        else frame = requestAnimationFrame(check);
      };
      frame = requestAnimationFrame(check);
    },
    reset,
  };
}
