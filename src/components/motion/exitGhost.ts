/* Exit ghosts: an exit animation for overlays that React unmounts in one commit.
 *
 * Most Mike sheets and dialogs are mounted with `{open ? <Sheet/> : null}`, `if (!open) return null`, or
 * `showModal()` on mount and `close()` on unmount. Their enter keyframes play, but on close they vanish in the same
 * frame. Rewiring each parent to keep its data alive through an exit would touch every caller, so the exit is
 * played by a copy instead.
 *
 * `useExitGhost(kind)` returns a callback ref for the overlay's root. React calls it with `null` while the node is
 * still in the document, just before removing it. At that moment a deep copy is inserted in its place (same parent,
 * or <body> for a modal <dialog>, whose top-layer placement a copy cannot keep), so nothing flickers. The copy is
 * inert, aria-hidden and stripped of ids and test ids, never replays its enter keyframes (popover.css
 * `.mike-exit-ghost`), plays a CSS transition or Web Animations exit and removes itself. React never sees it.
 *
 * Kinds: "sheet" slides the panel back down off the screen, "dialog" settles a centred card out (scale 0.97 and
 * fade), "drawer" slides left, "page" returns right, "fade" only fades. Scrims fade with the panel.
 * Reduce Motion: a short fade for every kind. With no Web Animations API (unit tests), nothing is copied.
 */

import { useCallback, useLayoutEffect, useRef, type RefCallback } from "react";

export type ExitGhostKind = "sheet" | "dialog" | "drawer" | "page" | "fade";

export interface ExitGhostOptions {
  /** Selector (inside the root) for the moving panel when the root is a full-screen scrim wrapper. */
  panel?: string;
  easing?: string;
  /** Optional nested scroller whose offset cloneNode cannot preserve. */
  scrollContainer?: string;
}

/** What a modal <dialog> looked like while it was still open: some dialogs close() themselves in a layout-effect
 *  cleanup, which React runs before it detaches the ref, so by then the dialog is already hidden. */
interface ModalSnapshot {
  rect: DOMRect;
  backdrop: string;
  transform: string;
}

function snapshotModal(node: HTMLElement): ModalSnapshot {
  return {
    rect: node.getBoundingClientRect(),
    backdrop: getComputedStyle(node, "::backdrop").backgroundColor,
    transform: getComputedStyle(node).transform,
  };
}

const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Sheet close matches MotionSheet (320 ms); centred cards and fades are quicker. */
export const EXIT_GHOST_MS: Record<ExitGhostKind, number> = { sheet: 320, drawer: 280, page: 200, dialog: 200, fade: 180 };
export const EXIT_GHOST_REDUCED_MS = 150;

