import { useEffect, useRef } from "react";

/** Scroll impulses move only the wallpaper. After release the damped spring
 * crosses its origin once visibly, then sleeps. Time is in seconds. */
export function DashboardDots({ scroller, route, reduced }: {
  scroller: HTMLElement | null; route: string; reduced: boolean;
}) {
  const dots = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const layer = dots.current;
    if (!layer || !scroller || reduced || document.documentElement.dataset.canvas !== "ring") return;
    let top = scroller.scrollTop;
    let position = 0, speed = 0, frame = 0, previous = 0;
    const tick = (time: number) => {
      // Exact damped harmonic motion. Independent of the display refresh rate
      // and stable even after a missed frame or an app background/foreground.
      const dt = Math.max(0, time - previous) / 1000;
      previous = time;
      const decay = Math.exp(-4 * dt), cos = Math.cos(5 * dt), sin = Math.sin(5 * dt);
      const next = decay * (position * cos + (speed + 4 * position) * sin / 5);
      speed = decay * (speed * cos - (4 * speed + 41 * position) * sin / 5);
      position = next;
      if (Math.abs(position) < 0.03 && Math.abs(speed) < 0.2) {
        position = speed = frame = 0;
        layer.style.transform = "";
        return;
      }
      // Less than one 16px grid interval even for a very fast flick.
      const y = 12 * Math.tanh(position / 12);
      layer.style.transform = "translate3d(0," + y.toFixed(3) + "px,0)";
      frame = requestAnimationFrame(tick);
    };
    const scroll = () => {
      const y = scroller.scrollTop;
      const delta = y - top;
      top = y;
      if (!delta) return;
      speed = Math.max(-96, Math.min(96, speed - delta * 0.62));
      if (!frame) {
        previous = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    scroller.addEventListener("scroll", scroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
      layer.style.transform = "";
    };
  }, [scroller, route, reduced]);
  return <div className="dashboard-ground" aria-hidden="true"><div ref={dots} className="dashboard-dots" /></div>;
}
