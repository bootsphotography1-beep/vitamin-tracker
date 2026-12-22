import { Component, createContext, createRef, type ReactNode, type RefObject } from "react";
import { holdUntilPainted } from "./holdUntilPainted";
import { MOTION_S_CURVE } from "./motionTokens";

export const RoutePreviewContext = createContext(false);
export const routeEase = MOTION_S_CURVE;
export const restingFrame = { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 };

export function slideFrame(offset: string, scale: number, opacity: number): Keyframe {
  return { transform: `translate3d(${offset}, 0, 0) scale(${scale})`, opacity };
}

export interface SwipeRelease {
  incoming: Keyframe;
  outgoing: Keyframe;
  exit: Keyframe;
  /** Velocity- and remaining-distance-adjusted settle duration in ms. */
  durationMs?: number;
}

export function cloneForMotion(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  for (const node of clone.querySelectorAll("iframe, video, audio, object, embed, .mike-blend-outgoing")) node.remove();
  const strip = (node: Element) => {
    // Avoid allocating an array copy of the NamedNodeMap
    // for every element in the outgoing diary or chart.
    for (let i = node.attributes.length - 1; i >= 0; i--) {
      const name = node.attributes[i].name;
      if (name === "id" || name === "data-testid" || name === "role" || name === "autofocus" || name.startsWith("aria-")) {
        node.removeAttribute(name);
      }
    }
  };
  strip(clone);
  // Skip SVG primitives (paths/circles/rects/g) which have no interactive/accessible identity attributes.
  for (const node of clone.querySelectorAll("*")) {
    if (node instanceof SVGElement && node.tagName !== "svg") continue;
    strip(node);
  }
  return clone;
}

/** One explicit forward hop that replaces the default cross-blend: the detail
 * slides in over an opaque, inert copy of the outgoing screen (`snapshot`), which
 * shifts and fades. The old pane is never cloned for it. */
export interface RouteHop {
  snapshot: HTMLElement | null;
  durationMs: number;
  easing: string;
  outgoingShift: string;
}

interface RouteBlendProps {
  routeKey: string;
  enabled: boolean;
  paneRef: RefObject<HTMLDivElement>;
  className: string;
  children: ReactNode;
  /** Local stacks commit synchronously. The shell plays after Suspense reveals its content. */
  direction?: 1 | -1;
  /** Called once per route change; a returned hop opts that change out of the default blend. */
  takeHop?: (routeKey: string) => RouteHop | null;
}

/** Capture the old DOM in React's before-mutation phase, including route changes
 * dispatched by descendants. An unresolved lazy route keeps that snapshot visible. */
export class RouteBlend extends Component<RouteBlendProps> {
  private container = createRef<HTMLDivElement>();
  private overlay: HTMLDivElement | null = null;
  private incoming: Animation | undefined;
  private outgoing: Animation | undefined;
  private pending: HTMLDivElement | null = null;
  private interruptedFrame: Keyframe | undefined;
  private queuedRelease: SwipeRelease | null = null;
  /** An adopted hop waiting for its destination to be ready (see `playHop`). */
  private hop: RouteHop | null = null;
  /** Where the outgoing screen sat on screen (its top edge, in px) when it was
   *  captured, and the clone's top margin. The new route can move the page area
   *  (Train has no Today header strip above it): the snapshot is pinned to where
   *  the old screen really was, so it never jumps or slides up as it leaves. */
  private snapTop: number | null = null;
  private snapMargin = 0;
  // Local stacks unmount their parent on push. Retain the inert before-mutation
  // snapshot for a finger-driven back gesture, including the parent's scroll.
  private parents: { key: string; node: HTMLElement; top: number }[] = [];

  revealParent() {
    const parent = this.parents.at(-1);
    const container = this.container.current;
    const pane = this.props.paneRef.current;
    if (!parent || !container || !pane) return false;
    const under = parent.node;
    under.classList.add("mike-stack-parent");
    under.setAttribute("inert", "");
    under.setAttribute("aria-hidden", "true");
    under.style.marginBlockStart = "0";
    under.style.top = `${parent.top - container.getBoundingClientRect().top}px`;
    container.prepend(under);
    pane.classList.add("mike-stack-front");
    return true;
  }

  hideParent() {
    this.container.current?.querySelector(":scope > .mike-stack-parent")?.remove();
    this.props.paneRef.current?.classList.remove("mike-stack-front");
  }

