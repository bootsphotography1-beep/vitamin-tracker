import { Component, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, type ReactNode, type Ref, type TouchEvent } from "react";
import { LogMenu } from "./LogMenu";
import { useQuickAdd } from "./QuickAddContext";
import { createPortal, flushSync } from "react-dom";
import { useAppState } from "../state/AppStateContext";
import { haptic } from "../lib/haptics";
import { RouteFooterContext } from "./AppShell";
import { SearchScreen } from "./SearchScreen";
import { OrbitDetail } from "./orbit/OrbitDetail";
import { DeferredScreen } from "./DeferredScreen";
import { useReducedMotion } from "./motion/useReducedMotion";
import { createSheetSwipe, snapshotSheet, type SheetSwipe, type SheetSwipeMode } from "./motion/sheetSwipeBack";
import { MOTION_S_CURVE, MOTION_S_CURVE_RELEASE } from "./motion/motionTokens";
import { holdUntilPainted } from "./motion/holdUntilPainted";
import { sheetRouteTransitionActive } from "./motion/sheetRouteTransition";
import "../styles/v7/v7.css";
/* Kept in this position: log-food.css sets the sheet body padding the search and portion screens rely on, and its place in the cascade must not move. */
import "../styles/v7/log-food.css";
import "../styles/v7/search-v7.css";
import { CustomFoodScreen } from "./CustomFoodScreen";
import "../styles/v7/sheet-motion.css";
import { useT } from "../i18n";

/** Rise animations that mean "the sheet is still entering" (the later rule wins; both are listed so neither is cut). */
const RISE_ANIMATIONS = new Set(["mike-pull-up", "mike-sheet-rise-spring"]);
/** Same S-curve as the CSS rise (sheet-motion.css) for a rise resumed from a half-finished exit. */
const RESUME_EASING = MOTION_S_CURVE;
/** A new log dissolves the sheet over Today's log-to-ring card instead of cutting it (sheet-motion.css). */
const LOG_EXIT_MS = 280;
const RESUME_MAX_MS = 520;
/** How far the grab-bar pull must travel before releasing dismisses the sheet. */
const PULL_DISMISS_PX = 110;

/** Current vertical offset and opacity of a sheet that is mid-animation (read from computed style). */
function currentSheetPose(el: HTMLElement): { y: number; opacity: number } {
  try {
    const cs = window.getComputedStyle(el);
    const t = cs.transform;
    const y = t && t !== "none" && typeof DOMMatrixReadOnly === "function" ? new DOMMatrixReadOnly(t).m42 : 0;
    const opacity = Number.parseFloat(cs.opacity);
    return { y: Number.isFinite(y) ? Math.max(0, y) : 0, opacity: Number.isFinite(opacity) ? opacity : 1 };
  } catch {
    return { y: 0, opacity: 1 };
  }
}

type SheetSubRoute = "search" | "portion" | "custom";

const SUBROUTE_DEPTH: Record<SheetSubRoute, number> = {
  search: 0,
  portion: 1,
  custom: 1,
};

/** Controls Tab can reach inside a container (disabled and hidden ones are left out). */
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function focusablesIn(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0);
}

/** Runs `beforeLeave` while the previous route is still in the document. Only a class component can: React
 *  has already replaced the children by the time layout-effect cleanups run. */
class RouteSnapshot extends Component<{ route: SheetSubRoute | null; beforeLeave: (route: SheetSubRoute | null) => void }> {
  getSnapshotBeforeUpdate(prev: { route: SheetSubRoute | null }): null {
    if (prev.route !== this.props.route) this.props.beforeLeave(prev.route);
    return null;
  }
  componentDidUpdate(): void { /* required alongside getSnapshotBeforeUpdate */ }
  render(): ReactNode {
    return null;
  }
}

export interface AddFoodSheetProps {
  open: boolean;
  searchInputRef?: Ref<HTMLInputElement>;
  /** Set by the opener when the search field is to be focused once the sheet has risen. */
  focusSearchRef?: MutableRefObject<boolean>;
  /** Called right as the sheet starts closing so the bottom dock springs back up. */
  onClosing?: () => void;
}

