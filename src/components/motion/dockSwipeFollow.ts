/* Mike · the dock follows a page swipe.
 *
 * Target behaviour: the iOS 26 Liquid Glass tab bar (rit3zh reference, Agent
 * Brain `design-resources/motion-references/2026-12-12-rit3zh-liquid-glass-tab-bar-status-menu.md`):
 * the selection lens tracks the finger between tabs and the selected look
 * passes from one tab to the next in proportion to how far it has travelled,
 * instead of switching when the gesture commits.
 *
 * In Mike's dock the active tab is a dark pill holding the icon and the
 * label; the other tabs are icon-only. While a page swipe moves toward the
 * next or previous tab, with progress q (0 at rest, 1 a full page width):
 *   - the pill's edges move q of the way to where the incoming tab's pill
 *     will sit,
 *   - every icon and label moves q of the way to its place in the new layout,
 *   - the outgoing label fades and blurs out while the incoming label fades
 *     in (a crossfade spread across the swipe),
 *   - the icon inks swap as the pill passes under them.
 * Nothing re-lays out during the drag: only custom properties change, which
 * the Bone Mono dock stylesheet turns into translate, left/right, opacity,
 * blur and colour. When the swipe commits, the dock's own transitions carry
 * on from the painted frame; when it is cancelled, they ease back to rest.
 *
 * The geometry is pure (`planDockSwipe`, `dockSwipeFrame`) so it can be
 * tested without a browser. */

export type DockSwipeDirection = "previous" | "next";

export interface DockTabMetrics {
  /** The tab button's left edge and width, relative to the dock. */
  left: number;
  width: number;
  /** The icon's and the label slot's left edges, relative to the dock. */
  iconLeft: number;
  labelLeft: number;
  /** The label's natural width (measured even while it is hidden). */
  labelWidth: number;
}

export interface DockSwipePlan {
  activeIndex: number;
  targetIndex: number;
  /** Per tab: how far its icon and its label move at q = 1, in px. */
  iconShift: number[];
  labelShift: number[];
  /** How far the pill's left and right edges move at q = 1, in px. */
  pillLeftShift: number;
  pillRightShift: number;
}

