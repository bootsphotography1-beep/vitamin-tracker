import { easedProgress, onceGliding, runWith, type ReleaseTiming } from "./releaseMotion";
import { arriveByFinger, finishArrival } from "./swipeMotion";

/* The three tab pages as one strip under a finger on the tab bar.
 *
 * `t` is the tab position the bar reads from its pill. Page i stands at `t - i` pages from the middle, a
 * little smaller and fainter the further it is. While the finger is down every move paints that directly.
 * On release the same positions are handed to the compositor with the bar's own spring, and only then is the
 * new tab mounted: that work lands on the main thread, where it can no longer hold the pages up.
 *
 * The page being left is the live one until then. Mounting the new tab empties it, so a copy takes its place
 * in the strip, and the live page (now the new tab) waits underneath, unseen but already answering touches,
 * until its stand-in has come to rest on exactly the same spot. */

export const STRIP_SCALE = 0.06;
export const STRIP_FADE = 0.45;

export interface StripPose { x: number; scale: number; opacity: number }

/** `d` is the page's distance from the middle, in pages: 0 in view, 1 one page to the right. */
export function stripPose(d: number, width: number): StripPose {
  const away = Math.min(1, Math.abs(d));
  return { x: d * width, scale: 1 - STRIP_SCALE * away, opacity: 1 - STRIP_FADE * away };
}

const css = ({ x, scale, opacity }: StripPose) => ({
  transform: `translate3d(${x.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`,
  opacity: Number(opacity.toFixed(3)),
});

/** Keyframes for something painted from `t`, while `t` goes from `from` to `to`. A page's pose has a corner
 *  where it passes the middle and where it leaves the screen, one tab either side of `index`, so those
 *  moments get frames of their own. */
function framesAlong(index: number, from: number, to: number, paint: (t: number) => Keyframe): Keyframe[] {
  const stops = [0, 1];
  if (from !== to) {
    for (const corner of [index - 1, index, index + 1]) {
      const q = (corner - from) / (to - from);
      if (q > 0.001 && q < 0.999) stops.push(q);
    }
  }
  return stops.sort((a, b) => a - b).map((offset) => ({ ...paint(from + (to - from) * offset), offset }));
}

export function stripKeyframes(index: number, from: number, to: number, width: number): Keyframe[] {
  return framesAlong(index, from, to, (t) => ({ ...css(stripPose(index - t, width)) }));
}

export interface StripStage {
  /** The live page. */
  live: () => HTMLElement | null;
  /** A copy of the live page, already standing where the page stands. */
  copyLive: () => HTMLElement | null;
  /** The shared header, which Train (the last tab) does not have. */
  header: () => HTMLElement | null;
  /** The small title in it, which is the live page's own. */
  title: () => HTMLElement | null;
  /** Mount the tab at `index` as the live page. */
  open: (index: number) => void;
  /** The strip is back at rest. */
  onRest: () => void;
  width: () => number;
  /** Where a page beside the live one is put. */
  host: () => HTMLElement | null;
  tabs: number;
  /** The tab without the shared header. */
  bareIndex: number;
}

interface Settle extends ReleaseTiming { from: number; to: number; startedAt: number }

export class TabStrip {
  /** Finger or spring, the strip owns the pages. */
  active = false;
  t = 0;
  private width = 390;
  /** The tab the live page shows as part of the strip; null once it waits under its stand-in. */
  private liveIndex: number | null = null;
  /** The tab that is mounted (or asked for). */
  private current = 0;
  private pages = new Map<number, HTMLElement>();
  private copies = new Set<HTMLElement>();
  /** Each tab as it was last drawn. A quick finger gets there before the tab can be drawn again. */
  private kept = new Map<number, HTMLElement>();
  private settle: Settle | null = null;
  private animations = new Map<HTMLElement, Animation>();
  private clock: Animation | undefined;
  private opening: number | null = null;
  private openFrame: number | null = null;
  private awaiting: number | null = null;
  private restTimer: number | null = null;
  /** The title as it stood when the finger landed, and whose it is. */
  private freeTitle: (() => void) | null = null;
  private title: { node: HTMLElement; shown: number; index: number } | null = null;
  private keptWidth = 0;

  constructor(private stage: StripStage) {}

