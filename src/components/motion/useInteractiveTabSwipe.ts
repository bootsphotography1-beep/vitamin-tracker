import {
  freezePaintedFrame,
  readTranslateX,
  resumedDragX,
  settleBackDurationMs,
  SWIPE_SETTLE_EASING,
  swipeDurationMs,
} from "./swipeMotion";
import { useCallback, useLayoutEffect, useRef, type MouseEvent, type RefObject, type TouchEvent } from "react";
import { restingFrame, slideFrame, type SwipeRelease } from "./RouteBlend";
import { beginDockSwipe, clearDockSwipe, isDockSwiping, paintDockSwipe } from "./dockSwipeFollow";
import "./tabSwipeCanvas.css";
import { CHART_SCRUB } from "./chartScrub";

export type SwipeDirection = "previous" | "next";

const NON_SWIPEABLE =
  `input, select, textarea, [contenteditable], [role='dialog'], [role='slider'], [data-page-swipe-ignore], ${CHART_SCRUB}`;
const dockRebounds = new WeakMap<HTMLElement, Animation>();

export interface InteractiveTabSwipeOptions {
  enabled: boolean;
  reserveLeftEdge?: boolean;
  edgeBackEnabled: boolean;
  canGoPrevious: boolean;
  canGoNext: boolean;
  reduced: boolean;
  stageRef: RefObject<HTMLDivElement>;
  currentRef: RefObject<HTMLDivElement>;
  neighborRef: RefObject<HTMLDivElement>;
  dockWrapRef: RefObject<HTMLDivElement>;
  /** How far a drag toward a tab has come, 0..1; null once the finger's frame is cleared. */
  onDragProgress?: (progress: number | null, direction: SwipeDirection | null) => void;
  onDragStart: () => void;
  onNeighborPeek: (direction: SwipeDirection | null) => void;
  onCommitSwipe: (direction: SwipeDirection, release?: SwipeRelease) => void;
  onCommitEdgeBack: (release?: SwipeRelease) => void;
}

/** Return the dock to rest from its current swipe position. */
export function playDockSpringRebound(el: HTMLElement | null, fromDipPx = 15, reduced = false): void {
  if (!el) return;
  const start = el.style.transform || `translate3d(0, ${Math.min(3, Math.max(0, fromDipPx))}px, 0)`;
  el.style.removeProperty("transform");
  dockRebounds.get(el)?.cancel();
  if (reduced) return;
  const animation = el.animate?.([{ transform: start }, { transform: restingFrame.transform }], { duration: 360, easing: SWIPE_SETTLE_EASING });
  if (animation) dockRebounds.set(el, animation);
}

/** Tab taps use the selection-pill transition as their feedback. */
export function playDockTapSpring(_el: HTMLElement | null, _reduced = false): void {}

interface GestureState {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  width: number;
  vx: number;
  dx: number;
  dy: number;
  mode: "pending" | "tab" | "edge-back" | "scroll";
  peekDir: SwipeDirection | null;
  /** The direction the dock is following, if any. */
  dockDir: SwipeDirection | null;
  /** Whether the dock dip has been painted this gesture (avoids rewriting
   *  empty styles on the dock wrap every move when no tab is in reach). */
  dockPainted: boolean;
  /** Painted translateX of the current page when this gesture began: a second
   *  finger that grabs the page mid-settle resumes from there instead of
   *  snapping back to rest (0 for a fresh drag). */
  resumeX: number;
  /** Painted translateX and side of the neighbor in flight at the grab, so it
   *  keeps tracking the finger 1:1 instead of jumping back to its drag function. */
  resumeNeighbor: { x: number; dir: SwipeDirection } | null;
  release?: SwipeRelease;
}

function paintFrame(node: HTMLElement | null, frame?: Keyframe) {
  if (!node) return;
  node.style.transform = String(frame?.transform ?? "");
  node.style.opacity = String(frame?.opacity ?? "");
}