function prefersReduced(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function isModalDialog(node: HTMLElement): boolean {
  if (typeof HTMLDialogElement === "undefined" || !(node instanceof HTMLDialogElement) || !node.open) return false;
  try {
    return node.matches(":modal");
  } catch {
    return true;
  }
}

function stripIdentity(root: HTMLElement) {
  for (const el of [root, ...Array.from(root.querySelectorAll<HTMLElement>("[id], [data-testid]"))]) {
    el.removeAttribute("id");
    el.removeAttribute("data-testid");
  }
}

/** Keyframes with the same transform function list at both ends and pixel distances. WKWebView runs these on the
 *  compositor; a mismatched list (matrix → matrix translateY(100%)) or a percentage made Core Animation jump straight
 *  to the end state on device, so the panel vanished while the scrim faded, even though desktop WebKit looked right. */
function exitKeyframes(kind: Exclude<ExitGhostKind, "page">, base: string, size: { width: number; height: number }): Keyframe[] {
  const pre = base && base !== "none" ? `${base} ` : "";
  // Clear the panel's own box plus its soft shadow.
  const dy = Math.ceil(size.height) + 40;
  const dx = Math.ceil(size.width) + 40;
  switch (kind) {
    case "sheet":
      return [{ transform: `${pre}translate3d(0px, 0px, 0px)` }, { transform: `${pre}translate3d(0px, ${dy}px, 0px)` }];
    case "drawer":
      return [{ transform: `${pre}translate3d(0px, 0px, 0px)` }, { transform: `${pre}translate3d(${-dx}px, 0px, 0px)` }];
    case "dialog":
      return [
        { transform: `${pre}scale(1)`, opacity: 1 },
        { transform: `${pre}scale(0.97)`, opacity: 0 },
      ];
    case "fade":
      return [{ opacity: 1 }, { opacity: 0 }];
  }
}

/** Play the exit for `node`, which React is about to remove. Returns false when no ghost could be made. */
export function playExitGhost(
  node: HTMLElement,
  kind: ExitGhostKind,
  options: ExitGhostOptions = {},
  snapshot: ModalSnapshot | null = null,
): boolean {
  if (typeof window === "undefined" || typeof node.animate !== "function" || !node.isConnected) return false;
  const parent = node.parentNode;
  if (!parent) return false;
  const live = isModalDialog(node) ? snapshotModal(node) : null;
  const modal = live ?? snapshot;
  if (!modal) {
    const nodeStyle = getComputedStyle(node);
    // Only out-of-flow overlays: an in-flow copy would push the layout around while it leaves.
    if (nodeStyle.position !== "fixed" && nodeStyle.position !== "absolute") return false;
    if (nodeStyle.display === "none" || nodeStyle.visibility === "hidden") return false;
  }

  const reduced = prefersReduced();
  const ms = reduced ? EXIT_GHOST_REDUCED_MS : EXIT_GHOST_MS[kind];
  const panelSource = options.panel ? node.querySelector<HTMLElement>(options.panel) : null;
  const panelBase = panelSource ? getComputedStyle(panelSource).transform : (modal?.transform ?? getComputedStyle(node).transform);
  const panelRect = panelSource ? panelSource.getBoundingClientRect() : (modal?.rect ?? node.getBoundingClientRect());
  const panelSize = { width: panelRect.width, height: panelRect.height };

  const ghost = node.cloneNode(true) as HTMLElement;
  stripIdentity(ghost);
  ghost.classList.add("mike-exit-ghost");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;

  let scrim: HTMLElement | null = null;
  if (modal) {
    // A copy cannot join the top layer without showModal (which would make the page inert and take focus), so it
    // stands in as a fixed, topmost, non-modal open dialog over a stand-in for its ::backdrop.
    const { rect, backdrop } = modal;
    ghost.setAttribute("open", "");
    Object.assign(ghost.style, {
      position: "fixed",
      zIndex: "2147483000",
      inset: "auto",
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      margin: "0",
      maxWidth: "none",
      maxHeight: "none",
    });
    if (backdrop && backdrop !== "rgba(0, 0, 0, 0)" && backdrop !== "transparent") {
      scrim = document.createElement("div");
      scrim.className = "mike-exit-ghost-scrim";
      scrim.setAttribute("aria-hidden", "true");
      Object.assign(scrim.style, { background: backdrop, zIndex: "2147482999" });
      document.body.append(scrim);
    }
    document.body.append(ghost);
  } else {
    parent.insertBefore(ghost, node);
  }

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    ghost.remove();
    scrim?.remove();
  };

  if (kind === "page") {
    const source = options.scrollContainer ? node.querySelector(options.scrollContainer) : node;
    const copy = options.scrollContainer ? ghost.querySelector(options.scrollContainer) : ghost;
    // WKWebView can skip the first paint of a new full-screen WAAPI layer.
    // Establish the current frame (even mid-entry) before changing the target.
    const style = getComputedStyle(node);
    ghost.style.opacity = style.opacity || "1";
    ghost.style.transform = style.transform || "none";
    const push = node.matches(".tr-full:is(.tr-editor,.tr-construction,.meal-note)");
    const transition = reduced ? `opacity ${ms}ms linear` :
      `opacity ${ms}ms ease-out, transform ${ms}ms ${EASE_OUT}`;
    ghost.style.setProperty("transition", transition, "important");
    if (source && copy) copy.scrollTop = source.scrollTop;
    ghost.getBoundingClientRect();
    if (!reduced) {
      const distance = push ? Math.ceil(panelSize.width || window.innerWidth) : 24;
      ghost.style.transform = `translate3d(${distance}px, 0px, 0px)`;
    }
    ghost.style.opacity = "0";
    const timeout = window.setTimeout(remove, ms + 120);
    ghost.addEventListener("transitionend", event => {
      if (event.target !== ghost || event.propertyName !== "opacity") return;
      window.clearTimeout(timeout);
      remove();
    });
    return true;
  }

  const panel = options.panel ? ghost.querySelector<HTMLElement>(options.panel) : null;
  const timing: KeyframeAnimationOptions = { duration: ms, easing: reduced ? "linear" : options.easing ?? EASE_OUT, fill: "forwards" };
  const animations: Animation[] = [];
  try {
    if (reduced) {
      animations.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], timing));
    } else if (panel) {
      // A scrim wrapper: the wrapper fades (scrim and panel together) while the panel moves.
      animations.push(panel.animate(exitKeyframes(kind, panelBase, panelSize), timing));
      animations.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: options.easing ?? "linear" }));
    } else {
      const frames = exitKeyframes(kind, panelBase, panelSize);
      animations.push(ghost.animate(frames, timing));
      if (kind === "sheet" || kind === "drawer") {
        // A bare panel keeps full opacity while it slides away; fade only the last stretch.
        animations.push(ghost.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], timing));
      }
    }
    if (scrim) animations.push(scrim.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: "linear" }));
  } catch {
    remove();
    return false;
  }

  const fallback = window.setTimeout(remove, ms + 120);
  void Promise.all(animations.map((a) => a.finished)).then(
    () => {
      window.clearTimeout(fallback);
      remove();
    },
    () => undefined,
  );
  return true;
}

