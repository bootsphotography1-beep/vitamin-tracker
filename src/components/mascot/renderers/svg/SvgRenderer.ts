import type { BuddyRenderer, Reaction, ReactionOptions, SleepMode } from "../types";
import { spring } from "../../motionTiming";
import { rigSvg, type RigBuddy, type RigEyes, type RigMouth, type RigPose, type RigTheme } from "./rigSvg";
import { accessoryMarkup, COSMETIC_PLACE, type CosmeticId, type CosmeticSlot } from "./accessories";

interface Clip { eyes?: RigEyes; mouth?: RigMouth; ms: number; pulses: number; peak: number }
const CLIP: Record<Reaction, Clip> = {
  tap: { eyes: "happy", mouth: "smile", ms: 460, pulses: 1, peak: 1.12 },
  giggle: { eyes: "happy", mouth: "grin", ms: 1400, pulses: 3, peak: 1.08 },
  dizzy: { eyes: "wide", mouth: "o", ms: 1600, pulses: 2, peak: 1.06 },
  nod: { mouth: "smile", ms: 900, pulses: 1, peak: 1.06 },
  glance: { mouth: "smile", ms: 900, pulses: 1, peak: 1.05 },
  cheer: { eyes: "happy", mouth: "grin", ms: 1200, pulses: 2, peak: 1.12 },
  bloom: { eyes: "happy", mouth: "grin", ms: 1200, pulses: 2, peak: 1.12 },
  sweep: { eyes: "happy", mouth: "grin", ms: 1200, pulses: 2, peak: 1.12 },
  wave: { eyes: "happy", mouth: "grin", ms: 1200, pulses: 2, peak: 1.08 },
  yawn: { eyes: "half", mouth: "yawn", ms: 1600, pulses: 1, peak: 1.04 },
  trick: { eyes: "happy", mouth: "grin", ms: 1800, pulses: 3, peak: 1.1 },
};
const BLINK_INTERVAL = 3 + Math.random() * 3;

export interface SvgRendererOptions {
  /** Draw the whole buddy, still, instead of the face. Used by the earned items page so every slot is visible. */
  body?: boolean;
}

/**
 * Face-only renderer. The host sits in Today's scroll content, so it moves with the page by itself. The only
 * things this class animates are the face's scale pulse, the ring's opacity and the expression swap itself.
 */
export class SvgRenderer implements BuddyRenderer {
  private buddy: RigBuddy = "cap";
  private theme: RigTheme = "light";
  private gaze = { x: 0, y: 0 };
  private sleep: SleepMode = "off";
  private settled = false;
  private reduced = false;
  private quiet = false;
  private paused = false;
  private pose: RigPose = "rest";
  private equipped: Partial<Record<CosmeticSlot, string>> = {};
  private stage = document.createElement("div");
  private ring = document.createElement("div");
  private animations = new Set<Animation>();
  private revision = 0;

  constructor(private host: HTMLElement, private options: SvgRendererOptions = {}) {
    this.stage.className = "mk-stage";
    this.stage.style.setProperty("--mk-blink-interval", `${BLINK_INTERVAL}s`);
    this.ring.className = "mk-face-ring";
    this.ring.setAttribute("aria-hidden", "true");
    host.append(this.ring, this.stage);
    this.restore();
  }

  private part(selector: string): SVGElement | null { return this.stage.querySelector(selector); }

