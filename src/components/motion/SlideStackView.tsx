import { useEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "./useReducedMotion";
import { RouteBlend, restingFrame, routeEase, slideFrame } from "./RouteBlend";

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
  const settle = useRef<Animation>();

  const edgeDrag = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    vx: number;
    dx: number;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    if (!reduced) return;
    edgeDrag.current = null;
    settle.current?.cancel();
    paneRef.current?.style.removeProperty("transform");
  }, [reduced]);

  useEffect(() => () => settle.current?.cancel(), []);

  const onTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!isChild || !onBack || reduced || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const t = event.touches[0];
    if (t.clientX > 32) return;
    settle.current?.cancel();
    paneRef.current?.style.removeProperty("transform");
    edgeDrag.current = {
      id: t.identifier,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastTime: performance.now(),
      vx: 0,
      dx: 0,
      active: false,
    };
  };

  const onTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const d = edgeDrag.current;
    if (!d || event.touches.length !== 1) return;
    const t = event.touches[0];
    if (t.identifier !== d.id) return;
    const dx = t.clientX - d.startX;
    const dy = t.clientY - d.startY;
    if (!d.active) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        edgeDrag.current = null;
        return;
      }
      if (dx > 8 && dx > Math.abs(dy) * 1.15) {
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
    d.dx = Math.max(0, dx);
    if (paneRef.current) {
      paneRef.current.style.transform = `translate3d(${d.dx.toFixed(1)}px, 0, 0)`;
    }
  };

  const finish = (event: React.TouchEvent<HTMLDivElement>, cancelled = false) => {
    const drag = edgeDrag.current;
    edgeDrag.current = null;
    const pane = paneRef.current;
    if (!drag?.active || !pane) return;
    event.stopPropagation();

    const width = pane.clientWidth || window.innerWidth || 390;
    if (!cancelled && onBack && (drag.dx >= width * 0.28 || (drag.vx > 0.45 && drag.dx >= 36))) {
      if (!pane.animate) pane.style.removeProperty("transform");
      onBack();
      return;
    }

    pane.style.removeProperty("transform");
    if (!reduced) {
      settle.current = pane.animate?.(
        [slideFrame(`${drag.dx}px`, 1, 1), restingFrame],
        { duration: 260, easing: routeEase },
      );
    }
  };

  return (
    <div
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={(event) => finish(event)}
      onTouchCancel={(event) => finish(event, true)}
    >
      <RouteBlend className="mike-slide-stack" routeKey={viewKey} enabled={!reduced} paneRef={paneRef} direction={isChild ? 1 : -1}>
        <div ref={paneRef} className="mike-slide-pane" data-slide-key={viewKey}>
          {children}
        </div>
      </RouteBlend>
    </div>
  );
}
