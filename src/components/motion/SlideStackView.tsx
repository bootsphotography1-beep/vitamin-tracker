import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "./useReducedMotion";
import { RouteBlend, restingFrame, routeEase, slideFrame } from "./RouteBlend";
import { readTranslateX, swipeDurationMs } from "./swipeMotion";

export interface SlideStackViewProps {
  /** Stable key identifying the active view (`"root"` for the main tab list,
   *  or a non-root subview key like `"profile"`, `"reference"`, `"health"`). */
  viewKey: string;
  /** True when showing a pushed child screen (enables left-edge swipe back). */
  isChild: boolean;
  /** Called when the user finishes a left-edge swipe-back gesture. */
  onBack?: () => void;
  children: ReactNode;
}

/** Blend nested settings and nutrient screens, with edge swipe back. */
export function SlideStackView({ viewKey, isChild, onBack, children }: SlideStackViewProps) {
  const reduced = useReducedMotion();
  const paneRef = useRef<HTMLDivElement>(null);
  const blendRef = useRef<RouteBlend>(null);
  const settle = useRef<Animation>();
  const commitFallback = useRef<number | null>(null);

  const edgeDrag = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    baseDx: number;
    vx: number;
    dx: number;
    active: boolean;
    revealed?: boolean;
  } | null>(null);

  const clearCommitFallback = useCallback(() => {
    if (commitFallback.current != null) {
      window.clearTimeout(commitFallback.current);
      commitFallback.current = null;
    }
  }, []);

  const stopSettle = useCallback(() => {
    const current = settle.current;
    settle.current = undefined;
    current?.cancel();
  }, []);

  const settleFrom = useCallback((pane: HTMLElement, fromDx: number) => {
    stopSettle();
    pane.style.removeProperty("transform");
    if (reduced || fromDx <= 0.5 || !pane.animate) {
      blendRef.current?.hideParent();
      return;
    }
    const width = pane.clientWidth || window.innerWidth || 390;
    const duration = Math.round(Math.max(180, Math.min(360, 180 + (fromDx / width) * 180)));
    const animation = pane.animate(
      [slideFrame(`${fromDx.toFixed(1)}px`, 1, 1), restingFrame],
      { duration, easing: routeEase },
    );
    settle.current = animation;
    const clear = () => {
      if (settle.current === animation) {
        settle.current = undefined;
        blendRef.current?.hideParent();
      }
    };
    animation.addEventListener?.("finish", clear, { once: true });
    animation.addEventListener?.("cancel", clear, { once: true });
  }, [reduced, stopSettle]);

  useEffect(() => {
    clearCommitFallback();
    edgeDrag.current = null;
    stopSettle();
  }, [viewKey, clearCommitFallback, stopSettle]);

  useEffect(() => {
    if (!reduced) return;
    clearCommitFallback();
    edgeDrag.current = null;
    stopSettle();
    blendRef.current?.clearRelease();
    blendRef.current?.hideParent();
    paneRef.current?.style.removeProperty("transform");
  }, [reduced, clearCommitFallback, stopSettle]);

  useEffect(() => () => {
    clearCommitFallback();
    stopSettle();
    blendRef.current?.clearRelease();
  }, [clearCommitFallback, stopSettle]);

  const onTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!isChild || !onBack || reduced || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    if (!event.currentTarget.contains(event.target as Node)) return;
    const t = event.touches[0];
    if (t.clientX > 32) return;
    clearCommitFallback();
    blendRef.current?.clearRelease();
    const pane = paneRef.current;
    let baseDx = 0;
    if (pane && settle.current?.playState === "running") {
      const width = pane.clientWidth || window.innerWidth || 390;
      baseDx = Math.max(0, readTranslateX(pane, width));
      stopSettle();
      pane.style.transform = `translate3d(${baseDx.toFixed(1)}px, 0, 0)`;
    } else {
      stopSettle();
      pane?.style.removeProperty("transform");
    }
    edgeDrag.current = {
      id: t.identifier,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastTime: performance.now(),
      baseDx,
      vx: 0,
      dx: baseDx,
      active: false,
    };
  };

  const onTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const d = edgeDrag.current;
    if (!d) return;
    if (event.touches.length !== 1) {
      edgeDrag.current = null;
      const pane = paneRef.current;
      if (pane && (d.active || d.baseDx > 0)) settleFrom(pane, d.dx);
      return;
    }
    const t = event.touches[0];
    if (t.identifier !== d.id) return;
    const dx = t.clientX - d.startX;
    const dy = t.clientY - d.startY;
    if (!d.active) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        edgeDrag.current = null;
        if (paneRef.current && d.baseDx > 0) settleFrom(paneRef.current, d.baseDx);
        return;
      }
      if (dx > 8 && dx > Math.abs(dy)) {
        // A push can still own the transform when the user immediately swipes back.
        const pane = paneRef.current;
        if (pane) {
          d.baseDx = Math.max(0, readTranslateX(pane, pane.clientWidth || window.innerWidth));
          blendRef.current?.interrupt();
          d.revealed = blendRef.current?.revealParent();
        }
        d.active = true;
      } else {
        return;
      }
    }
    event.stopPropagation();
    const now = performance.now();
    d.vx = (t.clientX - d.lastX) / Math.max(1, now - d.lastTime);
    d.lastX = t.clientX;
    d.lastTime = now;
    d.dx = Math.max(0, d.baseDx + dx);
    if (paneRef.current) {
      paneRef.current.style.transform = `translate3d(${d.dx.toFixed(1)}px, 0, 0)`;
    }
  };

  const finish = (event: React.TouchEvent<HTMLDivElement>, cancelled = false) => {
    const drag = edgeDrag.current;
    if (!drag) return;
    if (event.changedTouches.length > 0) {
      const matched = Array.from(event.changedTouches).some((touch) => touch.identifier === drag.id);
      if (!matched) return;
    }
    edgeDrag.current = null;
    const pane = paneRef.current;
    if (!pane) return;
    if (!drag.active) {
      if (drag.baseDx > 0) settleFrom(pane, drag.baseDx);
      return;
    }
    event.stopPropagation();

    const width = pane.clientWidth || window.innerWidth || 390;
    const effectiveVx = performance.now() - drag.lastTime > 120 ? 0 : drag.vx;
    if (!cancelled && onBack && (drag.dx >= width * 0.28 || (effectiveVx > 0.45 && drag.dx >= 36))) {
      if (typeof pane.animate === "function") {
        const progress = Math.min(1, Math.max(0, drag.dx / width));
        const remaining = 1 - progress;
        blendRef.current?.stageRelease({
          outgoing: slideFrame(`${drag.dx.toFixed(1)}px`, 1, 1),
          incoming: drag.revealed ? restingFrame : slideFrame(`${(-width * 0.16 * remaining).toFixed(1)}px`, 0.985, 0),
          exit: drag.revealed ? slideFrame(`${width}px`, 1, 1) : slideFrame(`${(drag.dx + width * 0.16).toFixed(1)}px`, 0.985, 0),
          durationMs: swipeDurationMs(drag.dx, width, effectiveVx),
        });
        clearCommitFallback();
        const releaseDx = drag.dx;
        commitFallback.current = window.setTimeout(() => {
          commitFallback.current = null;
          blendRef.current?.clearRelease();
          if (pane.style.transform) settleFrom(pane, releaseDx);
        }, 120);
      } else {
        pane.style.removeProperty("transform");
      }
      onBack();
      return;
    }

    settleFrom(pane, drag.dx);
  };

  return (
    <div
      data-page-swipe-ignore={isChild || undefined}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={(event) => finish(event)}
      onTouchCancel={(event) => finish(event, true)}
    >
      <RouteBlend ref={blendRef} className="mike-slide-stack" routeKey={viewKey} enabled={!reduced} paneRef={paneRef} direction={isChild ? 1 : -1}>
        <div ref={paneRef} className="mike-slide-pane" data-slide-key={viewKey}>
          {children}
        </div>
      </RouteBlend>
    </div>
  );
}
