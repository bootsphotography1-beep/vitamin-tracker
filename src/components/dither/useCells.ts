import { useEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "../motion/useReducedMotion";
import { REVEAL_MS, sCurve } from "./bayer";

/** Is this cell on? `eased` runs 0 to 1 once; 1 is the still. */
export type Cell = (x: number, y: number, eased: number) => number;
/** Called with the size in cells and whether the ink is light (dark mode); returns the cell test for that size. */
export type Plan = (cols: number, rows: number, lightInk: boolean) => Cell;

/** Opacity of the ink. Below 1 so the line above always stays the strongest mark. */
function inkOf(canvas: HTMLCanvasElement, alpha: number): [number, number, number, number] {
  const probe = document.createElement("canvas");
  probe.width = probe.height = 1;
  const ctx = probe.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [0, 0, 0, 0];
  ctx.fillStyle = getComputedStyle(canvas).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, Math.round(alpha * 255)];
}

/**
 * Draws cells on a canvas with one pixel per cell, scaled up by CSS without smoothing, in the canvas's own text colour.
 *
 * It paints only when something changed: once over REVEAL_MS when `runKey` changes, and a single still for a resize or a
 * change of theme. At rest no frame is scheduled. Reduce Motion, and a card that is a copy in flight, get the still.
 */
export function useCells(ref: RefObject<HTMLCanvasElement>, plan: Plan, { cell, alpha = 1, runKey }: { cell: number; alpha?: number; runKey: string }) {
  const reduced = useReducedMotion();
  const latest = useRef(plan);
  latest.current = plan;
  const ran = useRef<string | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    let frame = 0, eased = 1, ink = inkOf(canvas, alpha);

    const paint = () => {
      const { clientWidth, clientHeight } = canvas.parentElement ?? canvas;
      const cols = Math.ceil(clientWidth / cell), rows = Math.ceil(clientHeight / cell);
      if (!cols || !rows) return;
      if (canvas.width !== cols || canvas.height !== rows) {
        canvas.width = cols;
        canvas.height = rows;
        // Whole cells, so a cell is always a whole number of pixels. What sticks out is clipped by the host.
        canvas.style.width = `${cols * cell}px`;
        canvas.style.height = `${rows * cell}px`;
      }
      const on = latest.current(cols, rows, ink[0] + ink[1] + ink[2] > 384), image = ctx.createImageData(cols, rows), data = image.data;
      for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < cols; x++, i += 4) {
        const a = on(x, y, eased);
        if (a) { data[i] = ink[0]; data[i + 1] = ink[1]; data[i + 2] = ink[2]; data[i + 3] = ink[3] * a; }
      }
      ctx.putImageData(image, 0, 0);
    };

    if (ran.current !== runKey && !reduced && !canvas.closest(".tt-ghost")) {
      eased = 0;
      paint();
      let start: number | null = null;
      const tick = (now: number) => {
        start ??= now;
        const time = (now - start) / REVEAL_MS;
        eased = sCurve(time);
        paint();
        if (time < 1) frame = requestAnimationFrame(tick);
        else ran.current = runKey;
      };
      frame = requestAnimationFrame(tick);
    } else {
      ran.current = runKey;
      paint();
    }

    const repaint = () => { ink = inkOf(canvas, alpha); paint(); };
    const size = typeof ResizeObserver === "function" && canvas.parentElement ? new ResizeObserver(paint) : null;
    size?.observe(canvas.parentElement!);
    const chosen = new MutationObserver(repaint);
    chosen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const system = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    system?.addEventListener?.("change", repaint);
    return () => {
      cancelAnimationFrame(frame);
      size?.disconnect();
      chosen.disconnect();
      system?.removeEventListener?.("change", repaint);
    };
  }, [ref, cell, alpha, runKey, reduced]);
}