  getSnapshotBeforeUpdate(previous: RouteBlendProps) {
    if (previous.routeKey === this.props.routeKey) return null;
    const hop = this.props.takeHop?.(this.props.routeKey) ?? null;
    // A hop that never played belongs to a route that has already been left.
    this.clearHop();
    if (hop) {
      this.adoptHop(hop);
      return null;
    }
    const pane = this.props.paneRef.current;
    const container = this.container.current;
    if (!this.props.enabled || !pane?.animate || !container) {
      this.queuedRelease = null;
      return null;
    }
    if (this.pending) return null;

    if (this.incoming?.playState === "running") {
      const { transform, opacity } = getComputedStyle(pane);
      this.interruptedFrame = { transform, opacity: Number(opacity) };
    } else if (pane.style.transform) {
      this.interruptedFrame = { transform: pane.style.transform, opacity: Number(pane.style.opacity || 1) };
      pane.style.removeProperty("transform");
      pane.style.removeProperty("opacity");
    }
    this.cancelAnimations();

    this.snapTop = pane.getBoundingClientRect().top;
    this.snapMargin = 0;
    const clone = cloneForMotion(pane);
    clone.style.removeProperty("transform");
    clone.style.removeProperty("opacity");
    const overlay = document.createElement("div");
    overlay.className = "mike-blend-outgoing";
    overlay.setAttribute("inert", "");
    overlay.setAttribute("aria-hidden", "true");
    const scroller = container.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner");
    if (scroller) {
      this.snapMargin = -this.visibleOffset(container, scroller);
      clone.style.marginBlockStart = `${this.snapMargin}px`;
      overlay.style.height = `${scroller.clientHeight}px`;
    }
    // Train owns the top of the screen. Trends reinstates its 58pt header
    // before the old frame leaves, so the scroll viewport would crop Train.
    if (!this.props.direction && scroller && pane.querySelector(".tr-home, .tr-page")) {
      overlay.dataset.trainTop = String(scroller.getBoundingClientRect().top);
    }
    if (this.props.direction) {
      this.hideParent();
      const index = this.parents.findIndex(entry => entry.key === this.props.routeKey);
      if (index >= 0) this.parents.length = index;
      else if (this.props.direction === 1) {
        this.parents.push({ key: previous.routeKey, node: clone, top: this.snapTop });
      } else this.parents = [];
    }
    overlay.append(clone);
    this.pending = overlay;
    return null;
  }

  componentDidUpdate() {
    if (this.hop) return;
    if (!this.props.enabled) {
      this.cancelAnimations();
      this.pending = null;
      this.interruptedFrame = undefined;
      this.queuedRelease = null;
    } else if (this.pending && this.props.direction) {
      const release = this.queuedRelease ?? undefined;
      this.queuedRelease = null;
      this.play(this.props.direction, release);
    } else if (this.pending) {
      // The shell plays after Suspense reveals the new screen. Until then the
      // outgoing snapshot holds the frame it was released at instead of
      // jumping back to rest.
      const held = this.interruptedFrame;
      if (held) {
        this.pending.style.transform = String(held.transform ?? "");
        this.pending.style.opacity = String(held.opacity ?? "");
      }
      this.mountOverlay(this.pending);
    }
  }

  componentWillUnmount() {
    this.cancelAnimations();
    this.clearHop();
    this.queuedRelease = null;
  }

  /** Stage a swipe release frame for the next route transition. */
  stageRelease(release: SwipeRelease) {
    this.queuedRelease = release;
  }

  /** Discard any staged swipe release frame that did not commit a route change. */
  clearRelease() {
    this.queuedRelease = null;
  }

  private clearHop() {
    this.hop?.snapshot?.remove();
    this.hop = null;
  }

  private adoptHop(hop: RouteHop) {
    const pane = this.props.paneRef.current;
    pane?.style.removeProperty("transform");
    pane?.style.removeProperty("opacity");
    this.cancelAnimations();
    this.pending = null;
    this.interruptedFrame = undefined;
    this.queuedRelease = null;
    this.hop = hop;
  }

