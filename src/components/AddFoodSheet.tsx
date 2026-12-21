import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref, type TouchEvent } from "react";
import { useAppState } from "../state/AppStateContext";
import { haptic } from "../lib/haptics";
import { RouteFooterContext } from "./AppShell";
import { SearchScreen } from "./SearchScreen";
import { PortionScreen } from "./PortionScreen";
import { DeferredScreen } from "./DeferredScreen";
import { useReducedMotion } from "./motion/useReducedMotion";
import { readTranslateX, swipeDurationMs } from "./motion/swipeMotion";
import { MOTION_S_CURVE, MOTION_S_CURVE_RELEASE } from "./motion/motionTokens";
import { holdUntilPainted } from "./motion/holdUntilPainted";
import { runSheetRoute, sheetRouteTransitionActive } from "./motion/sheetRouteTransition";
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

export interface AddFoodSheetProps {
  open: boolean;
  searchInputRef?: Ref<HTMLInputElement>;
  /** Called right as the sheet starts closing so the bottom dock springs back up. */
  onClosing?: () => void;
}

/**
 * Full-screen iOS-style slide-up modal sheet for Add food (`+`), Search,
 * Barcode scan, Custom food, and new-entry Portion.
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
 */
export function AddFoodSheet({ open, searchInputRef, onClosing }: AddFoodSheetProps) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const reduced = useReducedMotion();
  const [rendered, setRendered] = useState(open);
  /* "resuming" is the one commit in which a sheet that is still sliding out is
   * re-opened: it keeps its exit animation so the layout effect can read where
   * it is and rise from there instead of from the bottom edge. */
  const [phase, setPhase] = useState<"entering" | "open" | "exiting" | "resuming">(open ? "entering" : "exiting");
  const [prevOpen, setPrevOpen] = useState(open);
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);
  /** How the sheet leaves: the normal slide down, or the quick dissolve after a new log. */
  const [exitKind, setExitKind] = useState<"drop" | "log">("drop");

  const sheetRef = useRef<HTMLDivElement>(null);
  /** The control that had focus when the sheet opened; focus returns there on close. */
  const openerRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const onClosingRef = useRef(onClosing);
  onClosingRef.current = onClosing;
  const logMotionStarting = state.pendingLogMotion != null;
  const logMotionStartingRef = useRef(logMotionStarting);
  logMotionStartingRef.current = logMotionStarting;

  const subRoute: SheetSubRoute = state.search.open
    ? "search"
    : state.portion && !state.portion.entryId
      ? "portion"
      : "custom";

  /* Open → mount the shell and its entering class in the very commit that carries
   * `open` (adjusting state while rendering is committed together, before paint).
   * The old effect mounted the sheet one commit later and started the rise there. */
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setRendered(true);
      setPhase(rendered ? "resuming" : "entering");
      setExitKind("drop");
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
  } | null>(null);

  // Left-edge swipe-back gesture state (Portion / Custom -> Search results)
  const edgeBack = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    width: number;
    baseDx: number;
    vx: number;
    dx: number;
    active: boolean;
  } | null>(null);
  const suppressClickUntil = useRef(0);
  /** Push/pop and edge-settle animations on the body pane, tracked so a new drag can
   *  cancel them: a running animation overrides the drag's inline transform. */
  const bodyAnim = useRef<Animation | null>(null);
  /** Finger position handed to the pop animation when an edge-back commits, so the
   *  incoming pane releases from where the drag was let go instead of a fixed offset. */
  const edgeRelease = useRef<{ dx: number; width: number; vx: number } | null>(null);

  const canEdgeBackToSearch =
    open &&
    ((subRoute === "portion" && Boolean(state.portion?.fromSearch)) ||
      (subRoute === "custom" && Boolean(state.customFromSearch)));

  /** Cancel the body pane's running push/pop or settle animation, if any. */
  const stopBodyAnim = () => {
    const anim = bodyAnim.current;
    bodyAnim.current = null;
    anim?.cancel();
  };

  // The drag already owns the inline transform. Start its return from the
  // last painted offset and let a subsequent drag interrupt the animation.
  const settleBody = (fromDx: number) => {
    const body = bodyRef.current;
    if (!body) return;
    stopBodyAnim();
    const fromOpacity = Number(body.style.opacity || 1);
    body.style.removeProperty("transform");
    body.style.removeProperty("opacity");
    if (reduced || (fromDx <= 0.5 && fromOpacity >= 0.995) || typeof body.animate !== "function") return;
    const anim = body.animate(
      [
        { transform: `translate3d(${fromDx.toFixed(1)}px, 0, 0)`, opacity: fromOpacity },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      { duration: 240, easing: MOTION_S_CURVE_RELEASE },
    );
    bodyAnim.current = anim;
    const clear = () => {
      // A newer drag or animation owns the pane now; leave its inline styles alone.
      if (bodyAnim.current !== anim) return;
      bodyAnim.current = null;
      body.style.removeProperty("transform");
      body.style.removeProperty("opacity");
    };
    anim.addEventListener?.("finish", clear, { once: true });
    anim.addEventListener?.("cancel", clear, { once: true });
  };

  // Lifecycle: the open side only records the opener (the sheet itself mounts during
  // render, see above); the close side hands focus back and slides the sheet out.
  useEffect(() => {
    if (open && !wasOpen.current) {
      wasOpen.current = true;
      searchScroll.current = 0;
      const active = document.activeElement;
      openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      return undefined;
    }
    if (!open && wasOpen.current) {
      wasOpen.current = false;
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
      // Reduce Motion removes the sheet at once; otherwise a manual close keeps the slide-down.
      if (reduced) {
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
  }, [open, reduced]);

  /* Entering → open only once the rise has really finished. The old wall-clock
   * timer (590 ms from the effect) raced the 520 ms CSS animation: a rise that
   * started late was cut when the class dropped. The class is only there so a
   * finished sheet can take the swipe-to-dismiss inline transform (a running
   * animation overrides it); removing it at the end changes nothing visible. */
  useLayoutEffect(() => {
    if (phase !== "entering") return;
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

  // The dock focuses the field directly in its tap handler. For other entries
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
    const release = edgeRelease.current;
    edgeRelease.current = null;
    if (!open || !from || from === subRoute) return;
    const pushing = SUBROUTE_DEPTH[subRoute] > SUBROUTE_DEPTH[from];
    // A pop back to the results lands where the list was; a push starts at the top.
    if (scrollRef.current) scrollRef.current.scrollTop = !pushing && subRoute === "search" ? searchScroll.current : 0;
    // A View Transition is already moving both screens (sheetRouteTransition.ts).
    if (reduced || sheetRouteTransitionActive()) return;

    const el = bodyRef.current;
    if (!el) return;
    /* An edge-back commit releases from the finger position: the incoming pane
     * starts at the parallax offset the drag had reached (scaled by the remaining
     * distance) instead of the fixed -18%, and settles in a duration that matches
     * the release distance and velocity. */
    const releaseProgress = release ? Math.max(0, Math.min(1, release.dx / Math.max(1, release.width))) : 0;
    /* One S-curve per move, no overshoot keyframe: the old -5px / +4px bounce read as a
     * snap at the end of every push and pop (MTG-98). Pixel offsets, not percentages,
     * so WKWebView keeps the move on the compositor. */
    const width = sheetRef.current?.clientWidth || window.innerWidth || 390;
    const keyframes: Keyframe[] = pushing
      ? [
          { opacity: 0.94, transform: `translate3d(${Math.round(width * 0.62)}px, 0, 0)` },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ]
      : release
        ? [
            {
              opacity: 0.94 + 0.06 * releaseProgress,
              transform: `translate3d(${(-0.18 * release.width * (1 - releaseProgress)).toFixed(1)}px, 0, 0)`,
            },
            { opacity: 1, transform: "translate3d(0, 0, 0)" },
          ]
        : [
            { opacity: 0.9, transform: `translate3d(${-Math.round(width * 0.24)}px, 0, 0)` },
            { opacity: 1, transform: "translate3d(0, 0, 0)" },
          ];
    stopBodyAnim();
    const anim = el.animate?.(keyframes, {
      duration: pushing ? 340 : release ? swipeDurationMs(release.dx, release.width, release.vx) : 300,
      easing: release ? MOTION_S_CURVE_RELEASE : MOTION_S_CURVE,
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
    } else if (state.portion && !state.portion.entryId) {
      dispatch({ type: "closePortion" });
    } else if (state.customOpen) {
      dispatch({ type: "closeCustom" });
    }
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    pull.current = null;
    // The second touchstart arrives before the next move, sometimes with no move at all.
    if (edgeBack.current?.active) settleBody(edgeBack.current.dx);
    edgeBack.current = null;
    edgeRelease.current = null;
    if (!open || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const target = event.target as Element | null;
    // The sheet is itself role="dialog", so only a dialog nested inside it stops gestures.
    const nestedDialog = target?.closest("dialog[open], [role='dialog'], [role='alertdialog']");
    if (nestedDialog && nestedDialog !== sheetRef.current) return;
    if (target?.closest("input, textarea, [contenteditable], [role='listbox'], [role='slider']")) return;

    const t = event.touches[0];
    const now = performance.now();

    // Left-edge swipe back from food detail (or custom food) to search results works at any scroll offset.
    if (canEdgeBackToSearch && t.clientX <= 40) {
      edgeBack.current = {
        id: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastTime: now,
        width: sheetRef.current?.clientWidth || window.innerWidth || 390,
        baseDx: 0,
        vx: 0,
        dx: 0,
        active: false,
      };
    }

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
        settleBody(eb.dx);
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
          // Read the painted position before cancelling an in-flight push or settle.
          const body = bodyRef.current;
          eb.baseDx = body ? Math.max(0, Math.min(eb.width, readTranslateX(body, eb.width))) : 0;
          stopBodyAnim();
        }
      }
      if (eb.active) {
        event.stopPropagation();
        const now = performance.now();
        eb.vx = (t.clientX - eb.lastX) / Math.max(1, now - eb.lastTime);
        eb.lastX = t.clientX;
        eb.lastTime = now;
        eb.dx = Math.max(0, Math.min(eb.width, eb.baseDx + dx));
        if (!reduced && bodyRef.current) {
          const progress = eb.dx / Math.max(1, eb.width);
          bodyRef.current.style.transform = `translate3d(${eb.dx.toFixed(1)}px, 0, 0)`;
          bodyRef.current.style.opacity = `${(1 - progress * 0.14).toFixed(3)}`;
        }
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
    if (!reduced && sheetRef.current) {
      sheetRef.current.style.transform = `translate3d(0, ${p.dy.toFixed(1)}px, 0)`;
    }
  };

  const finishTouch = (cancelled: boolean) => {
    const eb = edgeBack.current;
    edgeBack.current = null;
    if (eb?.active) {
      pull.current = null;
      const body = bodyRef.current;
      /* A finger that rested before release has no fling: a velocity sampled more
       * than a moment ago is stale and must not commit the swipe. */
      const effectiveVx = performance.now() - eb.lastTime > 120 ? 0 : eb.vx;
      const shouldBack = !cancelled && (eb.dx >= eb.width * 0.25 || (effectiveVx > 0.35 && eb.dx >= 32));
      if (shouldBack) {
        suppressClickUntil.current = Date.now() + 400;
        haptic("selection");
        // Hand the finger position to the pop animation so the incoming pane
        // releases from where the drag was let go, not from a fixed offset.
        edgeRelease.current = { dx: eb.dx, width: eb.width, vx: effectiveVx };
        // With View Transitions the dragged page keeps going from the finger while the
        // results glide in under it; the drag styles are cleared inside the update so
        // the old picture is taken where the finger left the page.
        runSheetRoute("pop", () => dispatch({ type: "backToSearch" }), {
          release: { dx: eb.dx, width: eb.width, vx: effectiveVx },
          prepare: () => {
            body?.style.removeProperty("transform");
            body?.style.removeProperty("opacity");
          },
        });
      } else {
        settleBody(eb.dx);
      }
      return;
    }

    const p = pull.current;
    pull.current = null;
    const el = sheetRef.current;
    if (!p || !p.active || !el) return;

    const shouldClose = !cancelled && (p.dy >= 110 || (p.vy > 0.55 && p.dy >= 48));
    if (shouldClose) {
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

  if (!rendered) return null;

  const activeContent = open ? (
    state.search.open ? (
      <SearchScreen inputRef={searchInputRef} />
    ) : state.portion && !state.portion.entryId ? (
      <PortionScreen />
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
      <div
        className={`mike-add-sheet-backdrop${open ? " is-open" : ""}`}
        aria-hidden="true"
      />
      <div
        ref={sheetRef}
        className={`mike-add-sheet${visibleRoute === "portion" || visibleRoute === "search" ? " v7" : ""}${phase === "entering" ? " is-entering" : ""}${isExiting ? " is-exiting" : ""}`}
        data-testid="mike-add-sheet"
        data-sheet-route={visibleRoute}
        data-exit={isExiting && exitKind === "log" ? "log" : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t("Add food")}
        tabIndex={-1}
        style={{ outline: "none" }}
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
