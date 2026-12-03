import { cloneForMotion, type RouteHop } from "./RouteBlend";

/* Nutrient map tile → nutrient detail (under Trends) is one explicit route hop.
 *
 * The tile hands over its map root. An inert, opaque copy of it is pinned over
 * the whole screen at once, so nothing under it (Today while it unmounts, the
 * lazy route's fallback, the old pane) can show through. RouteBlend adopts the
 * copy in its before-mutation phase, keeps it until the detail is ready, then
 * plays: detail translateX 100% → 0, map translateX 0 → −30% while it fades.
 * The token is bound to the destination route key and consumed once, so Back,
 * ✕ and every other hop keep their normal behaviour. */

export const HOP_MS = 320;
export const HOP_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
export const HOP_OUTGOING_SHIFT = "-30%";
/** Above the map itself (z-index 1200), so the copy replaces it without a seam. */
const SNAPSHOT_Z = "1201";
/** The commit that adopts the token is synchronous with the tap; this only
 *  frees a copy that no RouteBlend ever claimed. */
const UNCLAIMED_MS = 1000;

interface ArmedHop {
  to: string;
  snapshot: HTMLElement | null;
  timer: number;
}

let hosts = 0;
let armed: ArmedHop | null = null;

/** A mounted RouteBlend shell announces itself; without one (desktop) no copy is made. */
export function registerNutrientHopHost() {
  hosts += 1;
  return () => { hosts = Math.max(0, hosts - 1); };
}

function snapshotMap(map: HTMLElement): HTMLElement | null {
  try {
    const clone = cloneForMotion(map);
    // A tap during the opening flight must freeze the tiles where they are.
    const freeze = (source: Element, copy: Element | undefined, properties: ("transform" | "opacity")[]) => {
      if (!copy) return;
      const computed = getComputedStyle(source);
      for (const property of properties) {
        const value = computed[property];
        if (value && value !== "none" && !(property === "opacity" && value === "1")) (copy as HTMLElement).style[property] = value;
      }
    };
    freeze(map, clone, ["opacity"]);
    const head = map.querySelector(".nm-head");
    if (head) freeze(head, clone.querySelector(".nm-head") ?? undefined, ["opacity"]);
    const copies = clone.querySelectorAll(".nm-tile-inner");
    map.querySelectorAll(".nm-tile-inner").forEach((tile, index) => freeze(tile, copies[index], ["transform"]));
    // The copy must be opaque: no hole onto Today, no half-faded dim, no unlaunched tile hidden.
    const dim = clone.querySelector<HTMLElement>(".nm-backdrop");
    if (dim) Object.assign(dim.style, { opacity: "1", webkitMaskImage: "none", maskImage: "none" });
    clone.querySelectorAll<HTMLElement>(".nm-tile[data-waiting]").forEach((tile) => tile.removeAttribute("data-waiting"));
    clone.querySelectorAll<HTMLElement>("button, [tabindex]").forEach((node) => { node.tabIndex = -1; });
    clone.setAttribute("inert", "");
    clone.setAttribute("aria-hidden", "true");
    clone.dataset.mikeHopSnapshot = "true";
    Object.assign(clone.style, { position: "fixed", inset: "0", zIndex: SNAPSHOT_Z, pointerEvents: "none" });
    return clone;
  } catch {
    return null;
  }
}

/** Call in the tap handler, before dispatching the navigation. `map` is optional:
 *  without it the hop still opts out of the Today snapshot and just slides the detail in. */
export function armNutrientHop(nutrientId: string, map?: HTMLElement | null) {
  discardNutrientHop();
  if (hosts === 0) return;
  const snapshot = map ? snapshotMap(map) : null;
  if (snapshot) document.body.append(snapshot);
  const timer = window.setTimeout(discardNutrientHop, UNCLAIMED_MS);
  armed = { to: `nutrients/${nutrientId}`, snapshot, timer };
}

/** RouteBlend's `takeHop`: hands the armed hop to the route change it was armed for. */
export function takeNutrientHop(routeKey: string): RouteHop | null {
  const hop = armed;
  if (!hop || hop.to !== routeKey) return null;
  window.clearTimeout(hop.timer);
  armed = null;
  return { snapshot: hop.snapshot, durationMs: HOP_MS, easing: HOP_EASE, outgoingShift: HOP_OUTGOING_SHIFT };
}

export function discardNutrientHop() {
  if (!armed) return;
  window.clearTimeout(armed.timer);
  armed.snapshot?.remove();
  armed = null;
}
