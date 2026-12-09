import { useEffect } from "react";

/* Aligns the refraction layer of fixed glass chrome (dock, "+", header avatar, edit pills) with the
 * page's glow field (src/styles/app-depth.css).
 *
 * WebKit (iOS WKWebView) cannot run `backdrop-filter: url(#svg-filter)`, so the glass does not
 * displace what is behind it. Instead each piece of chrome paints its own copy of the glow field
 * in a ::before, scaled a little more than the page's (LENS) and nudged toward the screen centre,
 * so the same light shows through slightly bent. For that copy to line up with the page behind
 * the chrome it needs the chrome's position in the viewport; this module measures it and
 * publishes four custom properties on each element:
 *
 *   --gr-px / --gr-py   background-position of the field copy, px
 *   --gr-bw / --gr-bh   background-size of the field copy, px
 *
 * Cost control: chrome is fixed, so nothing here runs on scroll. Measurement is requested on
 * resize, orientation change, visual-viewport resize, and when matching elements are added; any
 * number of requests in one frame collapse to ONE requestAnimationFrame pass that batches every
 * read before every write, and an element is only written when a value moved by more than half a
 * pixel. Cards never use this (they are CSS-only). */

/** Fixed chrome that gets an aligned refraction layer. Keep in step with app-depth.css §3a. */
export const GLASS_CHROME_SELECTOR = [
  ".phone-bottom .bottom-nav.ms-dock",
  ".phone-bottom .ms-add-button",
  ".phone-shell .mike-header-avatar",
  ".tle-pill",
].join(", ");

/** The page layer (body::after) is drawn at about this scale (it breathes 1.06 → 1.10). */
export const PAGE_FIELD_SCALE = 1.08;
/** The lens: the chrome's copy of the field is this much larger again, which bends the light. */
export const LENS_SCALE = 1.06;
/** Largest nudge toward the screen centre, px (reached at the screen edge). */
export const LENS_NUDGE_PX = 7;

export interface RefractionRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface RefractionVars {
  px: number;
  py: number;
  bw: number;
  bh: number;
}

/** The background-position/size that makes an element's field copy sample the page field at the
 *  element's own position, then bends it by LENS_SCALE and a small nudge. Pure. */
export function computeRefraction(rect: RefractionRect, viewport: { width: number; height: number }): RefractionVars {
  const { width: vw, height: vh } = viewport;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  // The field fraction, in px of an unscaled viewport, that the page shows at this element's centre.
  const fieldX = (cx - vw / 2) / PAGE_FIELD_SCALE + vw / 2;
  const fieldY = (cy - vh / 2) / PAGE_FIELD_SCALE + vh / 2;
  const scale = PAGE_FIELD_SCALE * LENS_SCALE;
  const nudgeX = vw > 0 ? ((vw / 2 - cx) / vw) * 2 * LENS_NUDGE_PX : 0;
  const nudgeY = vh > 0 ? ((vh / 2 - cy) / vh) * 2 * LENS_NUDGE_PX : 0;
  return {
    px: rect.width / 2 - fieldX * scale + nudgeX,
    py: rect.height / 2 - fieldY * scale + nudgeY,
    bw: vw * scale,
    bh: vh * scale,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface GlassRefractionEnv {
  /** requestAnimationFrame, injectable for tests. */
  raf: (cb: () => void) => number;
  cancelRaf: (id: number) => void;
  viewport: () => { width: number; height: number };
  query: () => Iterable<HTMLElement>;
}

export interface GlassRefractionSync {
  /** Ask for a measurement. Any number of calls before the next frame cost one pass. */
  schedule: () => void;
  /** Measure and write now (what the frame callback runs). Returns how many elements were written. */
  flush: () => number;
  dispose: () => void;
}

export function createGlassRefractionSync(env: GlassRefractionEnv): GlassRefractionSync {
  let pending: number | null = null;
  let disposed = false;
  const last = new WeakMap<HTMLElement, RefractionVars>();

  const flush = (): number => {
    if (disposed) return 0;
    const viewport = env.viewport();
    if (viewport.width <= 0 || viewport.height <= 0) return 0;
    // Reads first (one layout), then writes: no read/write interleaving.
    const reads: Array<{ el: HTMLElement; next: RefractionVars }> = [];
    for (const el of env.query()) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      reads.push({ el, next: computeRefraction({ left: r.left, top: r.top, width: r.width, height: r.height }, viewport) });
    }
    let written = 0;
    for (const { el, next } of reads) {
      const prev = last.get(el);
      if (
        prev &&
        Math.abs(prev.px - next.px) < 0.5 &&
        Math.abs(prev.py - next.py) < 0.5 &&
        Math.abs(prev.bw - next.bw) < 0.5 &&
        Math.abs(prev.bh - next.bh) < 0.5
      ) {
        continue;
      }
      last.set(el, next);
      el.style.setProperty("--gr-px", `${round1(next.px)}px`);
      el.style.setProperty("--gr-py", `${round1(next.py)}px`);
      el.style.setProperty("--gr-bw", `${round1(next.bw)}px`);
      el.style.setProperty("--gr-bh", `${round1(next.bh)}px`);
      written += 1;
    }
    return written;
  };

  const schedule = () => {
    if (disposed || pending !== null) return;
    pending = env.raf(() => {
      pending = null;
      flush();
    });
  };

  return {
    schedule,
    flush,
    dispose: () => {
      disposed = true;
      if (pending !== null) env.cancelRaf(pending);
      pending = null;
    },
  };
}

/* One shared sync for the whole app, reference counted so a remount never doubles the listeners. */
let shared: { sync: GlassRefractionSync; teardown: () => void } | null = null;
let refs = 0;

function nodeMatters(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  return el.matches(GLASS_CHROME_SELECTOR) || el.querySelector(GLASS_CHROME_SELECTOR) !== null;
}

function start(): { sync: GlassRefractionSync; teardown: () => void } {
  const sync = createGlassRefractionSync({
    raf: (cb) => window.requestAnimationFrame(cb),
    cancelRaf: (id) => window.cancelAnimationFrame(id),
    viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
    query: () => Array.from(document.querySelectorAll<HTMLElement>(GLASS_CHROME_SELECTOR)),
  });
  const onChange = () => sync.schedule();
  window.addEventListener("resize", onChange);
  window.addEventListener("orientationchange", onChange);
  const vv = window.visualViewport;
  vv?.addEventListener("resize", onChange);
  // Chrome that mounts later (the edit pills, a re-mounted dock) gets measured on its first frame.
  const mo = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (nodeMatters(node)) {
          sync.schedule();
          return;
        }
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
  // Web fonts and the first layout settle after mount.
  document.fonts?.ready.then(onChange).catch(() => {});
  sync.schedule();
  return {
    sync,
    teardown: () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("orientationchange", onChange);
      vv?.removeEventListener("resize", onChange);
      mo.disconnect();
      sync.dispose();
    },
  };
}

/** Mount once near the phone's chrome (see AppDepthLayer). */
export function useGlassRefractionSync(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (refs === 0) shared = start();
    refs += 1;
    return () => {
      refs -= 1;
      if (refs === 0 && shared) {
        shared.teardown();
        shared = null;
      }
    };
  }, []);
}
