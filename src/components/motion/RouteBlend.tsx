import { Component, createContext, createRef, type ReactNode, type RefObject } from "react";

export const RoutePreviewContext = createContext(false);
export const routeEase = "cubic-bezier(0.22, 1, 0.36, 1)";
export const restingFrame = { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 };

export function slideFrame(offset: string, scale: number, opacity: number): Keyframe {
  return { transform: `translate3d(${offset}, 0, 0) scale(${scale})`, opacity };
}

export interface SwipeRelease {
  incoming: Keyframe;
  outgoing: Keyframe;
  exit: Keyframe;
}

export function cloneForMotion(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  for (const node of clone.querySelectorAll("iframe, video, audio, object, embed, .mike-blend-outgoing")) node.remove();
  for (const node of [clone, ...clone.querySelectorAll("*")]) {
    for (const { name } of Array.from(node.attributes)) {
      if (/^(id|data-testid|role|autofocus|aria-.*)$/.test(name)) node.removeAttribute(name);
    }
  }
  return clone;
}

interface RouteBlendProps {
  routeKey: string;
  enabled: boolean;
  paneRef: RefObject<HTMLDivElement>;
  className: string;
  children: ReactNode;
  /** Local stacks commit synchronously. The shell plays after Suspense reveals its content. */
  direction?: 1 | -1;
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

  getSnapshotBeforeUpdate(previous: RouteBlendProps) {
    const pane = this.props.paneRef.current;
    const container = this.container.current;
    if (!this.props.enabled || previous.routeKey === this.props.routeKey || !pane?.animate || !container) return null;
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

    const clone = cloneForMotion(pane);
    clone.style.removeProperty("transform");
    clone.style.removeProperty("opacity");
    const overlay = document.createElement("div");
    overlay.className = "mike-blend-outgoing";
    overlay.setAttribute("inert", "");
    overlay.setAttribute("aria-hidden", "true");
    const scroller = container.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner");
    if (scroller) {
      clone.style.marginBlockStart = `-${this.visibleOffset(container, scroller)}px`;
      overlay.style.height = `${scroller.clientHeight}px`;
    }
    overlay.append(clone);
    this.pending = overlay;
    return null;
  }

  componentDidUpdate() {
    if (!this.props.enabled) {
      this.cancelAnimations();
      this.pending = null;
      this.interruptedFrame = undefined;
    } else if (this.pending && this.props.direction) {
      this.play(this.props.direction);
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
    const enter = release?.incoming ?? slideFrame(`${16 * direction}%`, 0.985, 0);
    const exit = release?.exit ?? slideFrame(`${-16 * direction}%`, 0.985, 0);
    const start = release?.outgoing ?? this.interruptedFrame ?? restingFrame;
    this.interruptedFrame = undefined;
    this.incoming = pane.animate([enter, restingFrame], { duration: 460, easing: routeEase });
    this.outgoing = overlay.animate([start, exit], { duration: 440, easing: routeEase });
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
    if (scroller) overlay.style.top = `${this.visibleOffset(container, scroller)}px`;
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