  /** The bar was grabbed with tab `index` showing. */
  begin(index: number) {
    if (this.active) return;
    this.active = true;
    this.current = index;
    this.liveIndex = index;
    this.t = index;
    this.width = this.stage.width();
    if (this.width !== this.keptWidth) this.kept.clear();
    this.keptWidth = this.width;
    const host = this.stage.host();
    for (let i = 0; host && i < this.stage.tabs; i++) {
      const last = this.kept.get(i);
      if (i === index || !last || this.pages.has(i)) continue;
      this.kept.delete(i);
      if (!last.firstChild) continue;
      this.copies.add(last);
      this.pages.set(i, last);
      host.append(last);
    }
    // Neighbours drawn while the finger was still resting stand at the side already.
    this.paint();
    const live = this.stage.live();
    const scroller = live?.closest<HTMLElement>(".scroll-viewport");
    if (live && scroller) {
      // Shrink about the middle of what is on screen, not of a page that may be ten screens long.
      const middle = scroller.getBoundingClientRect().top + scroller.clientHeight / 2 - live.getBoundingClientRect().top;
      live.style.transformOrigin = `50% ${middle.toFixed(1)}px`;
    }
    const header = this.stage.header();
    if (header) header.style.transition = "none";
    this.freeTitle?.();
    const title = this.stage.title();
    const shown = title ? Number(getComputedStyle(title).opacity) || 0 : 0;
    this.title = title && shown > 0 ? { node: title, shown, index } : null;
    if (title && this.title) title.style.transition = "none";
  }

  /** A neighbour has been drawn (or went away). True when there was nothing in its place until now. */
  attach(index: number, node: HTMLElement | null): boolean {
    const old = this.pages.get(index);
    if (!node) {
      if (old && !this.copies.has(old)) {
        this.pages.delete(index);
        this.keep(index, old);
      }
      return false;
    }
    if (old === node) return false;
    if (old) this.drop(old);
    this.pages.set(index, node);
    if (this.active) this.place(index, node);
    else node.style.opacity = "0";
    return !old && this.active;
  }

  has(index: number) { return this.pages.has(index); }
  hasKept(index: number) { return this.kept.has(index); }

  /** Hold on to what a drawn page shows; `contents` stands in for a page that never went on screen. */
  keep(index: number, node: HTMLElement, contents?: HTMLElement) {
    const inside = contents ? [contents] : [...node.childNodes];
    if (inside.length === 0) return;
    const copy = node.cloneNode(false) as HTMLElement;
    for (const name of ["transform", "opacity"]) copy.style.removeProperty(name);
    copy.setAttribute("inert", "");
    copy.append(...inside);
    this.keptWidth ||= this.stage.width();
    this.kept.set(index, copy);
  }

  /** Follow the finger. */
  move(t: number) {
    if (!this.active) return;
    this.t = t;
    this.paint();
  }

  /** Where the pages are right now, finger or spring. */
  painted(): number {
    if (!this.settle) return this.t;
    const { from, to, startedAt, durationMs } = this.settle;
    const q = this.clock ? easedProgress(this.clock) : Math.min(1, (performance.now() - startedAt) / durationMs);
    return from + (to - from) * q;
  }

  /** Take hold of pages that are still gliding, exactly where they are. */
  grab(): number {
    const t = this.painted();
    this.flushOpen();
    this.stopSettle();
    this.t = t;
    this.paint();
    return t;
  }

  /** Let go: glide to tab `to`, and open it if it is not the one showing. */
  release(to: number, timing: ReleaseTiming) {
    if (!this.active) return;
    this.settle = { ...timing, from: this.t, to, startedAt: performance.now() };
    for (const [index, node] of this.pages) this.animate(node, index);
    const live = this.stage.live();
    if (live && this.liveIndex != null) this.animate(live, this.liveIndex);
    this.animateHeader();
    if (this.restTimer != null) window.clearTimeout(this.restTimer);
    this.restTimer = window.setTimeout(this.land, timing.durationMs + 24);
    if (to === this.current) return;
    this.opening = to;
    onceGliding(() => this.clock, (id) => { this.openFrame = id; }, () => this.flushOpen());
  }

  /** The tab at `index` is mounted in the live page. Returns false when the strip has no part in it. */
  opened(index: number): boolean {
    if (!this.active) return false;
    if (index !== this.awaiting) {
      this.end();
      return false;
    }
    this.awaiting = null;
    this.current = index;
    if (!this.pages.has(index)) {
      // No stand-in was drawn in time: the live page takes its own place in the strip.
      const live = this.stage.live();
      this.liveIndex = index;
      if (live) this.place(index, live);
    }
    if (!this.settle) return true;
    if (performance.now() - this.settle.startedAt >= this.settle.durationMs + 24) this.land();
    return true;
  }