/** Callback ref for an overlay root: plays `kind` as its exit when React removes it. Keep it on one stable node. */
export function useExitGhost<T extends HTMLElement = HTMLElement>(kind: ExitGhostKind, options: ExitGhostOptions = {}): RefCallback<T> {
  const nodeRef = useRef<T | null>(null);
  const snapshot = useRef<ModalSnapshot | null>(null);
  const config = useRef({ kind, options });
  config.current = { kind, options };
  // Call this hook before the component's own effects: on unmount its cleanup then runs first, while a modal
  // dialog is still open, even when the component closes the dialog in its own layout cleanup.
  useLayoutEffect(() => () => {
    const node = nodeRef.current;
    snapshot.current = node && isModalDialog(node) ? snapshotModal(node) : null;
  }, []);
  return useCallback((node: T | null) => {
    if (node) {
      nodeRef.current = node;
      snapshot.current = null;
      return;
    }
    const last = nodeRef.current;
    nodeRef.current = null;
    const before = snapshot.current;
    snapshot.current = null;
    if (last) playExitGhost(last, config.current.kind, config.current.options, before);
  }, []);
}

type AnyRef<T> = RefCallback<T> | { current: T | null } | null | undefined;

/** One stable callback ref feeding several refs (an exit ghost and the ref a component already uses). The refs
 *  themselves must be stable (useRef objects, useExitGhost callbacks): a new callback every render would make React
 *  detach and re-attach, and the ghost would play on every render. */
export function useMergedRefs<T>(...refs: AnyRef<T>[]): RefCallback<T> {
  const latest = useRef(refs);
  latest.current = refs;
  return useCallback((node: T | null) => {
    for (const ref of latest.current) {
      if (!ref) continue;
      if (typeof ref === "function") ref(node);
      else ref.current = node;
    }
  }, []);
}
