import { useRef, type MouseEvent, type RefObject, type TouchEvent } from "react";

export type SwipeDirection = "previous" | "next";

const NON_SWIPEABLE =
  "input, select, textarea, [contenteditable], [role='dialog'], [role='slider'], [data-page-swipe-ignore]";

export interface InteractiveTabSwipeOptions {
  /** True when horizontal tab swiping is active (on one of the 4 primary tabs). */
  enabled: boolean;
  /** True when left-edge swipe-back should pop a pushed sub-page. */
  edgeBackEnabled: boolean;
  /** True when user has a neighbor tab to the left (`tabIndex > 0`). */
  canGoPrevious: boolean;
  /** True when user has a neighbor tab to the right (`tabIndex < 3`). */
  canGoNext: boolean;
  /** Reduced-motion preference. */
  reduced: boolean;
  /** The stage element whose `transform` follows the finger 1:1. */
  stageRef: RefObject<HTMLDivElement | null>;
  /** The bottom dock wrapper that dips gently while swiping and springs back up on settle. */
  dockWrapRef: RefObject<HTMLDivElement | null>;
  /** Called ONCE when a horizontal tab drag locks so the adjacent neighbor tab mounts for live peek. */
  onNeighborPeek: (direction: SwipeDirection | null) => void;
  /** Called when the user commits a tab swipe. */
  onCommitSwipe: (direction: SwipeDirection, releasedOffsetPx: number) => void;
  /** Called when the user commits a left-edge swipe-back on a pushed sub-page. */
  onCommitEdgeBack: () => void;
}

/** Play the signature tactile spring rebound on the bottom dock bar:
 *  dips gently during a page transition / swipe, then rises back up with a
 *  subtle upward overshoot (~5.5px) before settling smoothly to rest. */
export function playDockSpringRebound(
  el: HTMLElement | null,
  fromDipPx = 15,
  reduced = false,
): void {
  if (!el || reduced) {
    el?.style.removeProperty("transform");
    return;
  }
  el.style.removeProperty("transform");
  el.animate?.(
    [
      { transform: `translate3d(0, ${Math.round(fromDipPx)}px, 0) scale(0.985)` },
      { transform: "translate3d(0, -6px, 0) scale(1.008)", offset: 0.62 },
      { transform: "translate3d(0, 1.5px, 0) scale(0.999)", offset: 0.84 },
      { transform: "translate3d(0, 0, 0) scale(1)" },
    ],
    {
      duration: 460,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    },
  );
}

/** Play a subtle dip-then-spring-rebound on the dock bar for bottom-bar taps,
 *  so tapping a tab feels just as physically alive as swiping. */
export function playDockTapSpring(el: HTMLElement | null, reduced = false): void {
  if (!el || reduced) return;
  el.animate?.(
    [
      { transform: "translate3d(0, 0, 0) scale(1)" },
      { transform: "translate3d(0, 12px, 0) scale(0.985)", offset: 0.28 },
      { transform: "translate3d(0, -5px, 0) scale(1.007)", offset: 0.72 },
      { transform: "translate3d(0, 1.5px, 0) scale(0.999)", offset: 0.89 },
      { transform: "translate3d(0, 0, 0) scale(1)" },
    ],
    {
      duration: 470,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    },
  );
}

interface GestureState {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  vx: number;
  dx: number;
  dy: number;
  mode: "pending" | "tab" | "edge-back" | "scroll";
  peekDir: SwipeDirection | null;
}

/**
 * Unified 120 Hz finger-tracking touch driver for Mike's mobile shell:
 *   1. Live 1:1 horizontal tab swiping (revealing the neighboring tab while
 *      gently dipping the bottom dock, then springing the dock back up with
 *      a subtle overshoot as the new tab lands).
 *   2. Rubber-band resistance at the outer ends (Diary left / You right).
 *   3. iOS left-edge interactive swipe-back on pushed detail routes.
 *
 * Zero per-frame React state updates — writes `transform` directly to DOM refs.
 */