/**
 * Full-screen iOS-style slide-up modal sheet for Add food (`+`), Search,
 * Barcode scan, Custom food, and the food detail (a new food, or a logged one opened to edit).
 *
 * - Rises smoothly from the bottom over the dock with a subtle spring overshoot.
 * - A modal dialog (`role="dialog"`, `aria-modal`): focus moves into it on open,
 *   Tab and Shift+Tab cycle inside it, and focus returns to the opening control
 *   on close. While open, the page and dock behind it are `inert` (the caller
 *   sets that); a dialog opened from inside the sheet is trapped the same way.
 * - Slides smoothly back down on close (marked `aria-hidden` while exiting so
 *   underlying Diary is immediately interactive and accessible).
 * - Supports interactive pull-down-to-dismiss when scrolled at the top.
 * - Steps inside the sheet (Search → Portion, Search → Custom food) push
 *   right-to-left and pop left-to-right cleanly.
 * - A swipe from the left edge goes back one screen: details slide off the
 *   results they came from, and a first screen slides off Today (sheetSwipeBack.ts).
 */
export function AddFoodSheet({ open, searchInputRef, focusSearchRef, onClosing }: AddFoodSheetProps) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const reduced = useReducedMotion();
  const quick = useQuickAdd();
  const compact = !open && quick?.request;
  const origin = open && quick?.origin.current;
  const [morphing, setMorphing] = useState(false);
  const [rendered, setRendered] = useState(open);
  /* "resuming" is the one commit in which a sheet that is still sliding out is
   * re-opened: it keeps its exit animation so the layout effect can read where
   * it is and rise from there instead of from the bottom edge. */
  const [phase, setPhase] = useState<"entering" | "open" | "exiting" | "resuming">(open ? "entering" : "exiting");
  const [prevOpen, setPrevOpen] = useState(open);
  /** The sheet left with the finger: it unmounts with its close, with no second exit. */
  const [swipedAway, setSwipedAway] = useState(false);
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);
  /** How the sheet leaves: the normal slide down, or the quick dissolve after a new log. */
  const [exitKind, setExitKind] = useState<"drop" | "log">("drop");


  const sheetRef = useRef<HTMLDivElement>(null);
  /** The control that had focus when the sheet opened; focus returns there on close. */
  const openerRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** A finger has been on the sheet since it opened: where it is scrolled is the person's choice. */
  const touched = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const onClosingRef = useRef(onClosing);
  onClosingRef.current = onClosing;
  const logMotionStarting = state.pendingLogMotion != null;
  const logMotionStartingRef = useRef(logMotionStarting);
  logMotionStartingRef.current = logMotionStarting;

  const subRoute: SheetSubRoute = state.search.open
    ? "search"
    : state.portion
      ? "portion"
      : "custom";

  /* Open → mount the shell and its entering class in the very commit that carries
   * `open` (adjusting state while rendering is committed together, before paint).
   * The old effect mounted the sheet one commit later and started the rise there. */
  if (open !== prevOpen) {
    setPrevOpen(open);
    setMorphing(Boolean(origin));
    if (open) {
      setRendered(true);
      setPhase(rendered && !origin ? "resuming" : "entering");
      setExitKind("drop");
      setSwipedAway(false);
    } else if (swipedAway) {
      setRendered(false);
    }
  }

  const prevSubRoute = useRef<SheetSubRoute | null>(null);
  /** Where the results list was scrolled, so a pop back from Food details lands on the
   *  same rows instead of jumping to the top. */
  const searchScroll = useRef(0);
  const subRouteRef = useRef(subRoute);
  subRouteRef.current = subRoute;
  const lastContentRef = useRef<{ node: ReactNode; route: SheetSubRoute } | null>(null);

  // Pull-down gesture state (zero React state updates during drag)
  const pull = useRef<{
    id: number;
    startY: number;
    startX: number;
    lastY: number;
    lastTime: number;
    vy: number;
    dy: number;
    active: boolean;
    /** Whether the drag has crossed the distance that commits a dismiss. */
    armed: boolean;
  } | null>(null);

  // Left-edge swipe-back gesture state (details -> results, first screen -> Today)
  const edgeBack = useRef<{
    id: number;
    mode: SheetSwipeMode;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    width: number;
    baseDx: number;
    vx: number;
    dx: number;
    active: boolean;
    /** Whether the drag has crossed the distance that commits the swipe back. */
    armed: boolean;
  } | null>(null);
  const suppressClickUntil = useRef(0);
  /** The push/pop animation on the body pane (engines without View Transitions). */
  const bodyAnim = useRef<Animation | null>(null);
  /** Moves the page with the finger and owns every inline style the drag writes. */
  const swipe = useRef<{ el: HTMLElement; control: SheetSwipe } | null>(null);
  /** The results as they looked when a screen was pushed over them: what a swipe back uncovers. */
  const resultsCopy = useRef<ReturnType<typeof snapshotSheet> | null>(null);
  /** A committed swipe is travelling to the edge; new touches wait for it. */
  const swipeCommitting = useRef(false);
  /** The next route change was already shown by the swipe, so nothing else may animate it. */
  const swipedBack = useRef(false);

  const canEdgeBackToSearch =
    open &&
    ((subRoute === "portion" && Boolean(state.portion?.fromSearch)) ||
      (subRoute === "custom" && Boolean(state.customFromSearch)));

  const swipeControl = (): SheetSwipe | null => {
    const el = sheetRef.current;
    if (!el) return null;
    if (swipe.current?.el !== el) swipe.current = { el, control: createSheetSwipe(el) };
    return swipe.current.control;
  };

  const beforeRouteLeaves = (route: SheetSubRoute | null) => {
    if (route !== "search" || !sheetRef.current || reduced) return;
    resultsCopy.current = snapshotSheet(sheetRef.current);
  };

  /** Cancel the body pane's running push/pop animation, if any. */
  const stopBodyAnim = () => {
    const anim = bodyAnim.current;
    bodyAnim.current = null;
    anim?.cancel();
  };

  // Lifecycle: the open side only records the opener (the sheet itself mounts during
  // render, see above); the close side hands focus back and slides the sheet out.
  useEffect(() => {
    if (open && !wasOpen.current) {
      wasOpen.current = true;
      searchScroll.current = 0;
      const active = document.activeElement;
      openerRef.current ??= active instanceof HTMLElement && active !== document.body ? active : null;
      return undefined;
    }
    if (!open && wasOpen.current) {
      wasOpen.current = false;
      if (focusSearchRef) focusSearchRef.current = false;
      onClosingRef.current?.();
      // Hand focus back to the control that opened the sheet. The caller releases
      // `inert` in the same commit, so the opener is reachable again.
      const opener = openerRef.current;
      openerRef.current = null;
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body || sheetRef.current?.contains(active))) {
        opener.focus({ preventScroll: true });
      } else if (active instanceof HTMLElement && sheetRef.current?.contains(active)) {
        active.blur();
      }
      resultsCopy.current = null;
      // Reduce Motion removes the sheet at once, and a swiped sheet has already left; otherwise a
      // manual close keeps the slide-down.
      if (reduced || swipedAway) {
        setRendered(false);
        setPhase("exiting");
        return;
      }
      if (logMotionStartingRef.current) {
        /* A new log starts the log-to-ring motion on Today. The sheet used to vanish
         * in one frame so it could not sit over the entering food card; it now
         * dissolves on the S-curve (sheet-motion.css), quick enough that the card
         * rises through it. */
        setExitKind("log");
        setPhase("exiting");
        const timer = window.setTimeout(() => setRendered(false), LOG_EXIT_MS);
        return () => window.clearTimeout(timer);
      }
      setExitKind("drop");
      setPhase("exiting");
      const timer = window.setTimeout(() => setRendered(false), 440);
      return () => window.clearTimeout(timer);
    }
    return undefined;
    // `swipedAway` is set in the same update that closes the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reduced]);

  useEffect(() => () => swipe.current?.control.reset(), []);

  /* Once a swipe is under way the page must not also scroll. React's touch listeners are passive,
   * so this one is attached directly. */
  useEffect(() => {
    const el = sheetRef.current;
    if (!rendered || !el) return undefined;
    const hold = (event: globalThis.TouchEvent) => {
      const eb = edgeBack.current;
      const touch = event.touches[0];
      if (!eb || !touch || !event.cancelable) return;
      if (eb.active || touch.clientX - eb.startX > Math.abs(touch.clientY - eb.startY) * 1.1) event.preventDefault();
    };
    el.addEventListener("touchmove", hold, { passive: false });
    return () => el.removeEventListener("touchmove", hold);
  }, [rendered]);

  // The compact and full stages share the keyed shell. Unclip from its actual
  // presentation bounds, including a partly dragged sheet or an inline tray.
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!origin || !el || !quick) return;
    quick.origin.current = null;
    openerRef.current = origin.request.trigger;
    const from = origin.bounds;
    // Measure in the final coordinate space before moving the parent.
    const to = el.getBoundingClientRect();
    const field = el.querySelector<HTMLElement>(".orb-search-row");
    const target = field?.getBoundingClientRect();
    const duration = reduced ? 120 : 360;
    const options = { duration, easing: MOTION_S_CURVE };
    const motion = !reduced && el.animate?.([
      { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)`,
        clipPath: `inset(0px ${to.width - from.width}px ${to.height - from.height}px 0px round 26px)` },
      { transform: "translate(0px, 0px)", clipPath: "inset(0px 0px 0px 0px round 28px 28px 0px 0px)" },
    ], options);
    // Keep the compact labels until the incoming field and rows are visible.
    // The copy is inert and removed even if navigation interrupts the morph.
    const outgoing = origin.previous;
    const incoming: Animation[] = [];
    if (typeof el.animate === "function") {
      outgoing.classList.add("qa-outgoing");
      if (origin.request.variant === "B" && origin.request.card) outgoing.style.padding = "0";
      if (origin.request.variant === "C") outgoing.style.padding = "0 24px 12px";
      outgoing.style.width = from.width + "px";
      el.appendChild(outgoing);
      const fadeIn = [{ opacity: 0 }, { opacity: 0, offset: 0.28 }, { opacity: 1 }];
      if (field && target?.width && !reduced) {
        // Move the live field independently of the labels. Two overlapping
        // copies of the placeholder are distracting as the keyboard comes up.
        const x = origin.field.left - from.left - (target.left - to.left);
        const y = origin.field.top - from.top - (target.top - to.top);
        outgoing.querySelector<HTMLElement>(".qa-search")!.style.visibility = "hidden";
        incoming.push(field.animate([
          { transform: `translate(${x}px, ${y}px) scaleX(${origin.field.width / target.width})`, transformOrigin: "left" },
          { transform: "translate(0px, 0px) scaleX(1)", transformOrigin: "left" },
        ], options));
        el.querySelectorAll(".orb-search-head, .afs-chips, .orb-results, .mike-add-sheet-grab-bar, .afs-field-button")
          .forEach(node => incoming.push(node.animate(fadeIn, options)));
      } else if (scrollRef.current) {
        incoming.push(scrollRef.current.animate(fadeIn, options));
      }
      outgoing.animate([{ opacity: 1 }, { opacity: 0, offset: 0.36 }, { opacity: 0 }], { ...options, fill: "forwards" });
    }
    const finish = () => {
      outgoing.remove();
      setPhase(current => current === "entering" ? "open" : current);
    };
    const timer = window.setTimeout(finish, motion ? 1000 : duration);
    if (motion) void motion.finished.then(finish, () => {});
    return () => {
      window.clearTimeout(timer);
      outgoing.remove();
      if (motion) motion.cancel();
      incoming.forEach(animation => animation.cancel());
    };
  }, [open]);

  /* Entering → open only once the rise has really finished. The old wall-clock
   * timer (590 ms from the effect) raced the 520 ms CSS animation: a rise that
   * started late was cut when the class dropped. The class is only there so a
   * finished sheet can take the swipe-to-dismiss inline transform (a running
   * animation overrides it); removing it at the end changes nothing visible. */
  useLayoutEffect(() => {
    if (phase !== "entering" || morphing) return;
    const el = sheetRef.current;
    let done = false;
    const timers: number[] = [];
    const finish = () => {
      if (done) return;
      done = true;
      setPhase((current) => (current === "entering" ? "open" : current));
    };
    const rises = el && typeof el.getAnimations === "function"
      ? el.getAnimations().filter((a) => "animationName" in a && RISE_ANIMATIONS.has((a as CSSAnimation).animationName))
      : [];
    if (rises.length > 0) {
      void Promise.allSettled(rises.map((a) => a.finished)).then(finish);
      timers.push(window.setTimeout(finish, 1600));
    } else {
      // No Web Animations (or no rise running: reduced motion, old engine).
      timers.push(window.setTimeout(finish, reduced ? 16 : 590));
    }
    return () => {
      done = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [phase, reduced]);

  /* Re-opened while still sliding out: rise from where the sheet is now, once. */
  useLayoutEffect(() => {
    if (phase !== "resuming") return;
    const el = sheetRef.current;
    el?.style.removeProperty("--sheet-drop-from");
    if (el && !reduced && typeof el.animate === "function") {
      const { y, opacity } = currentSheetPose(el);
      if (y > 0.5) {
        const height = el.offsetHeight || window.innerHeight || 1;
        el.animate(
          [
            { transform: `translate3d(0, ${y.toFixed(1)}px, 0)`, opacity },
            { transform: "translate3d(0, 0, 0)", opacity: 1 },
          ],
          { duration: Math.max(200, Math.round(RESUME_MAX_MS * Math.min(1, y / height))), easing: RESUME_EASING },
        );
      }
    }
    setPhase("open");
  }, [phase, reduced]);

  // Every open starts at the top, also a sheet re-opened while still sliding out.
  useLayoutEffect(() => {
    if (!open) return;
    touched.current = false;
    searchScroll.current = 0;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [open]);

  /* The rise has finished. Undo anything the browser or keyboard shifted while the sheet was
   * moving, then focus the search field if the opener asked for it: the keyboard now rises
   * under a sheet that is already in place, so nothing is shoved. */
  useEffect(() => {
    if (!open || phase !== "open") return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    if (!touched.current && subRouteRef.current === "search") {
      sheet.scrollTop = 0;
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    }
    if (focusSearchRef?.current) {
      focusSearchRef.current = false;
      const active = document.activeElement;
      // Someone already moved on inside the sheet (a tab, the scanner): leave focus with them.
      const movedOn = active !== sheet && active !== null && sheet.contains(active);
      if (!movedOn) sheet.querySelector<HTMLInputElement>("#food-search")?.focus({ preventScroll: true });
    }
    // A field focused during the rise is brought above the keyboard now (App.tsx).
    document.dispatchEvent(new Event("mike:reveal-focused"));
  }, [open, phase, focusSearchRef]);

  // In a browser the dock focuses the field directly in its tap handler. For other entries
  // and on content changes, move focus inside if it has no active control.
  useEffect(() => {
    if (!open || !rendered) return;
    const el = sheetRef.current;
    if (!el) return;
    const active = document.activeElement;
    if (active && el.contains(active)) return;
    el.focus({ preventScroll: true });
  }, [open, rendered, subRoute]);

  // Directional horizontal push/pop between screens INSIDE the sheet
  useLayoutEffect(() => {
    const from = prevSubRoute.current;
    prevSubRoute.current = open ? subRoute : null;
    const swiped = swipedBack.current;
    swipedBack.current = false;
    if (!open || !from || from === subRoute) return;
    // The page under the finger is gone: a drag still in progress must not move the new one.
    edgeBack.current = null;
    const pushing = SUBROUTE_DEPTH[subRoute] > SUBROUTE_DEPTH[from];
    // A pop back to the results lands where the list was; a push starts at the top.
    const pane = scrollRef.current;
    const returning = !pushing && subRoute === "search";
    if (pane) {
      // The results were already on screen once: they come back whole, without their first-time rise.
      if (returning) pane.setAttribute("data-returned", "");
      else pane.removeAttribute("data-returned");
      pane.scrollTop = returning ? searchScroll.current : 0;
    }
    // A View Transition is already moving both screens (sheetRouteTransition.ts), or the finger did.
    if (reduced || swiped || sheetRouteTransitionActive()) return;
    swipe.current?.control.reset();

    const el = bodyRef.current;
    if (!el) return;
    /* One S-curve per move, no overshoot keyframe: the old -5px / +4px bounce read as a
     * snap at the end of every push and pop (MTG-98). Pixel offsets, not percentages,
     * so WKWebView keeps the move on the compositor. */
    const width = sheetRef.current?.clientWidth || window.innerWidth || 390;
    const keyframes: Keyframe[] = pushing
      ? [
          { opacity: 0.94, transform: `translate3d(${Math.round(width * 0.62)}px, 0, 0)` },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ]
      : [
          { opacity: 0.9, transform: `translate3d(${-Math.round(width * 0.24)}px, 0, 0)` },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ];
    stopBodyAnim();
    const anim = el.animate?.(keyframes, {
      duration: pushing ? 340 : 300,
      easing: MOTION_S_CURVE,
    });
    if (anim) {
      bodyAnim.current = anim;
      holdUntilPainted([anim]);
    }
    return () => {
      if (bodyAnim.current === anim) bodyAnim.current = null;
      anim?.cancel();
    };
  }, [subRoute, open, reduced]);

  const dismissSheet = () => {
    if (state.search.open) {
      dispatch({ type: "closeSearch" });
    } else if (state.portion) {
      dispatch({ type: "closePortion" });
    } else if (state.customOpen) {
      dispatch({ type: "closeCustom" });
    }
  };

  /** The swipe has uncovered the results: make them live under the copy, then drop the copy. */
  const popToResults = () => {
    const at = searchScroll.current;
    swipedBack.current = true;
    flushSync(() => dispatch({ type: "backToSearch" }));
    swipedBack.current = false;
    const control = swipe.current?.control;
    const copied = resultsCopy.current?.node.querySelectorAll(".search-result-wrap").length ?? 0;
    resultsCopy.current = null;
    control?.handOff(() => {
      const pane = scrollRef.current;
      if (!pane || subRouteRef.current !== "search") return true;
      if (pane.querySelectorAll(".search-result-wrap").length < copied) return false;
      // Rows that arrived a frame late clamped the restored offset.
      if (Math.abs(pane.scrollTop - at) > 1 && pane.scrollHeight - pane.clientHeight >= at) pane.scrollTop = at;
      return true;
    });
  };

  /** The swipe has taken the whole sheet off Today: close it with nothing left to animate. */
  const swipeAway = () => {
    flushSync(() => {
      setSwipedAway(true);
      dismissSheet();
    });
    swipe.current?.control.reset();
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    touched.current = true;
    pull.current = null;
    // The second touchstart arrives before the next move, sometimes with no move at all.
    if (edgeBack.current?.active) swipeControl()?.settle(edgeBack.current.dx);
    edgeBack.current = null;
    if (swipeCommitting.current) return;
    if (!open || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const target = event.target as Element | null;
    // React also delivers touches from menus and dialogs portalled out of the sheet: they are not on this page.
    if (target && !event.currentTarget.contains(target)) return;
    // The sheet is itself role="dialog", so only a dialog nested inside it stops gestures.
    const nestedDialog = target?.closest("dialog[open], [role='dialog'], [role='alertdialog']");
    if (nestedDialog && nestedDialog !== sheetRef.current) return;
    if (target?.closest("[role='listbox'], [role='slider']")) return;

    const t = event.touches[0];
    const now = performance.now();

    // A left-edge swipe goes back one screen from any scroll offset, also with a field under the finger
    // or the keyboard up. A sheet still rising has its own animation on the transform a dismiss would use.
    if (t.clientX <= 40 && (canEdgeBackToSearch || phase === "open")) {
      edgeBack.current = {
        id: t.identifier,
        mode: canEdgeBackToSearch ? "pop" : "dismiss",
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastTime: now,
        width: sheetRef.current?.clientWidth || window.innerWidth || 390,
        baseDx: 0,
        vx: 0,
        dx: 0,
        active: false,
        armed: false,
      };
    }

    if (target?.closest("input, textarea, [contenteditable]")) return;

    const scroller = scrollRef.current;
    const onGrabBar = Boolean(target?.closest(".mike-add-sheet-grab-bar"));
    if (!onGrabBar && scroller && scroller.scrollTop > 2) return;

    pull.current = {
      id: t.identifier,
      startY: t.clientY,
      startX: t.clientX,
      lastY: t.clientY,
      lastTime: now,
      vy: 0,
      dy: 0,
      active: false,
      armed: false,
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) {
      const eb = edgeBack.current;
      edgeBack.current = null;
      // A second finger interrupts the drag: settle from the finger position
      // instead of snapping the pane back.
      if (eb?.active) {
        pull.current = null;
        swipeControl()?.settle(eb.dx);
      }
      return;
    }
    const t = event.touches[0];

    const eb = edgeBack.current;
    if (eb && t.identifier === eb.id) {
      const dx = t.clientX - eb.startX;
      const dy = t.clientY - eb.startY;
      if (!eb.active) {
        if (dx < -8 || (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx))) {
          edgeBack.current = null;
        } else if (dx > 8 && dx > Math.abs(dy) * 1.1) {
          eb.active = true;
          pull.current = null;
          stopBodyAnim();
          eb.baseDx = reduced ? 0 : swipeControl()?.begin(eb.mode, eb.width, resultsCopy.current) ?? 0;
        }
      }
      if (eb.active) {
        event.stopPropagation();
        const now = performance.now();
        eb.vx = (t.clientX - eb.lastX) / Math.max(1, now - eb.lastTime);
        eb.lastX = t.clientX;
        eb.lastTime = now;
        eb.dx = Math.max(0, Math.min(eb.width, eb.baseDx + dx));
        // One tick each way over the distance that commits the swipe back.
        const armed = eb.dx >= eb.width * 0.25;
        if (armed !== eb.armed) {
          eb.armed = armed;
          haptic("selection");
        }
        if (!reduced) swipeControl()?.move(eb.dx);
        return;
      }
    }

    const p = pull.current;
    if (!p || t.identifier !== p.id) return;

    const dy = t.clientY - p.startY;
    const dx = t.clientX - p.startX;
    if (!p.active) {
      if (dy < -8 || Math.abs(dx) > Math.abs(dy) * 1.1) {
        pull.current = null;
        return;
      }
      if (dy > 14 && dy > Math.abs(dx) * 1.3) {
        p.active = true;
        edgeBack.current = null;
      } else {
        return;
      }
    }

    const now = performance.now();
    p.vy = (t.clientY - p.lastY) / Math.max(1, now - p.lastTime);
    p.lastY = t.clientY;
    p.lastTime = now;
    p.dy = Math.max(0, dy);
    // One tick each way over the distance that commits the dismiss.
    const armed = p.dy >= PULL_DISMISS_PX;
    if (armed !== p.armed) {
      p.armed = armed;
      haptic("selection");
    }
    if (!reduced && sheetRef.current) {
      sheetRef.current.style.transform = `translate3d(0, ${p.dy.toFixed(1)}px, 0)`;
    }
  };

  const finishTouch = (cancelled: boolean) => {
    const eb = edgeBack.current;
    edgeBack.current = null;
    if (eb?.active) {
      pull.current = null;
      /* A finger that rested before release has no fling: a velocity sampled more
       * than a moment ago is stale and must not commit the swipe. */
      const effectiveVx = performance.now() - eb.lastTime > 120 ? 0 : eb.vx;
      const shouldBack = !cancelled && (eb.dx >= eb.width * 0.25 || (effectiveVx > 0.35 && eb.dx >= 32));
      if (shouldBack) {
        suppressClickUntil.current = Date.now() + 400;
        // A drag that crossed the commit distance already ticked on the way
        // over; only a flick that commits without crossing ticks here.
        if (!eb.armed) haptic("selection");
        // The page is leaving: put the keyboard away with it.
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== sheetRef.current && sheetRef.current?.contains(active)) active.blur();
        const land = () => {
          swipeCommitting.current = false;
          // A link or a notification closed the sheet while the page was still leaving: nothing to go back to.
          if (!wasOpen.current || !sheetRef.current?.isConnected) return;
          if (eb.mode === "pop") popToResults();
          else swipeAway();
        };
        const control = reduced ? null : swipeControl();
        if (!control) {
          land();
          return;
        }
        // The page carries on from the finger to the edge; the route changes once it has gone.
        swipeCommitting.current = true;
        control.commit(eb.dx, effectiveVx, land);
      } else if (!reduced) {
        swipeControl()?.settle(eb.dx);
      }
      return;
    }

    const p = pull.current;
    pull.current = null;
    const el = sheetRef.current;
    if (!p || !p.active || !el) return;

    const shouldClose = !cancelled && (p.dy >= PULL_DISMISS_PX || (p.vy > 0.55 && p.dy >= 48));
    if (shouldClose) {
      // A pull that crossed the dismiss distance already ticked on the way
      // over; only a flick that commits without crossing ticks here.
      if (!p.armed) haptic("selection");
      // The drop starts where the finger let go, not back at the top.
      el.style.setProperty("--sheet-drop-from", `${p.dy.toFixed(1)}px`);
      el.style.removeProperty("transform");
      dismissSheet();
    } else if (!reduced) {
      const anim = el.animate?.(
        [
          { transform: `translate3d(0, ${p.dy}px, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        { duration: 300, easing: MOTION_S_CURVE_RELEASE },
      );
      if (anim) anim.onfinish = () => el.style.removeProperty("transform");
      else el.style.removeProperty("transform");
    }
  };

  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickUntil.current <= Date.now()) return;
    suppressClickUntil.current = 0;
    event.preventDefault();
    event.stopPropagation();
  };

  /**
   * Escape closes the sheet the way its Close control does (WAI-ARIA dialog pattern). A nested
   * dialog that holds focus (scanner, exit alert, discard alert) owns Escape and closes first,
   * and an IME composition in the search field keeps its Escape.
   */
  const onSheetEscape = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const sheetEl = sheetRef.current;
    const active = document.activeElement as HTMLElement | null;
    if (!sheetEl || !active || !sheetEl.contains(active)) return;
    const nested = active.closest<HTMLElement>("dialog, [role='dialog'], [role='alertdialog']");
    if (nested && nested !== sheetEl) return;
    event.preventDefault();
    const close = sheetEl.querySelector<HTMLButtonElement>(".mike-add-sheet-scroll .mike-close-btn:not([disabled])");
    if (close) close.click();
    else dismissSheet();
  };

  /** Tab and Shift+Tab cycle inside the sheet, or inside the nested dialog that holds focus. */
  const onSheetKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (open && phase !== "exiting") onSheetEscape(event);
      return;
    }
    if (event.key !== "Tab" || !open) return;
    const sheetEl = sheetRef.current;
    const active = document.activeElement as HTMLElement | null;
    // Focus outside the sheet (the page, or a dialog portalled to the body) is not ours to move.
    if (!sheetEl || !active || !sheetEl.contains(active)) return;
    const nested = active.closest<HTMLElement>("dialog, [role='dialog'], [role='alertdialog']");
    const scope = nested && nested !== sheetEl && sheetEl.contains(nested) ? nested : sheetEl;
    const items = focusablesIn(scope);
    if (items.length === 0) {
      event.preventDefault();
      sheetEl.focus({ preventScroll: true });
      return;
    }
    const index = items.indexOf(active);
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      }
    } else if (index === -1 || index === items.length - 1) {
      event.preventDefault();
      items[0].focus({ preventScroll: true });
    }
  };

  if (compact && quick) {
    const inline = compact.variant === "B" && compact.card;
    const panel = (
      <div key="surface" ref={sheetRef} className="qa-panel" data-variant={compact.variant} data-inline={inline ? "true" : undefined}>
        <LogMenu request={compact} focusSearch={(defer) => { if (focusSearchRef) focusSearchRef.current = defer; }} />
      </div>
    );
    if (inline) return createPortal(panel, inline);
    return (
      <RouteFooterContext.Provider value={null}>
        <div key="backdrop" className="qa-backdrop" data-testid="log-menu-scrim" aria-hidden="true" />
        {panel}
      </RouteFooterContext.Provider>
    );
  }
  if (!rendered) return null;

  const activeContent = open ? (
    state.search.open ? (
      <SearchScreen inputRef={searchInputRef} />
    ) : state.portion ? (
      <OrbitDetail />
    ) : state.customOpen ? (
      <CustomFoodScreen mobile />
    ) : null
  ) : null;

  if (open && activeContent) {
    lastContentRef.current = { node: activeContent, route: subRoute };
  }

  const isExiting = !open || phase === "exiting" || phase === "resuming";
  const visibleRoute = open ? subRoute : lastContentRef.current?.route;

  return (
    <RouteFooterContext.Provider value={footerEl}>
      <RouteSnapshot route={open ? subRoute : null} beforeLeave={beforeRouteLeaves} />
      <div
        key="backdrop"
        className={`mike-add-sheet-backdrop${open ? " is-open" : ""}`}
        aria-hidden="true"
      />
      <div
        key="surface"
        ref={sheetRef}
        className={`mike-add-sheet${visibleRoute === "portion" || visibleRoute === "search" ? " v7" : ""}${phase === "entering" ? " is-entering" : ""}${isExiting ? " is-exiting" : ""}`}
        data-testid="mike-add-sheet"
        data-sheet-route={visibleRoute}
        data-exit={isExiting && exitKind === "log" ? "log" : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={visibleRoute === "portion" && state.portion?.entryId ? t("Edit entry") : t("Add food")}
        tabIndex={-1}
        style={{ outline: "none", animation: morphing && phase === "entering" ? "none" : undefined }}
        aria-hidden={isExiting || undefined}
        onKeyDown={onSheetKeyDown}
        onClickCapture={onClickCapture}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={() => finishTouch(false)}
        onTouchCancel={() => finishTouch(true)}
      >
        <div className="mike-add-sheet-grab-bar" aria-hidden="true">
          <span className="mike-add-sheet-grab-pill" />
        </div>
        <div
          ref={scrollRef}
          className="mike-add-sheet-scroll scroll-viewport"
          onScroll={(event) => {
            if (subRouteRef.current === "search") searchScroll.current = event.currentTarget.scrollTop;
          }}
        >
          <div ref={bodyRef} className="mike-add-sheet-body">
            <DeferredScreen>
              <div className="tab-panel" data-enter={false}>
                {open ? activeContent : lastContentRef.current?.node}
              </div>
            </DeferredScreen>
          </div>
        </div>
        <div
          ref={setFooterEl}
          className="mike-add-sheet-footer"
          data-testid="mike-add-sheet-footer"
        />
      </div>
    </RouteFooterContext.Provider>
  );
}
