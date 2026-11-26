import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "./useReducedMotion";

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

/**
 * Directional push/pop spring container for nested sub-pages inside a tab
 * (e.g. You → Nutrition profile / Apple Health / Nutrient references, or
 * Nutrients → Nutrient references).
 *
 *   - Root → Child: slides right-to-left with subtle spring overshoot.
 *   - Child → Root: slides left-to-right with subtle spring settle.
 *   - Left-edge drag on a child view interactively follows the finger right
 *     and pops back cleanly when dragged past 30% width or flicked right.
 */
export function SlideStackView({ viewKey, isChild, onBack, children }: SlideStackViewProps) {
  const reduced = useReducedMotion();
  const paneRef = useRef<HTMLDivElement>(null);
  const prev = useRef({ key: viewKey, isChild });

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

  useLayoutEffect(() => {
    const from = prev.current;
    prev.current = { key: viewKey, isChild };
    const el = paneRef.current;
    if (!el || reduced || from.key === viewKey) return;

    const pushing = isChild && !from.isChild;
    const keyframes: Keyframe[] = pushing
      ? [
          { opacity: 0.9, transform: "translate3d(92%, 0, 0)" },
          { opacity: 1, transform: "translate3d(-5px, 0, 0)", offset: 0.76 },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ]
      : [
          { opacity: 0.88, transform: "translate3d(-36%, 0, 0)" },
          { opacity: 1, transform: "translate3d(4px, 0, 0)", offset: 0.78 },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ];

    const anim = el.animate?.(keyframes, {
      duration: pushing ? 330 : 300,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
    return () => anim?.cancel();
  }, [viewKey, isChild, reduced]);

  const onTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!isChild || !onBack || reduced || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const t = event.touches[0];
    if (t.clientX > 32) return;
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

  const onTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const d = edgeDrag.current;
    edgeDrag.current = null;
    const el = paneRef.current;
    if (!d || !d.active || !el) return;
    event.stopPropagation();

    const width = window.innerWidth || 390;
    const shouldPop = d.dx >= width * 0.28 || (d.vx > 0.45 && d.dx >= 36);
    if (shouldPop && onBack) {
      const anim = el.animate?.(
        [
          { transform: `translate3d(${d.dx}px, 0, 0)`, opacity: 1 },
          { transform: `translate3d(${width}px, 0, 0)`, opacity: 0.85 },
        ],
        { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      if (anim) {
        anim.onfinish = () => {
          el.style.removeProperty("transform");
          onBack();
        };
      } else {
        el.style.removeProperty("transform");
        onBack();
      }
    } else {
      const anim = el.animate?.(
        [
          { transform: `translate3d(${d.dx}px, 0, 0)` },
          { transform: "translate3d(-3px, 0, 0)", offset: 0.78 },
          { transform: "translate3d(0, 0, 0)" },
        ],
        { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      if (anim) {
        anim.onfinish = () => el.style.removeProperty("transform");
      } else {
        el.style.removeProperty("transform");
      }
    }
  };

  return (
    <div
      className="mike-slide-stack"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <div ref={paneRef} className="mike-slide-pane" data-slide-key={viewKey}>
        {children}
      </div>
    </div>
  );
}