export function useInteractiveTabSwipe({
  enabled,
  edgeBackEnabled,
  canGoPrevious,
  canGoNext,
  reduced,
  stageRef,
  dockWrapRef,
  onNeighborPeek,
  onCommitSwipe,
  onCommitEdgeBack,
}: InteractiveTabSwipeOptions) {
  const gesture = useRef<GestureState | null>(null);
  const suppressClickUntil = useRef(0);

  const resetVisuals = () => {
    stageRef.current?.style.removeProperty("transform");
    dockWrapRef.current?.style.removeProperty("transform");
    onNeighborPeek(null);
  };

  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    gesture.current = null;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    if (event.touches.length !== 1) return;
    const target = event.target as Element | null;
    if (target?.closest(NON_SWIPEABLE)) return;

    const touch = event.touches[0];
    if (touch.clientY > window.innerHeight - 88) return;

    const isLeftEdge = touch.clientX < 32;
    if (edgeBackEnabled && isLeftEdge) {
      gesture.current = {
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastTime: performance.now(),
        vx: 0,
        dx: 0,
        dy: 0,
        mode: "pending",
        peekDir: null,
      };
      return;
    }

    if (!enabled) return;
    const edge = 20;
    if (touch.clientX < edge || touch.clientX > window.innerWidth - edge) return;

    gesture.current = {
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastTime: performance.now(),
      vx: 0,
      dx: 0,
      dy: 0,
      mode: "pending",
      peekDir: null,
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || event.touches.length !== 1) {
      if (g && (g.mode === "tab" || g.mode === "edge-back")) resetVisuals();
      gesture.current = null;
      return;
    }
    const touch = event.touches[0];
    if (touch.identifier !== g.id) return;

    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    const now = performance.now();
    const dt = Math.max(1, now - g.lastTime);
    g.vx = (touch.clientX - g.lastX) / dt;
    g.lastX = touch.clientX;
    g.lastTime = now;
    g.dx = dx;
    g.dy = dy;

    if (g.mode === "pending") {
      if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
        g.mode = "scroll";
        return;
      }
      if (Math.abs(dx) >= 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        if (edgeBackEnabled && g.startX < 32 && dx > 0) {
          g.mode = "edge-back";
        } else if (enabled) {
          g.mode = "tab";
        } else {
          g.mode = "scroll";
          return;
        }
      } else {
        return;
      }
    }

    if (g.mode === "scroll" || reduced) return;

    const width = window.innerWidth || 390;

    if (g.mode === "edge-back") {
      const x = Math.max(0, dx);
      if (stageRef.current) {
        stageRef.current.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
      }
      if (dockWrapRef.current) {
        const progress = Math.min(1, x / (width * 0.45));
        dockWrapRef.current.style.transform = `translate3d(0, ${(progress * 18).toFixed(1)}px, 0)`;
      }
      return;
    }

    // Live horizontal tab tracking
    const dir: SwipeDirection = dx < 0 ? "next" : "previous";
    const hasNeighbor = dir === "next" ? canGoNext : canGoPrevious;

    if (hasNeighbor && g.peekDir !== dir) {
      g.peekDir = dir;
      onNeighborPeek(dir);
    } else if (!hasNeighbor && g.peekDir !== null) {
      g.peekDir = null;
      onNeighborPeek(null);
    }

    const visualX = hasNeighbor
      ? Math.max(-width, Math.min(width, dx))
      : (dx * 0.24) / (1 + Math.abs(dx) / 280);

    if (stageRef.current) {
      stageRef.current.style.transform = `translate3d(${visualX.toFixed(1)}px, 0, 0)`;
    }

    // Dock bar dips smoothly under the finger while swiping between pages
    if (dockWrapRef.current && hasNeighbor) {
      const progress = Math.min(1, Math.abs(visualX) / (width * 0.42));
      const dip = progress * 24;
      const scale = 1 - progress * 0.02;
      dockWrapRef.current.style.transform = `translate3d(0, ${dip.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    }
  };

  const finish = (event: TouchEvent<HTMLElement>, cancelled: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;

    const touch = Array.from(event.changedTouches).find((item) => item.identifier === g.id);
    const dx = touch ? touch.clientX - g.startX : g.dx;
    const dy = touch ? touch.clientY - g.startY : g.dy;
    const width = window.innerWidth || 390;

    if (g.mode === "scroll") return;

    // Handle quick programmatic/CDP swipes that jump straight from start -> move -> end
    if (g.mode === "pending" && !cancelled && enabled) {
      if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        const dir: SwipeDirection = dx < 0 ? "next" : "previous";
        const hasNeighbor = dir === "next" ? canGoNext : canGoPrevious;
        if (hasNeighbor) {
          suppressClickUntil.current = Date.now() + 400;
          onCommitSwipe(dir, 0);
          playDockSpringRebound(dockWrapRef.current, 18, reduced);
        }
      }
      return;
    }

    if (g.mode === "edge-back") {
      const stage = stageRef.current;
      const shouldPop = !cancelled && (dx >= width * 0.28 || (g.vx > 0.45 && dx >= 36));
      if (shouldPop) {
        suppressClickUntil.current = Date.now() + 400;
        stage?.style.removeProperty("transform");
        onCommitEdgeBack();
        playDockSpringRebound(dockWrapRef.current, 18, reduced);
      } else {
        const anim = stage?.animate?.(
          [
            { transform: `translate3d(${Math.max(0, dx)}px, 0, 0)` },
            { transform: "translate3d(-3px, 0, 0)", offset: 0.78 },
            { transform: "translate3d(0, 0, 0)" },
          ],
          { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
        if (anim) anim.onfinish = () => stage?.style.removeProperty("transform");
        else stage?.style.removeProperty("transform");
        playDockSpringRebound(dockWrapRef.current, 12, reduced);
      }
      return;
    }

    if (g.mode === "tab") {
      const dir: SwipeDirection = dx < 0 ? "next" : "previous";
      const hasNeighbor = dir === "next" ? canGoNext : canGoPrevious;
      const committed =
        !cancelled &&
        hasNeighbor &&
        (Math.abs(dx) >= 56 || (Math.abs(g.vx) >= 0.35 && Math.abs(dx) >= 24)) &&
        Math.abs(dx) > Math.abs(dy) * 1.1;

      if (committed) {
        suppressClickUntil.current = Date.now() + 400;
        const progress = Math.min(1, Math.abs(dx) / (width * 0.42));
        const dip = Math.max(14, progress * 24);
        stageRef.current?.style.removeProperty("transform");
        onNeighborPeek(null);
        onCommitSwipe(dir, dx);
        playDockSpringRebound(dockWrapRef.current, dip, reduced);
        return;
      }

      // Snap cleanly back with spring settle
      const stage = stageRef.current;
      const visualX = hasNeighbor
        ? Math.max(-width, Math.min(width, dx))
        : (dx * 0.24) / (1 + Math.abs(dx) / 280);
      if (stage && !reduced && Math.abs(visualX) > 1) {
        const overshoot = visualX > 0 ? -4 : 4;
        const anim = stage.animate?.(
          [
            { transform: `translate3d(${visualX}px, 0, 0)` },
            { transform: `translate3d(${overshoot}px, 0, 0)`, offset: 0.76 },
            { transform: "translate3d(0, 0, 0)" },
          ],
          { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
        if (anim) {
          anim.onfinish = () => {
            stage.style.removeProperty("transform");
            onNeighborPeek(null);
          };
        } else {
          resetVisuals();
        }
      } else {
        resetVisuals();
      }
      if (hasNeighbor) {
        const progress = Math.min(1, Math.abs(visualX) / (width * 0.42));
        playDockSpringRebound(dockWrapRef.current, Math.max(8, progress * 22), reduced);
      } else {
        dockWrapRef.current?.style.removeProperty("transform");
      }
    }
  };

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: (event: TouchEvent<HTMLElement>) => finish(event, false),
    onTouchCancel: (event: TouchEvent<HTMLElement>) => finish(event, true),
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (suppressClickUntil.current > Date.now()) {
        suppressClickUntil.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