  /** Stop everything and show the live page as it is. */
  end = () => {
    if (!this.active) return;
    if (this.openFrame != null) cancelAnimationFrame(this.openFrame);
    this.openFrame = null;
    this.opening = null;
    this.awaiting = null;
    this.stopSettle();
    this.active = false;
    const live = this.stage.live();
    if (this.liveIndex == null) finishArrival(live);
    this.liveIndex = null;
    if (live) for (const name of ["transform", "transform-origin", "opacity"]) live.style.removeProperty(name);
    const header = this.stage.header();
    if (header) for (const name of ["opacity", "visibility", "transition"]) header.style.removeProperty(name);
    if (this.title) {
      const { node } = this.title;
      this.title = null;
      // The header has to say whose title it is now before this one may be seen again.
      this.freeTitle = () => {
        window.clearTimeout(timer);
        this.freeTitle = null;
        node.style.removeProperty("opacity");
        node.style.removeProperty("transition");
      };
      const timer = window.setTimeout(this.freeTitle, 60);
    }
    for (const [index, node] of this.pages) {
      if (index === this.current) continue;
      if (this.copies.has(node)) this.kept.set(index, node);
      else {
        node.style.display = "none";
        this.keep(index, node);
        this.kept.get(index)?.style.removeProperty("display");
      }
    }
    this.kept.delete(this.current);
    for (const node of [...this.copies]) this.drop(node);
    this.pages.clear();
    this.stage.onRest();
  };

  private flushOpen() {
    const index = this.opening;
    if (index == null) return;
    if (this.openFrame != null) cancelAnimationFrame(this.openFrame);
    this.openFrame = null;
    this.opening = null;
    this.awaiting = index;
    const live = this.stage.live();
    if (this.liveIndex != null) {
      const copy = this.stage.copyLive();
      const old = this.liveIndex;
      this.liveIndex = null;
      if (copy) {
        this.copies.add(copy);
        this.pages.set(old, copy);
        this.place(old, copy);
      }
    }
    if (live) {
      this.animations.get(live)?.cancel();
      this.animations.delete(live);
      live.style.transform = "";
      live.style.opacity = "0";
    }
    arriveByFinger();
    this.stage.open(index);
  }

  private land = () => {
    this.restTimer = null;
    if (this.opening != null) this.flushOpen();
    // The new tab is still loading: its stand-in keeps the screen until it is there.
    if (this.awaiting != null) return;
    this.end();
  };

  private stopSettle() {
    if (this.restTimer != null) window.clearTimeout(this.restTimer);
    this.restTimer = null;
    this.settle = null;
    this.clock = undefined;
    for (const animation of this.animations.values()) animation.cancel();
    this.animations.clear();
  }

  private place(index: number, node: HTMLElement) {
    if (this.settle) this.animate(node, index);
    else this.paintNode(node, index - this.t);
  }

  private paint() {
    for (const [index, node] of this.pages) this.paintNode(node, index - this.t);
    const live = this.stage.live();
    if (live && this.liveIndex != null) this.paintNode(live, this.liveIndex - this.t);
    const header = this.stage.header();
    if (header) {
      header.style.visibility = "visible";
      header.style.opacity = this.headerOpacity(this.t).toFixed(3);
    }
    if (this.title) this.title.node.style.opacity = this.titleOpacity(this.t).toFixed(3);
  }

  private paintNode(node: HTMLElement, d: number) {
    const { transform, opacity } = css(stripPose(d, this.width));
    node.style.transform = transform;
    node.style.opacity = String(opacity);
  }

  private headerOpacity(t: number) {
    return Math.min(1, Math.abs(t - this.stage.bareIndex));
  }

  /** Gone by the time its page is half way out. */
  private titleOpacity(t: number) {
    return this.title ? this.title.shown * Math.max(0, 1 - 2 * Math.abs(t - this.title.index)) : 0;
  }

  private animate(node: HTMLElement, index: number) {
    const settle = this.settle;
    if (!settle) return;
    // The style underneath is where the glide ends, so nothing can flash when it is over.
    this.paintNode(node, index - settle.to);
    this.play(node, stripKeyframes(index, settle.from, settle.to, this.width));
  }

  private animateHeader() {
    const header = this.stage.header();
    const settle = this.settle;
    if (this.title && settle) {
      const { node } = this.title;
      node.style.opacity = this.titleOpacity(settle.to).toFixed(3);
      this.play(node, [0, 0.25, 0.5, 0.75, 1].map((offset) => ({
        opacity: this.titleOpacity(settle.from + (settle.to - settle.from) * offset), offset,
      })));
    }
    if (!header || !settle) return;
    header.style.visibility = "visible";
    header.style.opacity = this.headerOpacity(settle.to).toFixed(3);
    this.play(header, framesAlong(this.stage.bareIndex, settle.from, settle.to, (t) => ({ opacity: this.headerOpacity(t) })));
  }

  private play(node: HTMLElement, frames: Keyframe[]) {
    const settle = this.settle;
    if (!settle || typeof node.animate !== "function") return;
    this.animations.get(node)?.cancel();
    const animation = node.animate(frames, { duration: settle.durationMs, easing: settle.easing, fill: "forwards" });
    // A page that joins late joins the glide where it is.
    runWith(animation, this.clock);
    this.clock ??= animation;
    this.animations.set(node, animation);
  }

  private drop(node: HTMLElement) {
    this.animations.get(node)?.cancel();
    this.animations.delete(node);
    if (this.copies.delete(node)) node.remove();
  }
}
