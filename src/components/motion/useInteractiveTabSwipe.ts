import { swipeDurationMs } from "./swipeMotion";
import { useCallback, useLayoutEffect, useRef, type MouseEvent, type RefObject, type TouchEvent } from "react";
import { restingFrame, routeEase, slideFrame, type SwipeRelease } from "./RouteBlend";
import { MOTION_S_CURVE_RELEASE } from "./motionTokens";
import { beginDockSwipe, clearDockSwipe, isDockSwiping, paintDockSwipe } from "./dockSwipeFollow";

export type SwipeDirection = "previous" | "next";

const NON_SWIPEABLE =
  "input, select, textarea, [contenteditable], [role='dialog'], [role='slider'], [data-page-swipe-ignore]";
const dockRebounds = new WeakMap<HTMLElement, Animation>();

export interface InteractiveTabSwipeOptions {
  enabled: boolean;
  edgeBackEnabled: boolean;
  canGoPrevious: boolean;
  canGoNext: boolean;
  reduced: boolean;
  stageRef: RefObject<HTMLDivElement>;
  currentRef: RefObject<HTMLDivElement>;
  neighborRef: RefObject<HTMLDivElement>;
  dockWrapRef: RefObject<HTMLDivElement>;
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
  const animation = el.animate?.([{ transform: start }, { transform: restingFrame.transform }], { duration: 360, easing: routeEase });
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
  release?: SwipeRelease;
}

function paintFrame(node: HTMLElement | null, frame?: Keyframe) {
  if (!node) return;
  node.style.transform = String(frame?.transform ?? "");
  node.style.opacity = String(frame?.opacity ?? "");
}

/** Once the gesture locks, only DOM styles change as the finger moves. */
export function useInteractiveTabSwipe({
  enabled, edgeBackEnabled, canGoPrevious, canGoNext, reduced,
  stageRef, currentRef, neighborRef, dockWrapRef,
  onDragStart, onNeighborPeek, onCommitSwipe, onCommitEdgeBack,
}: InteractiveTabSwipeOptions) {
  const gesture = useRef<GestureState | null>(null);
  const suppressClickUntil = useRef(0);
  const settling = useRef<Animation[]>([]);

  const clearFrames = useCallback(() => {
    paintFrame(stageRef.current);
    paintFrame(currentRef.current);
    paintFrame(neighborRef.current);
    paintFrame(dockWrapRef.current);
  }, [stageRef, currentRef, neighborRef, dockWrapRef]);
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
  // saved finger position immediately, even if the finger is held still.
  useLayoutEffect(() => {
    const active = gesture.current;
    if (active?.peekDir && active.release) paintFrame(neighborRef.current, active.release.incoming);
  });

  const canGo = (direction: SwipeDirection) => direction === "next" ? canGoNext : canGoPrevious;

  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (gesture.current || settling.current.length > 0) {
      stopSettling();
      clearFrames();
      clearDockSwipe(dockWrapRef.current, "instant");
      onNeighborPeek(null);
    }
    gesture.current = null;
    if (document.documentElement.hasAttribute("data-mike-voice-over") || event.touches.length !== 1) return;
    if ((event.target as Element).closest(NON_SWIPEABLE)) return;

    const touch = event.touches[0];
    if (touch.clientY > window.innerHeight - 88) return;
    const edge = edgeBackEnabled && touch.clientX < 32;
    if (!edge && (!enabled || touch.clientX < 6 || touch.clientX > window.innerWidth - 6)) return;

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

    const dx = touch.clientX - active.startX;
    const dy = touch.clientY - active.startY;
    const now = performance.now();
    active.vx = (touch.clientX - active.lastX) / Math.max(1, now - active.lastTime);
    active.lastX = touch.clientX;
    active.lastTime = now;
    active.dx = dx;
    active.dy = dy;

    if (active.mode === "pending") {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) active.mode = "scroll";
      else if (Math.abs(dx) <= 8 || Math.abs(dx) <= Math.abs(dy) * 1.15) return;
      else if (edgeBackEnabled && active.startX < 32 && dx > 0) active.mode = "edge-back";
      else active.mode = enabled ? "tab" : "scroll";
      if (!reduced && active.mode !== "scroll") onDragStart();
    }
    if (active.mode === "scroll" || reduced) return;

    const width = active.width;
    if (active.mode === "edge-back") {
      const x = Math.min(width, Math.max(0, dx));
      const progress = x / width;
      active.release = {
        outgoing: slideFrame(`${x}px`, 1, 1),
        incoming: slideFrame(`${-width * 0.16 * (1 - progress)}px`, 0.985, 0),
        exit: slideFrame(`${x + width * 0.16}px`, 0.985, 0),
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

    const x = hasNeighbor ? Math.max(-width, Math.min(width, dx)) : (dx * 0.24) / (1 + Math.abs(dx) / 280);
    const progress = Math.min(1, Math.abs(x) / (width * 0.42));
    const sign = direction === "next" ? 1 : -1;
    active.release = {
      outgoing: slideFrame(`${x}px`, 1 - progress * 0.015, 1 - progress * 0.32),
      incoming: slideFrame(`${sign * width + x}px`, 0.985 + progress * 0.015, 0.55 + progress * 0.45),
      exit: slideFrame(`${x - sign * width * 0.16}px`, 0.985, 0),
    };
    paintFrame(currentRef.current, active.release.outgoing);
    if (hasNeighbor) paintFrame(neighborRef.current, active.release.incoming);
    paintFrame(dockWrapRef.current, hasNeighbor ? { transform: `translate3d(0, ${progress * 3}px, 0)` } : undefined);

    // The dock's selection follows the finger: the pill, the icons and the
    // two labels move and crossfade in proportion to the page's travel.
    if (active.dockDir) paintDockSwipe(dockWrapRef.current, Math.abs(x) / width);
  };

  const finish = (event: TouchEvent<HTMLElement>, cancelled: boolean) => {
    const active = gesture.current;
    gesture.current = null;
    if (!active || active.mode === "scroll") return;

    const touch = Array.from(event.changedTouches).find((item) => item.identifier === active.id);
    const dx = touch ? touch.clientX - active.startX : active.dx;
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
    if (active.mode !== "edge-back" && !cancelled && enabled && canGo(direction) &&
      (Math.abs(dx) >= 56 || (active.mode === "tab" && Math.abs(active.vx) >= 0.35 && Math.abs(dx) >= 24)) &&
      Math.abs(dx) > Math.abs(dy) * 1.1) {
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
    if (reduced || !release || !current?.animate) {
      clearFrames();
      onNeighborPeek(null);
      return;
    }

    // A swipe let go short of the threshold settles back on the release S-curve (MTG-98).
    const options = { duration: 260, easing: MOTION_S_CURVE_RELEASE };
    const animation = current.animate([release.outgoing, restingFrame], options);
    settling.current = [animation];
    const neighbor = neighborRef.current;
    if (neighbor && active.peekDir) {
      const sign = active.peekDir === "next" ? 1 : -1;
      settling.current.push(neighbor.animate([release.incoming, slideFrame(`${sign * active.width}px`, 0.985, 0.55)], options));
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