export interface DockSwipeFrame {
  iconTx: number[];
  labelTx: number[];
  pillDl: number;
  pillDr: number;
  /** Label opacity of the outgoing (active) and the incoming tab. */
  outLabel: number;
  inLabel: number;
  /** How much of the pill's ink each of the two icons has (1 = on the pill). */
  outInk: number;
  inInk: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const round = (value: number) => Math.round(value * 100) / 100;

/** Smoothstep between two edges, for the ink handover. */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Predict the dock after the active tab moves from `activeIndex` to
 * `targetIndex`, and return how far every piece moves to get there.
 * Returns null when there is no such neighbour or nothing was measured.
 */
export function planDockSwipe(
  tabs: readonly DockTabMetrics[],
  activeIndex: number,
  direction: DockSwipeDirection,
  pill: { left: number; right: number },
): DockSwipePlan | null {
  const targetIndex = activeIndex + (direction === "next" ? 1 : -1);
  const active = tabs[activeIndex];
  const target = tabs[targetIndex];
  if (!active || !target || active.width <= 0 || target.width <= 0) return null;

  // An active tab is its idle width plus room for its label, so the new
  // active tab is the old one with the other label in it, and the old one
  // shrinks to the incoming tab's idle width.
  const idleWidth = target.width;
  const activeWidthAfter = active.width - active.labelWidth + target.labelWidth;
  const widthAfter = tabs.map((tab, index) =>
    index === targetIndex ? activeWidthAfter : index === activeIndex ? idleWidth : tab.width,
  );

  const leftAfter: number[] = [];
  tabs.forEach((tab, index) => {
    if (index === 0) {
      leftAfter.push(tab.left);
      return;
    }
    const previous = tabs[index - 1];
    const gap = tab.left - (previous.left + previous.width);
    leftAfter.push(leftAfter[index - 1] + widthAfter[index - 1] + gap);
  });

  // Where an icon and a label sit inside an active and an idle tab.
  const activeIconOffset = active.iconLeft - active.left;
  const activeLabelOffset = active.labelLeft - active.left;
  const idleIconOffset = target.iconLeft - target.left;
  const idleLabelOffset = target.labelLeft - target.left;

  const iconShift = tabs.map((tab, index) => {
    const after = leftAfter[index] + (index === targetIndex ? activeIconOffset : index === activeIndex ? idleIconOffset : tab.iconLeft - tab.left);
    return round(after - tab.iconLeft);
  });
  const labelShift = tabs.map((tab, index) => {
    const after = leftAfter[index] + (index === targetIndex ? activeLabelOffset : index === activeIndex ? idleLabelOffset : tab.labelLeft - tab.left);
    return round(after - tab.labelLeft);
  });

  const insetLeft = pill.left - active.left;
  const insetRight = active.left + active.width - pill.right;
  const pillLeftAfter = leftAfter[targetIndex] + insetLeft;
  const pillRightAfter = leftAfter[targetIndex] + activeWidthAfter - insetRight;

  return {
    activeIndex,
    targetIndex,
    iconShift,
    labelShift,
    pillLeftShift: round(pillLeftAfter - pill.left),
    pillRightShift: round(pillRightAfter - pill.right),
  };
}

/** The dock at swipe progress q (0 to 1). */
export function dockSwipeFrame(plan: DockSwipePlan, progress: number): DockSwipeFrame {
  const q = clamp01(progress);
  // The two labels overlap only through the middle of the swipe, so the pill
  // never holds two legible words at once.
  const outLabel = clamp01(1 - q / 0.7);
  const inLabel = clamp01((q - 0.3) / 0.7);
  return {
    iconTx: plan.iconShift.map((shift) => round(shift * q)),
    labelTx: plan.labelShift.map((shift) => round(shift * q)),
    pillDl: round(plan.pillLeftShift * q),
    pillDr: round(plan.pillRightShift * q),
    outLabel: round(outLabel),
    inLabel: round(inLabel),
    outInk: round(1 - smoothstep(0.2, 0.65, q)),
    inInk: round(smoothstep(0.35, 0.8, q)),
  };
}

/* ---------- DOM ---------- */

interface ActiveDockSwipe {
  items: HTMLElement[];
  plan: DockSwipePlan;
  progress: number;
  /** Where each icon and label slot sat (viewport x) when the swipe began. */
  iconX: number[];
  labelX: number[];
}

const active = new WeakMap<HTMLElement, ActiveDockSwipe>();
const settleTimers = new WeakMap<HTMLElement, number>();
const running = new WeakMap<HTMLElement, Animation[]>();

const TAB_VARS = ["--dock-swipe-icon-tx", "--dock-swipe-label-tx", "--dock-swipe-label", "--dock-swipe-ink"];

/** How long the dock takes to settle after a swipe lets go. */
export const DOCK_SWIPE_SETTLE_MS = 280;
const SETTLE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

function dockIn(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  return root.matches(".ms-dock") ? root : root.querySelector<HTMLElement>(".ms-dock");
}

function tabItems(dock: HTMLElement): HTMLElement[] {
  return Array.from(dock.children).filter((el): el is HTMLElement => el.classList.contains("nav-item"));
}

function stopRunning(dock: HTMLElement) {
  for (const animation of running.get(dock) ?? []) animation.cancel();
  running.delete(dock);
}

function measure(dock: HTMLElement): { items: HTMLElement[]; tabs: DockTabMetrics[]; activeIndex: number; pill: DOMRect | null } {
  const items = tabItems(dock);
  const origin = dock.getBoundingClientRect().left;
  const tabs = items.map((item) => {
    const rect = item.getBoundingClientRect();
    const icon = item.querySelector<HTMLElement>(".nav-icon")?.getBoundingClientRect();
    const slot = item.querySelector<HTMLElement>(".nav-label-slot")?.getBoundingClientRect();
    return {
      left: rect.left - origin,
      width: rect.width,
      iconLeft: (icon?.left ?? rect.left) - origin,
      labelLeft: (slot?.left ?? rect.left) - origin,
      labelWidth: slot?.width ?? 0,
    };
  });
  const activeIndex = items.findIndex((item) => item.getAttribute("aria-current") === "page");
  const pillRect = dock.querySelector<HTMLElement>(".ms-dock-pill")?.getBoundingClientRect() ?? null;
  return { items, tabs, activeIndex, pill: pillRect };
}

/** Start following a page swipe toward `direction`. Returns false (and paints
 *  nothing) when the dock has no tab that way. */
export function beginDockSwipe(root: HTMLElement | null, direction: DockSwipeDirection): boolean {
  const dock = dockIn(root);
  if (!dock) return false;
  clearDockSwipe(dock, "instant");
  const { items, tabs, activeIndex, pill } = measure(dock);
  if (activeIndex < 0 || !pill || pill.width <= 0) return false;
  const origin = dock.getBoundingClientRect().left;
  const plan = planDockSwipe(tabs, activeIndex, direction, { left: pill.left - origin, right: pill.right - origin });
  if (!plan) return false;
  active.set(dock, {
    items,
    plan,
    progress: 0,
    iconX: tabs.map((tab) => tab.iconLeft + origin),
    labelX: tabs.map((tab) => tab.labelLeft + origin),
  });
  dock.dataset.tabSwipe = direction;
  items[plan.activeIndex].dataset.swipeRole = "outgoing";
  items[plan.targetIndex].dataset.swipeRole = "incoming";
  paintDockSwipe(dock, 0);
  return true;
}

/** Paint the dock at swipe progress q. */
export function paintDockSwipe(root: HTMLElement | null, progress: number): void {
  const dock = dockIn(root);
  const swipe = dock ? active.get(dock) : undefined;
  if (!dock || !swipe) return;
  swipe.progress = clamp01(progress);
  const frame = dockSwipeFrame(swipe.plan, swipe.progress);
  dock.style.setProperty("--dock-swipe-pill-dl", `${frame.pillDl}px`);
  dock.style.setProperty("--dock-swipe-pill-dr", `${frame.pillDr}px`);
  swipe.items.forEach((item, index) => {
    item.style.setProperty("--dock-swipe-icon-tx", `${frame.iconTx[index] ?? 0}px`);
    item.style.setProperty("--dock-swipe-label-tx", `${frame.labelTx[index] ?? 0}px`);
    if (index === swipe.plan.activeIndex) {
      item.style.setProperty("--dock-swipe-label", String(frame.outLabel));
      item.style.setProperty("--dock-swipe-ink", String(frame.outInk));
    } else if (index === swipe.plan.targetIndex) {
      item.style.setProperty("--dock-swipe-label", String(frame.inLabel));
      item.style.setProperty("--dock-swipe-ink", String(frame.inInk));
    }
  });
}

/** Is the dock following a swipe right now? */
export function isDockSwiping(root: HTMLElement | null): boolean {
  const dock = dockIn(root);
  return Boolean(dock && active.has(dock));
}

/**
 * Stop following and hand the dock back to its own styles.
 *  - "cancel": the swipe went back. Everything eases from the painted frame
 *    back to rest.
 *  - "commit": the incoming tab is now the active one (call this in the
 *    layout effect of that render, before paint). Icons and labels ease from
 *    where the finger left them to their new places, and the pill's left and
 *    right edges carry on from the painted frame.
 *  - "instant": drop the frame with no motion.
 * A commit whose render did not make the target tab active settles as a cancel.
 */
export function clearDockSwipe(root: HTMLElement | null, mode: "cancel" | "commit" | "instant" = "cancel"): void {
  const dock = dockIn(root);
  if (!dock) return;
  const swipe = active.get(dock);
  active.delete(dock);
  stopRunning(dock);
  const items = swipe?.items ?? tabItems(dock);
  const committed = Boolean(swipe) && mode === "commit" &&
    items[swipe!.plan.targetIndex]?.getAttribute("aria-current") === "page";
  const settle = Boolean(swipe) && mode !== "instant";

  delete dock.dataset.tabSwipe;
  dock.style.removeProperty("--dock-swipe-pill-dl");
  dock.style.removeProperty("--dock-swipe-pill-dr");
  for (const item of items) {
    delete item.dataset.swipeRole;
    for (const name of TAB_VARS) item.style.removeProperty(name);
  }

  const timer = settleTimers.get(dock);
  if (timer != null) window.clearTimeout(timer);
  settleTimers.delete(dock);
  if (!settle || !swipe) {
    delete dock.dataset.tabSwipeSettle;
    return;
  }

  // The pill, the label fades and the inks settle on CSS transitions (the
  // settle flag drops their usual tab-change delays). Positions inside the
  // tabs settle here: from the painted offset back to zero after a cancel,
  // or, after a commit, from where the finger left them in the old layout.
  dock.dataset.tabSwipeSettle = committed ? "commit" : "cancel";
  settleTimers.set(dock, window.setTimeout(() => {
    settleTimers.delete(dock);
    delete dock.dataset.tabSwipeSettle;
  }, DOCK_SWIPE_SETTLE_MS + 40));

  const q = swipe.progress;
  const animations: Animation[] = [];
  const slide = (node: HTMLElement | null, paintedX: number, fallbackFrom: number) => {
    if (!node || typeof node.animate !== "function") return;
    // After a commit the tab has its new layout: start from where it was
    // painted, measured against where it now is, so nothing jumps even if
    // the prediction was a pixel out.
    const from = committed ? paintedX - node.getBoundingClientRect().left : fallbackFrom;
    if (!Number.isFinite(from) || Math.abs(from) < 0.5) return;
    animations.push(node.animate(
      [{ translate: `${from.toFixed(2)}px 0` }, { translate: "0px 0" }],
      { duration: DOCK_SWIPE_SETTLE_MS, easing: SETTLE_EASE },
    ));
  };
  items.forEach((item, index) => {
    const iconShift = swipe.plan.iconShift[index] ?? 0;
    const labelShift = swipe.plan.labelShift[index] ?? 0;
    slide(item.querySelector<HTMLElement>(".nav-icon"), swipe.iconX[index] + q * iconShift, q * iconShift);
    slide(item.querySelector<HTMLElement>(".nav-label-slot"), swipe.labelX[index] + q * labelShift, q * labelShift);
  });
  if (animations.length > 0) running.set(dock, animations);
}