/** Once the gesture locks, only DOM styles change as the finger moves. */
export function useInteractiveTabSwipe({
  enabled, reserveLeftEdge, edgeBackEnabled, canGoPrevious, canGoNext, reduced,
  stageRef, currentRef, neighborRef, dockWrapRef, onDragProgress,
  onDragStart, onNeighborPeek, onCommitSwipe, onCommitEdgeBack,
}: InteractiveTabSwipeOptions) {
  const gesture = useRef<GestureState | null>(null);
  const suppressClickUntil = useRef(0);
  const settling = useRef<Animation[]>([]);
  /** The neighbor node the saved finger frame was last painted onto, so the
   *  every-render effect below only writes when the neighbor actually mounts. */
  const paintedNeighbor = useRef<HTMLElement | null>(null);

  /** Promote the moving pages to compositor layers for the duration of a drag
   *  (tabSwipeCanvas.css); guarded so a move never rewrites the attribute. */
  const setDragActive = useCallback((on: boolean) => {
    const stage = stageRef.current;
    if (!stage) return;
    if (on) {
      if (!stage.hasAttribute("data-tab-swipe-active")) stage.setAttribute("data-tab-swipe-active", "true");
    } else if (stage.hasAttribute("data-tab-swipe-active")) {
      stage.removeAttribute("data-tab-swipe-active");
    }
  }, [stageRef]);

  const clearFrames = useCallback(() => {
    paintFrame(stageRef.current);
    paintFrame(currentRef.current);
    paintFrame(neighborRef.current);
    paintFrame(dockWrapRef.current);
    paintedNeighbor.current = null;
    onDragProgress?.(null, null);
    setDragActive(false);
  }, [stageRef, currentRef, neighborRef, dockWrapRef, onDragProgress, setDragActive]);
  const dockCommitTimer = useRef<number | null>(null);

  const stopSettling = useCallback(() => {
    for (const animation of settling.current) animation.cancel();
    settling.current = [];
  }, []);

  useLayoutEffect(() => {
    if (!reduced && (enabled || edgeBackEnabled)) return;
    gesture.current = null;
    stopSettling();
    clearFrames();
    clearDockSwipe(dockWrapRef.current, "instant");
    if (reduced) playDockSpringRebound(dockWrapRef.current, 0, true);
    onNeighborPeek(null);
  }, [reduced, enabled, edgeBackEnabled, dockWrapRef, onNeighborPeek, stopSettling, clearFrames]);

  useLayoutEffect(() => () => {
    if (dockCommitTimer.current != null) window.clearTimeout(dockCommitTimer.current);
  }, []);

  // The neighbor mounts once, after the first move locks to a tab. Paint its
  // saved finger position immediately, even if the finger is held still — but
  // only when the neighbor node actually changed, so renders during the drag
  // never rewrite identical styles.
  useLayoutEffect(() => {
    const active = gesture.current;
    const node = neighborRef.current;
    if (!node) {
      paintedNeighbor.current = null;
      return;
    }
    if (!active?.peekDir || !active.release || paintedNeighbor.current === node) return;
    paintedNeighbor.current = node;
    paintFrame(node, active.release.incoming);
  });

  const canGo = (direction: SwipeDirection) => direction === "next" ? canGoNext : canGoPrevious;

  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (event.touches.length !== 1) {
      // A second finger lands mid-gesture: drop it like the move handler does.
      const active = gesture.current;
      if (active) {
        gesture.current = null;
        clearFrames();
        if (active.dockDir) clearDockSwipe(dockWrapRef.current, "cancel");
        onNeighborPeek(null);
      }
      return;
    }
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    // React bubbles touches out of portals: a page or overlay on <body> never drives the tabs behind it.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if ((event.target as Element).closest(NON_SWIPEABLE)) return;

    const touch = event.touches[0];
    // Decline before any frame is staged, including a release with no move event.
    if (reserveLeftEdge && touch.clientX <= 32) return;
    if (touch.clientY > window.innerHeight - 88) return;
    const edge = edgeBackEnabled && touch.clientX < 32;
    if (!edge && (!enabled || touch.clientX < 6 || touch.clientX > window.innerWidth - 6)) return;

    // An accepted touch takes over from any in-flight gesture or settle. A
    // second finger grabbing the page mid-settle resumes from the painted
    // frame — frozen into inline styles so cancelling the animation cannot
    // snap it back — and the new gesture tracks the finger from there.
    let resumeX = 0;
    let resumeNeighbor: GestureState["resumeNeighbor"] = null;
    if (!gesture.current && settling.current.length > 0) {
      const width = stageRef.current?.clientWidth || window.innerWidth || 390;
      const stage = stageRef.current;
      if (stage && Math.abs(readTranslateX(stage, width)) > 0.5) {
        // An edge-back settle moves the whole stage; keep the plain take-over.
        stopSettling();
        clearFrames();
        clearDockSwipe(dockWrapRef.current, "instant");
        onNeighborPeek(null);
      } else {
        resumeX = freezePaintedFrame(currentRef.current, width);
        const neighbor = neighborRef.current;
        if (neighbor?.style.transform) {
          resumeNeighbor = {
            x: freezePaintedFrame(neighbor, width),
            dir: neighbor.dataset.side === "left" ? "previous" : "next",
          };
        }
        stopSettling();
        clearDockSwipe(dockWrapRef.current, "instant");
        // The peek stays mounted so the neighbor keeps tracking the finger;
        // the move handler re-locks the direction and repaints it.
        setDragActive(true);
      }
    } else if (gesture.current) {
      stopSettling();
      clearFrames();
      clearDockSwipe(dockWrapRef.current, "instant");
      onNeighborPeek(null);
    }

    gesture.current = {
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastTime: performance.now(),
      width: stageRef.current?.clientWidth || window.innerWidth || 390,
      vx: 0, dx: 0, dy: 0,
      mode: "pending",
      peekDir: null,
      dockDir: null,
      dockPainted: false,
      resumeX,
      resumeNeighbor,
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active) return;
    if (event.touches.length !== 1) {
      gesture.current = null;
      clearFrames();
      if (active.dockDir) clearDockSwipe(dockWrapRef.current, "cancel");
      onNeighborPeek(null);
      return;
    }
    const touch = event.touches[0];
    if (touch.identifier !== active.id) return;

    // `travel` is the finger's movement since the grab; `dx` is the page's
    // offset, resumed from the painted frame when a second finger took over
    // mid-settle (resumeX is 0 for a fresh drag, so the two coincide).
    const travel = touch.clientX - active.startX;
    const dy = touch.clientY - active.startY;
    const dx = active.resumeX + travel;
    const now = performance.now();
    active.vx = (touch.clientX - active.lastX) / Math.max(1, now - active.lastTime);
    active.lastX = touch.clientX;
    active.lastTime = now;
    active.dx = dx;
    active.dy = dy;

    if (active.mode === "pending") {
      // A resumed drag tracks the finger from the first pixel; a fresh one
      // keeps the 8 px intention lock.
      const lockPx = active.resumeX !== 0 ? 1 : 8;
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(travel)) active.mode = "scroll";
      else if (Math.abs(travel) <= lockPx || Math.abs(travel) <= Math.abs(dy) * 1.15) return;
      else if (edgeBackEnabled && active.resumeX === 0 && active.startX < 32 && travel > 0) active.mode = "edge-back";
      else active.mode = enabled ? "tab" : "scroll";
      // A vertical gesture may interrupt a horizontal settle. Release the
      // frozen page immediately so scrolling cannot leave a partial peek.
      if (active.mode === "scroll" && (active.resumeX || active.resumeNeighbor)) {
        clearFrames();
        onNeighborPeek(null);
      }
      if (!reduced && active.mode !== "scroll") onDragStart();
    }
    if (active.mode === "scroll" || reduced) return;
    if (!active.release) setDragActive(true);

    const width = active.width;
    if (active.mode === "edge-back") {
      const x = Math.min(width, Math.max(0, dx));
      const progress = x / width;
      active.release = {
        outgoing: slideFrame(`${x}px`, 1, 1),
        incoming: slideFrame(`${-width * 0.16 * (1 - progress)}px`, 1, 0),
        exit: slideFrame(`${x + width * 0.16}px`, 1, 0),
      };
      paintFrame(stageRef.current, active.release.outgoing);
      paintFrame(dockWrapRef.current, { transform: `translate3d(0, ${progress * 3}px, 0)` });
      return;
    }

    const direction = dx < 0 ? "next" : "previous";
    const hasNeighbor = canGo(direction);
    const peekDir = hasNeighbor ? direction : null;
    // Measure once on direction lock, before any transforms are written.
    // A dock without a measured pill must not force another read every move.
    if (active.peekDir !== peekDir) {
      if (active.dockDir) clearDockSwipe(dockWrapRef.current, peekDir ? "instant" : "cancel");
      active.dockDir = peekDir && beginDockSwipe(dockWrapRef.current, peekDir) ? peekDir : null;
      active.peekDir = peekDir;
      onNeighborPeek(peekDir);
    }

    const x = resumedDragX(active.resumeX, travel, width, !hasNeighbor);
    const progress = Math.min(1, Math.abs(x) / (width * 0.42));
    const sign = direction === "next" ? 1 : -1;
    // A neighbor frozen mid-settle keeps tracking the finger 1:1 from its
    // painted position; any other neighbor rides the drag function.
    const neighborX = active.resumeNeighbor && active.resumeNeighbor.dir === direction
      ? active.resumeNeighbor.x + travel
      : sign * width + x;
    active.release = {
      // Sideways only. A scale pivots on the middle of the whole page, so on a long page the part in view slid
      // up or down as the finger moved, and jumped back when the new tab landed.
      outgoing: slideFrame(`${x}px`, 1, 1 - progress * 0.32),
      incoming: slideFrame(`${neighborX}px`, 1, 0.55 + progress * 0.45),
      exit: slideFrame(`${x - sign * width * 0.16}px`, 1, 0),
    };
    onDragProgress?.(hasNeighbor ? progress : 0, hasNeighbor ? direction : null);
    paintFrame(currentRef.current, active.release.outgoing);
    if (hasNeighbor) paintFrame(neighborRef.current, active.release.incoming);
    // The dock dip is written only while a tab is in reach (or the dock is
    // following); with no neighbor the wrap is left untouched instead of
    // being rewritten with empty styles on every move.
    if (hasNeighbor || active.dockDir) {
      paintFrame(dockWrapRef.current, { transform: `translate3d(0, ${progress * 3}px, 0)` });
      active.dockPainted = true;
    } else if (active.dockPainted) {
      active.dockPainted = false;
      paintFrame(dockWrapRef.current);
    }

    // Match the capsule's travel to the page, including a resumed drag.
    if (active.dockDir) paintDockSwipe(dockWrapRef.current, Math.abs(x) / width);
  };

  const finish = (event: TouchEvent<HTMLElement>, cancelled: boolean) => {
    const active = gesture.current;
    gesture.current = null;
    setDragActive(false);
    if (!active || active.mode === "scroll") return;

    const touch = Array.from(event.changedTouches).find((item) => item.identifier === active.id);
    const travel = touch ? touch.clientX - active.startX : active.dx - active.resumeX;
    const dx = active.resumeX + travel;
    const dy = touch ? touch.clientY - active.startY : active.dy;
    const release = active.release;
    if (performance.now() - active.lastTime > 120) active.vx = 0;

    const settleDock = () => {
      if (dockWrapRef.current?.style.transform) playDockSpringRebound(dockWrapRef.current, 3, reduced);
    };
    const commit = (keepCurrent = false) => {
      suppressClickUntil.current = Date.now() + 400;
      settleDock();
      if (keepCurrent && active.dockDir) {
        // The dock settles itself in the render that makes the new tab
        // active (BottomNav). If no such render comes, ease it back.
        if (dockCommitTimer.current != null) window.clearTimeout(dockCommitTimer.current);
        dockCommitTimer.current = window.setTimeout(() => {
          dockCommitTimer.current = null;
          if (!gesture.current?.dockDir && isDockSwiping(dockWrapRef.current)) clearDockSwipe(dockWrapRef.current, "cancel");
        }, 160);
      } else if (active.dockDir) {
        clearDockSwipe(dockWrapRef.current, "cancel");
      }
      if (keepCurrent) {
        // Leave the released page exactly where the finger left it: the route
        // blend snapshots that frame in the same synchronous commit and animates on from it.
        // Only clean up in a fallback timer if the commit somehow didn't change routes.
        const current = currentRef.current;
        paintFrame(stageRef.current);
        paintFrame(neighborRef.current);
        paintFrame(dockWrapRef.current);
        paintedNeighbor.current = null;
        onDragProgress?.(null, null);
        window.setTimeout(() => { if (!gesture.current && current?.style.transform) paintFrame(current); }, 120);
      } else {
        clearFrames();
      }
      onNeighborPeek(null);
    };

    if (active.mode === "edge-back" && !cancelled && (dx >= active.width * 0.28 || (active.vx > 0.45 && dx >= 36))) {
      commit();
      onCommitEdgeBack(release ? { ...release, durationMs: swipeDurationMs(dx, active.width, active.vx) } : undefined);
      return;
    }

    const direction = dx < 0 ? "next" : "previous";
    // Commit thresholds ride the finger's travel, not the resumed page offset:
    // grabbing a page mid-settle and letting go without dragging must not
    // commit the swipe that was already settling back. The travel must also
    // point the way the page sits: dragging a grabbed page back toward rest
    // is a change of mind, not a commit.
    const flicked = active.mode === "tab" && Math.abs(active.vx) >= 0.35 && Math.sign(active.vx) === Math.sign(dx);
    if (active.mode !== "edge-back" && !cancelled && enabled && canGo(direction) &&
      Math.sign(travel) === Math.sign(dx) &&
      (Math.abs(travel) >= 56 || (flicked && Math.abs(travel) >= 24)) &&
      Math.abs(travel) > Math.abs(dy) * 1.1) {
      commit(true);
      const nextRelease = active.peekDir === direction && release
        ? { ...release, durationMs: swipeDurationMs(dx, active.width, active.vx) }
        : undefined;
      onCommitSwipe(direction, nextRelease);
      return;
    }

    settleDock();
    if (active.dockDir) clearDockSwipe(dockWrapRef.current, "cancel");
    const current = active.mode === "edge-back" ? stageRef.current : currentRef.current;
    const neighbor = neighborRef.current;
    // The direction whose neighbor is on screen: the live peek, or the one a
    // resuming grab froze mid-settle.
    const peekDirection = active.peekDir ?? active.resumeNeighbor?.dir ?? null;
    // Settle from the release frame, or from the frozen painted frame when a
    // second finger grabbed the page mid-settle and let go without dragging.
    const outgoingStart = release?.outgoing ?? (active.resumeX !== 0 && current?.style.transform
      ? { transform: current.style.transform, opacity: Number(current.style.opacity || 1) }
      : undefined);
    if (reduced || !outgoingStart || !current?.animate) {
      clearFrames();
      onNeighborPeek(null);
      return;
    }

    // A swipe let go short of the threshold settles back on Mike's S-curve
    // (MTG-98), its duration scaled by the distance still to travel and the
    // release velocity instead of a fixed 260 ms.
    const options = {
      duration: settleBackDurationMs(readTranslateX(current, active.width), active.width, active.vx),
      easing: SWIPE_SETTLE_EASING,
    };
    onDragProgress?.(null, null);
    const animation = current.animate([outgoingStart, restingFrame], options);
    settling.current = [animation];
    if (neighbor && peekDirection) {
      const sign = peekDirection === "next" ? 1 : -1;
      const neighborStart = release?.incoming ?? (neighbor.style.transform
        ? { transform: neighbor.style.transform, opacity: Number(neighbor.style.opacity || 1) }
        : slideFrame(`${sign * active.width}px`, 1, 0.55));
      settling.current.push(neighbor.animate([neighborStart, slideFrame(`${sign * active.width}px`, 1, 0.55)], options));
    }
    animation.onfinish = () => {
      settling.current = [];
      clearFrames();
      onNeighborPeek(null);
    };
  };

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: (event: TouchEvent<HTMLElement>) => finish(event, false),
    onTouchCancel: (event: TouchEvent<HTMLElement>) => finish(event, true),
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (suppressClickUntil.current <= Date.now()) return;
      suppressClickUntil.current = 0;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
