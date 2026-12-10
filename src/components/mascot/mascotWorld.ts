import { useSyncExternalStore } from "react";
import { collectCards, collectKeepouts } from "./measure";
import { buildPlatforms, type Platform, type Rect } from "./platforms";

/**
 * Where the buddy may stand, measured from the live DOM (spec section 6). The layout is read in ONE batch when something
 * changes: on mount, on resize, when the content changes (debounced 150 ms) and when the controller returns from a scroll. Never per frame.
 * The values are viewport coordinates in CSS pixels.
 */
export interface MascotWorld {
  viewport: { w: number; h: number };
  insets: { top: number; bottom: number };
  keepouts: Rect[];
  cards: Rect[];
  home: Rect | null;
  ring: { x: number; y: number } | null;
  calories: Rect | null;
  meals: Record<string, { x: number; y: number }>;
  platforms: Platform[];
  /** The right screen edge, about 62% down: where the buddy peeks while Today scrolls. Not a standing place. */
  edgePeek: { x: number; y: number };
  stamp: number;
  scrollLimit: number;
}

const EMPTY: MascotWorld = { viewport: { w: 0, h: 0 }, insets: { top: 0, bottom: 0 }, keepouts: [], cards: [], home: null, ring: null, calories: null, meals: {}, platforms: [], edgePeek: { x: 0, y: 0 }, stamp: 0, scrollLimit: 0 };
let world = EMPTY;
const listeners = new Set<() => void>();

const px = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const rectOf = (e: Element | null): Rect | null => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width > 0 ? { x: b.x, y: b.y, w: b.width, h: b.height } : null; };

export function measureWorld(): MascotWorld {
  const vw = window.innerWidth, vh = window.innerHeight;
  const root = document.querySelector(".phone-shell .scroll-viewport") ?? document.body;
  const scrollLimit = Math.max(0, root.scrollHeight - root.clientHeight);
  const cs = getComputedStyle(document.documentElement);
  const safeTop = px(cs.getPropertyValue("--safe-top"));
  const dock = rectOf(document.querySelector(".ms-dock"));
  const add = rectOf(document.querySelector(".ms-add-button"));
  const header = rectOf(document.querySelector(".phone-shell > header, .phone-shell .app-header"));
  const home = rectOf(document.querySelector("[data-mascot-home]"));
  const stage = rectOf(root.querySelector('[data-testid="score-stage"]'));
  const ring = stage ? { x: stage.x + stage.w / 2, y: stage.y + stage.h / 2 } : null;
  const calories = rectOf(root.querySelector(".mike-today-calories"));
  const meals: MascotWorld["meals"] = {};
  root.querySelectorAll('[id^="diary-meal-"]').forEach((node) => {
    const r = rectOf(node);
    if (r) meals[node.id.slice("diary-meal-".length)] = { x: r.x + r.w / 2, y: r.y };
  });
  const insets = { top: Math.max(safeTop, header ? header.y + header.h : 0), bottom: 34 };
  const chrome: Rect[] = [dock, add].filter((r): r is Rect => !!r);
  // Everything on screen that the layer's own chrome is not: text, numbers, controls.
  const keepouts = collectKeepouts(document.body, vw, vh);
  const band: Rect = { x: vw - 96, y: vh - 96 - insets.bottom, w: 96, h: 96 + insets.bottom };
  keepouts.push(...chrome, band, { x: 0, y: 0, w: vw, h: insets.top });
  const cards = collectCards(root);
  const platforms = buildPlatforms({ viewport: { w: vw, h: vh }, insets, keepouts, cards, home, chromeTop: dock ? dock.y : null });
  return { viewport: { w: vw, h: vh }, insets, keepouts, cards, home, ring, calories, meals, platforms, edgePeek: { x: vw, y: Math.round(vh * 0.62) }, stamp: performance.now(), scrollLimit };
}

export function getWorld(): MascotWorld { return world; }
function emit() { listeners.forEach((l) => l()); }
export function refreshWorld(): void { world = measureWorld(); emit(); }

/** Start watching. Returns a stop function. Reads happen only inside the debounced callbacks. */
export function startWorldObserver(): () => void {
  let t: number | null = null;
  const later = (ms: number) => { if (t != null) window.clearTimeout(t); t = window.setTimeout(() => { t = null; if (!document.hidden) refreshWorld(); }, ms); };
  const onResize = () => later(150);
  const scroller = document.querySelector(".phone-shell .scroll-viewport");
  window.addEventListener("resize", onResize);
  const mo = new MutationObserver(() => later(150));
  mo.observe(scroller ?? document.body, { childList: true, subtree: true, characterData: true });
  const resize = new ResizeObserver(onResize);
  if (scroller) resize.observe(scroller);
  const content = scroller?.querySelector("[data-testid=today-screen]");
  if (content) resize.observe(content);
  later(0);
  return () => {
    window.removeEventListener("resize", onResize);
    resize.disconnect();
    mo.disconnect();
    if (t != null) window.clearTimeout(t);
  };
}

export function useMascotWorld(): MascotWorld {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, getWorld, () => EMPTY);
}