  private animate(part: Element | null, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | undefined {
    if (!part?.animate || this.paused) return;
    const animation = part.animate(frames, options);
    this.animations.add(animation);
    void animation.finished.catch(() => undefined).then(() => this.animations.delete(animation));
    return animation;
  }

  private clear() {
    this.revision++;
    this.animations.forEach((a) => a.cancel());
    this.animations.clear();
    this.host.removeAttribute("data-ring");
  }

  private render(pose: RigPose, eyes?: RigEyes, mouth?: RigMouth): void {
    this.pose = pose;
    this.stage.dataset.pose = pose;
    this.stage.innerHTML = rigSvg({
      buddy: this.buddy, theme: this.theme, pose, eyes, mouth, css: true, props: !this.reduced, face: !this.options.body,
    });
    const svg = this.stage.querySelector("svg");
    svg?.setAttribute("aria-hidden", "true");
    svg?.setAttribute("focusable", "false");
    const body = this.part("#buddy");
    if (!body) return;
    const place = COSMETIC_PLACE[this.buddy];
    for (const slot of Object.keys(this.equipped) as CosmeticSlot[]) {
      const id = this.equipped[slot];
      // The face shows what sits on the face. Hats, scarves and props show on the earned items page.
      if (!id || (!this.options.body && slot !== "face")) continue;
      const p = place[slot];
      const g = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      g.setAttribute("x", String(p.x));
      g.setAttribute("y", String(p.y));
      g.setAttribute("width", String(40 * p.s));
      g.setAttribute("height", String(40 * p.s));
      g.setAttribute("viewBox", "0 0 40 40");
      g.setAttribute("overflow", "visible");
      g.setAttribute("data-slot", slot);
      g.innerHTML = accessoryMarkup(id as CosmeticId);
      body.appendChild(g);
    }
    const blinks = !this.quiet && !eyes && this.sleep === "off";
    this.stage.toggleAttribute("data-blink", blinks);
    this.applyLook();
  }

  /** The face at rest: open eyes and a smile, a content smile when settled, closed or half-closed eyes asleep. */
  private restore(): void {
    this.host.toggleAttribute("data-settled", this.settled && this.sleep === "off");
    if (this.sleep === "deep") this.render("sleep");
    else if (this.sleep === "drowse") this.render("rest", "half");
    else this.render(this.settled ? "settled" : "rest");
  }

  setBuddy(id: RigBuddy, theme: RigTheme): void {
    if (id === this.buddy && theme === this.theme) return;
    this.clear();
    this.buddy = id;
    this.theme = theme;
    this.restore();
  }

  look(x: number, y: number): void {
    this.gaze = { x, y };
    this.applyLook();
  }

  private applyLook(): void {
    const clamp = (n: number) => Math.max(-1, Math.min(1, n));
    const x = this.reduced ? 0 : clamp(this.gaze.x) * 1.2;
    const y = this.reduced ? 0 : clamp(this.gaze.y) * 1.1;
    this.stage.style.setProperty("--mk-look", `translate(${x}px, ${y}px)`);
  }

  setSettled(on: boolean): void {
    if (this.settled === on) return;
    this.settled = on;
    this.clear();
    this.restore();
  }

  setSleep(mode: SleepMode): void {
    if (this.sleep === mode) return;
    this.sleep = mode;
    this.clear();
    this.restore();
  }

  setQuiet(on: boolean): void {
    if (this.quiet === on) return;
    this.quiet = on;
    this.stage.toggleAttribute("data-quiet", on);
    this.clear();
    this.restore();
  }

  setPaused(on: boolean): void {
    if (this.paused === on) return;
    this.paused = on;
    this.stage.toggleAttribute("data-paused", on);
    if (on) {
      this.clear();
      this.restore();
    }
  }

  equip(slots: Partial<Record<CosmeticSlot, string>>): void {
    const changed = (Object.keys(slots) as CosmeticSlot[]).filter((key) => slots[key] !== this.equipped[key]);
    if (!changed.length && Object.keys(slots).length === Object.keys(this.equipped).length) return;
    this.equipped = { ...slots };
    this.clear();
    this.restore();
    // A short, gentle reveal for newly equipped accessories; while paused or quiet they simply appear.
    if (this.paused || this.quiet) return;
    for (const slot of changed) {
      this.animate(this.part(`[data-slot="${slot}"]`),
        this.reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ opacity: 0, transform: "scale(.95)" }, { opacity: 1, transform: "scale(1)" }],
        { duration: this.reduced ? 200 : 280, easing: "ease-out" });
    }
  }

  setReducedMotion(on: boolean): void {
    this.host.toggleAttribute("data-reduced", on);
    if (this.reduced === on) return;
    this.reduced = on;
    this.clear();
    this.restore();
  }

  /** A short scale pulse on the face. No translation, and it returns to exactly 1. */
  private pulses(count: number, peak: number, duration: number): Keyframe[] {
    const frames: Keyframe[] = [{ transform: "scale(1)", offset: 0, easing: "ease-out" }];
    for (let i = 0; i < count; i++) {
      frames.push({ transform: `scale(${peak})`, offset: (i + .38) / count, easing: spring(.30, .7, duration / count) });
      frames.push({ transform: "scale(1)", offset: i === count - 1 ? 1 : (i + 1) / count, easing: "ease-in-out" });
    }
    return frames;
  }

  async play(reaction: Reaction, options: ReactionOptions = {}): Promise<void> {
    if (this.quiet || this.paused) return;
    this.clear();
    const revision = this.revision;
    const clip = CLIP[reaction];
    const moment = options.moment;
    const full = moment === "full";
    const duration = full ? 3400 : moment ? 2400 : options.wake ? 1000 : options.stretch ? 1200 : clip.ms;
    const wait = async (animation: Animation | undefined) => {
      try { await animation?.finished; } catch { /* A newer expression took over. */ }
      return revision === this.revision;
    };

    this.render(this.sleep === "off" && this.settled && !clip.eyes ? "settled" : "rest",
      options.stretch ? "happy" : clip.eyes, options.stretch ? "smile" : clip.mouth);
    if (moment) {
      this.host.style.setProperty("--mk-ring", options.color ?? "var(--mk-vit)");
      this.host.setAttribute("data-ring", moment);
    }
    if (this.reduced) {
      // Static swap: the expression and, for a moment, a still ring. No scale, no travel.
      await wait(this.animate(this.stage, [], { duration: Math.min(duration, 1500) }));
    } else {
      const holds: Promise<boolean>[] = [];
      if (moment) {
        const ring = this.animate(this.ring, [
          { opacity: 0, transform: "scale(.9)" }, { opacity: .95, transform: "scale(1.1)", offset: .28 },
          { opacity: .8, transform: "scale(1)", offset: .6 }, { opacity: full ? .35 : 0, transform: "scale(1)" },
        ], { duration, easing: "ease-out", fill: "forwards" });
        holds.push(wait(ring));
      }
      const pulseMs = moment ? (full ? 2600 : 1800) : duration;
      const pulses = moment ? (full ? 3 : 2) : clip.pulses;
      holds.push(wait(this.animate(this.stage, this.pulses(pulses, moment ? (full ? 1.14 : 1.12) : clip.peak, pulseMs), { duration: pulseMs })));
      holds.push(wait(this.animate(this.stage, [], { duration })));
      await Promise.all(holds);
    }
    if (revision === this.revision) {
      this.host.removeAttribute("data-ring");
      this.restore();
    }
  }

  get currentPose(): RigPose { return this.pose; }

  destroy(): void {
    this.clear();
    this.stage.remove();
    this.ring.remove();
  }
}