  /** Plays (or, when `instant`, settles) the adopted hop once its destination is
   * on screen. Returns false when there is no hop, so the caller plays the default blend. */
  playHop(instant: boolean) {
    const hop = this.hop;
    if (!hop) return false;
    this.hop = null;
    const pane = this.props.paneRef.current;
    const container = this.container.current;
    const snapshot = hop.snapshot;
    if (instant || !pane?.animate || !container) {
      snapshot?.remove();
      return true;
    }

    const scroller = container.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner");
    let overlay: HTMLDivElement | null = null;
    if (snapshot) {
      // Under the incoming pane, clipped to the page area, and laid out exactly
      // as the full-screen original so the map does not jump when it moves in.
      overlay = document.createElement("div");
      overlay.className = "mike-blend-outgoing mike-blend-hop";
      overlay.setAttribute("inert", "");
      overlay.setAttribute("aria-hidden", "true");
      if (scroller) {
        overlay.style.top = `${this.visibleOffset(container, scroller)}px`;
        overlay.style.height = `${scroller.clientHeight}px`;
      }
      container.append(overlay);
      const rect = overlay.getBoundingClientRect();
      Object.assign(snapshot.style, {
        position: "absolute",
        inset: "auto",
        zIndex: "auto",
        boxSizing: "border-box",
        left: `${-rect.left}px`,
        top: `${-rect.top}px`,
        width: `${window.innerWidth}px`,
        height: `${window.innerHeight}px`,
      });
      overlay.append(snapshot);
      this.overlay = overlay;
    }

    pane.classList.add("is-route-hop-in");
    if (scroller) pane.style.minHeight = `${scroller.clientHeight}px`;
    const timing = { duration: hop.durationMs, easing: hop.easing };
    this.incoming = pane.animate([{ transform: "translate3d(100%, 0, 0)" }, { transform: "translate3d(0, 0, 0)" }], timing);
    const settle = () => {
      pane.classList.remove("is-route-hop-in");
      pane.style.removeProperty("min-height");
    };
    this.incoming.addEventListener("finish", settle, { once: true });
    this.incoming.addEventListener("cancel", settle, { once: true });

    if (overlay) {
      const held = overlay;
      this.outgoing = held.animate(
        [
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
          { transform: `translate3d(${hop.outgoingShift}, 0, 0)`, opacity: 0 },
        ],
        { ...timing, fill: "forwards" },
      );
      const remove = () => {
        held.remove();
        if (this.overlay === held) this.overlay = null;
      };
      this.outgoing.addEventListener("finish", remove, { once: true });
      this.outgoing.addEventListener("cancel", remove, { once: true });
    }
    return true;
  }

  interrupt() {
    if (!this.pending) this.cancelAnimations();
  }

  play(direction: 1 | -1, release?: SwipeRelease) {
    const overlay = this.pending;
    const pane = this.props.paneRef.current;
    if (!overlay || !pane || !this.props.enabled) return;

    this.pending = null;
    this.mountOverlay(overlay);
    overlay.style.removeProperty("transform");
    overlay.style.removeProperty("opacity");
    const enter = release?.incoming ?? slideFrame(`${16 * direction}%`, pane.querySelector(".tr-home, .tr-page") ? 1 : 0.985, 0);
    const exit = release?.exit ?? slideFrame(`${-16 * direction}%`, overlay.dataset.trainTop != null ? 1 : 0.985, 0);
    const start = release?.outgoing ?? this.interruptedFrame ?? restingFrame;
    this.interruptedFrame = undefined;
    const inDuration = release?.durationMs ?? 280;
    const outDuration = release?.durationMs ?? 240;
    const easing = MOTION_S_CURVE;
    this.incoming = pane.animate([enter, restingFrame], { duration: inDuration, easing });
    this.outgoing = overlay.animate([start, exit], { duration: outDuration, easing, fill: "forwards" });
    // The finger has already painted both pages. Waiting two more frames
    // here makes a release feel stuck while the dock continues moving.
    if (!release) holdUntilPainted([this.incoming, this.outgoing]);
    const remove = () => {
      overlay.remove();
      if (this.overlay === overlay) this.overlay = null;
    };
    this.outgoing.addEventListener("finish", remove, { once: true });
    this.outgoing.addEventListener("cancel", remove, { once: true });
  }

  private visibleOffset(container: HTMLElement, scroller: HTMLElement) {
    return Math.max(0, scroller.getBoundingClientRect().top - container.getBoundingClientRect().top);
  }

  private mountOverlay(overlay: HTMLDivElement) {
    const container = this.container.current;
    if (!container) return;
    const scroller = container.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner");
    const shell = container.closest<HTMLElement>(".phone-shell");
    if (shell && overlay.dataset.trainTop != null) {
      overlay.style.top = `${Number(overlay.dataset.trainTop) - shell.getBoundingClientRect().top}px`;
      if (this.overlay !== overlay) shell.append(overlay);
      this.snapTop = null;
      this.overlay = overlay;
      return;
    }
    let top = scroller ? this.visibleOffset(container, scroller) : 0;
    if (this.snapTop != null) {
      // Measured once, on the first mount; a later mount (play after Suspense) reuses it.
      const drift = this.snapTop - (container.getBoundingClientRect().top + top + this.snapMargin);
      overlay.dataset.drift = Math.abs(drift) >= 0.5 ? String(drift) : "0";
      this.snapTop = null;
    }
    top += Number(overlay.dataset.drift || 0);
    if (scroller || top) overlay.style.top = `${top}px`;
    if (this.overlay !== overlay) container.append(overlay);
    this.overlay = overlay;
  }

  private cancelAnimations() {
    this.incoming?.cancel();
    this.outgoing?.cancel();
    this.overlay?.remove();
    this.incoming = undefined;
    this.outgoing = undefined;
    this.overlay = null;
  }

  render() {
    return <div ref={this.container} className={this.props.className}>{this.props.children}</div>;
  }
}
