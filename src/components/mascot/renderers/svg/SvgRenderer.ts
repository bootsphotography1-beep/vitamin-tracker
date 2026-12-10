import type { BuddyRenderer, Locomotion, Reaction, ReactionOptions } from "../types";
import { spring } from "../../motionTiming";
import { rigSvg, type RigBuddy, type RigEyes, type RigMouth, type RigPose, type RigTheme } from "./rigSvg";
import { accessoryMarkup, COSMETIC_PLACE, type CosmeticId, type CosmeticSlot } from "./accessories";

const POSE: Record<Locomotion, RigPose> = {
  idle: "rest", walk: "walk-a", hop: "hop-up", sit: "sit", peek: "rest", held: "held", sleep: "sleep",
};
const REACTION: Record<Reaction, { ms: number; pose?: RigPose; eyes?: RigEyes; mouth?: RigMouth }> = {
  tap: { ms: 420, eyes: "happy" },
  giggle: { ms: 1600, eyes: "blink", mouth: "grin" },
  dizzy: { ms: 2000, eyes: "wide", mouth: "o" },
  nod: { ms: 900, mouth: "smile" },
  glance: { ms: 900, mouth: "smile" },
  cheer: { ms: 1200, pose: "cheer" },
  bloom: { ms: 1200, pose: "cheer" },
  sweep: { ms: 1200, pose: "cheer" },
  wave: { ms: 1400, pose: "wave" },
  yawn: { ms: 1600, eyes: "half", mouth: "yawn" },
  trick: { ms: 1800, pose: "hop-up" },
};
const TAP_SPRING = { cap: [.26, .50], sprig: [.34, .65], ringo: [.28, .70] } as const;
const BLINK_INTERVAL = 3 + Math.random() * 3;

export class SvgRenderer implements BuddyRenderer {
  private buddy: RigBuddy = "cap";
  private theme: RigTheme = "light";
  private pose: RigPose = "rest";
  private locomotion: Locomotion = "idle";
  private facing: -1 | 1 = 1;
  private gaze = { x: 0, y: 0 };
  private speed = 1;
  private deep = false;
  private settled = false;
  private reduced = false;
  private quiet = false;
  private paused = false;
  private equipped: Partial<Record<CosmeticSlot, string>> = {};
  private stage = document.createElement("div");
  private animations = new Set<Animation>();
  private revision = 0;

  constructor(private host: HTMLElement) {
    this.stage.className = "mk-stage";
    this.stage.style.setProperty("--mk-blink-interval", `${BLINK_INTERVAL}s`);
    host.appendChild(this.stage);
    this.restore();
  }

  private part(selector: string): SVGElement | null {
    return this.stage.querySelector(selector);
  }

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
  }

  private render(pose: RigPose, eyes?: RigEyes, mouth?: RigMouth, halo = false): void {
    this.pose = pose;
    this.stage.dataset.pose = pose;
    this.stage.innerHTML = rigSvg({
      buddy: this.buddy, theme: this.theme, pose, eyes, mouth, css: true, props: !this.reduced, halo,
    });
    const svg = this.stage.querySelector("svg");
    svg?.setAttribute("aria-hidden", "true");
    svg?.setAttribute("focusable", "false");
    const body = this.part("#buddy");
    if (!body) return;
    // Leave the pose's SVG transform intact. The outer group owns lean and
    // motion; the nested rig owns the drawing's original pose transform.
    const motion = document.createElementNS("http://www.w3.org/2000/svg", "g");
    motion.classList.add("mk-rig-motion");
    body.before(motion);
    motion.appendChild(body);

    const place = COSMETIC_PLACE[this.buddy];
    for (const slot of Object.keys(this.equipped) as CosmeticSlot[]) {
      const id = this.equipped[slot];
      if (!id) continue;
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

    this.stage.toggleAttribute("data-blink", !this.quiet && (!eyes || eyes === "open") && pose !== "sleep");
    this.applyLook();
  }

  private restore(): void {
    const locomotion = this.reduced && this.locomotion !== "sleep" ? "idle" : this.locomotion;
    this.stage.dataset.locomotion = locomotion;
    this.stage.style.setProperty("--mk-step-cycle", `${840 / this.speed}ms`);
    const resting = locomotion === "idle" || locomotion === "sit";
    const pose = locomotion === "sleep" && !this.deep ? "rest"
      : this.settled && locomotion === "idle" ? "settled" : POSE[locomotion];
    this.stage.toggleAttribute("data-breathe", resting || (locomotion === "sleep" && !this.deep));
    this.render(pose, locomotion === "sleep" && !this.deep ? "half" : undefined);
  }

  setBuddy(id: RigBuddy, theme: RigTheme): void {
    if (id === this.buddy && theme === this.theme) return;
    this.clear();
    this.buddy = id;
    this.theme = theme;
    this.restore();
  }

  setLocomotion(kind: Locomotion, speed = 1): void {
    this.clear();
    this.locomotion = kind;
    this.speed = speed;
    this.restore();
    if (kind === "held" && !this.reduced) {
      this.animate(this.part(".mk-rig-motion"), [{ transform: "scale(1)" }, { transform: "scale(1.08)" }],
        { duration: 180, easing: spring(.25, .75, 180), fill: "forwards" });
    }
  }

  setFacing(dir: -1 | 1): void {
    this.facing = dir;
    this.stage.style.setProperty("--mk-lean", `${dir * 6}deg`);
    this.applyLook();
  }

  look(x: number, y: number): void {
    this.gaze = { x, y };
    this.applyLook();
  }

  private applyLook(): void {
    const clamp = (n: number) => Math.max(-1, Math.min(1, n));
    const facing = this.locomotion === "walk" ? this.facing * .6 : 0;
    const x = this.reduced ? 0 : clamp(this.gaze.x + facing) * 1.2;
    const y = this.reduced ? 0 : clamp(this.gaze.y) * 1.1;
    this.stage.style.setProperty("--mk-look", `translate(${x}px, ${y}px)`);
  }

  setSettled(on: boolean): void {
    if (this.settled === on) return;
    this.settled = on;
    if (this.locomotion === "idle") {
      this.clear();
      this.restore();
    }
  }

  setSleep(deep: boolean): void {
    this.deep = deep;
    this.setLocomotion("sleep");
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
    for (const slot of changed) {
      this.animate(this.part(`[data-slot="${slot}"]`),
        this.reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: "scale(0)" }, { transform: "scale(1)" }],
        { duration: this.reduced ? 200 : 280, easing: spring(.30, .65, 280) });
    }
  }

  setReducedMotion(on: boolean): void {
    this.host.toggleAttribute("data-reduced", on);
    if (this.reduced === on) return;
    this.reduced = on;
    this.clear();
    this.restore();
  }

  land(): void {
    if (this.reduced || this.paused) return;
    this.clear();
    this.render("hop-land");
    const revision = this.revision;
    void this.animate(this.part(".mk-rig-motion"), [{ transform: "scale(1.1,.9)" }, { transform: "scale(1)" }],
      { duration: 120, easing: spring(.30, .62, 120) })?.finished.then(() => {
      if (this.revision === revision) this.restore();
    }).catch(() => undefined);
  }

  async play(reaction: Reaction, options: ReactionOptions = {}): Promise<void> {
    if (this.quiet || this.paused) return;
    this.clear();
    const revision = this.revision;
    const clip = options.stretch ? { ...REACTION[reaction], mouth: "smile" as const } : REACTION[reaction];
    const full = options.moment === "full";
    const duration = full ? 3400 : options.moment ? 2400 : options.wake ? 1000 : options.stretch ? 1200
      : reaction === "trick" && options.trick === "backflip" ? 2400 : clip.ms;
    const wait = async (animation: Animation | undefined) => {
      try { await animation?.finished; } catch { /* Interrupted by a new pose. */ }
      return revision === this.revision;
    };

    this.stage.removeAttribute("data-breathe");
    if (this.reduced) {
      // Pair the two drawings so the cross-fade never has a blank frame.
      const previous = this.stage.firstElementChild;
      this.render(clip.pose ?? (reaction === "tap" ? "cheer" : "rest"), clip.eyes, clip.mouth);
      if (previous && typeof this.stage.animate === "function") {
        previous.classList.add("mk-old-pose");
        this.stage.appendChild(previous);
        void this.animate(previous, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 })?.finished
          .catch(() => undefined).then(() => previous.remove());
      }
      const active = this.stage.firstElementChild;
      await wait(this.animate(active, [
        { opacity: 0 }, { opacity: 1, offset: 200 / duration },
        { opacity: 1, offset: 1 - 200 / duration }, { opacity: 0 },
      ], { duration }));
    } else if (options.moment) {
      const anticipation = full ? 400 : 300;
      this.render("rest", "open", "smile");
      if (!await wait(this.animate(this.part(".mk-rig-motion"), [
        { transform: "scale(1)" }, { transform: "scale(1.04,.92)" },
      ], { duration: anticipation, fill: "forwards", easing: "ease-in" }))) return;
      this.render("cheer", undefined, undefined, full);
      this.part("#halo")?.setAttribute("opacity", "0");
      const rise = full ? 600 : 500;
      if (!await wait(this.animate(this.part(".mk-rig-motion"), [
        { transform: "scale(1.04,.92)" }, { transform: "scale(.98,1.04)" }, { transform: "scale(1)" },
      ], { duration: rise, easing: "ease-out" }))) return;
      const signature = full ? 1600 : 1000;
      this.signature(signature, options.color, full);
      if (!await wait(this.animate(this.part("#eyes"), [{ opacity: 1 }, { opacity: 1 }], { duration: signature }))) return;
      this.render(full ? "settled" : "rest");
      await wait(this.animate(this.part(".mk-rig-motion"), [
        { transform: "scale(1.02,.98)" }, { transform: "scale(1)" },
      ], { duration: duration - anticipation - rise - signature, easing: "ease-out" }));
    } else {
      this.render(clip.pose ?? this.pose, clip.eyes, clip.mouth);
      const frames = this.reactionFrames(reaction, options);
      if (reaction === "wave") {
        this.animate(this.part("#arm-r"), [
          { transform: "rotate(0)" }, { transform: "rotate(-18deg)" }, { transform: "rotate(0)" },
        ], { duration: duration / 2, iterations: 2, easing: "ease-in-out" });
      }
      if (reaction === "cheer" || reaction === "bloom" || reaction === "sweep") this.signature(duration);
      await wait(this.animate(this.part(".mk-rig-motion"), frames, { duration }));
    }
    if (revision === this.revision) this.restore();
  }

  private reactionFrames(reaction: Reaction, options: ReactionOptions): Keyframe[] {
    const clean = { transform: "none" };
    switch (reaction) {
      case "tap":
        return [clean, { transform: "scale(1.1,.88)", offset: .19, easing: spring(TAP_SPRING[this.buddy][0], TAP_SPRING[this.buddy][1], 340) },
          { transform: "scale(.98,1.04)", offset: .55 }, clean];
      case "giggle":
        return [clean, ...[-5, 5, -4, 4, -3, 3].map((angle) => ({ transform: `rotate(${angle}deg)` })), clean];
      case "dizzy":
        return [clean, ...[-12, 10, -8, 6, -4, 2].map((angle) => ({ transform: `rotate(${angle}deg)` })), clean];
      case "nod":
      case "glance":
        return [clean, { transform: "scale(1.025,.93)", offset: .36, easing: spring(.30, .7, 580) }, clean];
      case "yawn":
        return [clean, { transform: "scale(.96,1.04) rotate(-4deg)" }, clean];
      case "trick":
        if (options.trick === "backflip") return [{ transform: "rotate(0deg)" }, { transform: "rotate(-360deg)" }];
        if (options.trick === "juggle") {
          this.juggle();
          return [clean, { transform: "rotate(-8deg)" }, { transform: "rotate(8deg)" }, clean];
        }
        return [{ transform: "rotateY(0deg)" }, { transform: "rotateY(360deg)" }];
      default:
        return [clean, { transform: "scale(1.025,.96)" }, clean];
    }
  }

  private juggle(): void {
    const rig = this.part("#buddy");
    if (!rig) return;
    const colors = ["var(--mk-vit)", "var(--mk-min)", "var(--mk-ele)"];
    for (let i = 0; i < colors.length; i++) {
      const ball = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      ball.setAttribute("cx", "54");
      ball.setAttribute("cy", "48");
      ball.setAttribute("r", "3");
      ball.setAttribute("fill", colors[i]);
      rig.appendChild(ball);
      const dir = i === 1 ? -1 : 1;
      this.animate(ball, [
        { opacity: 0, transform: `translate(${-dir * 25}px, 0)` },
        { opacity: 1, transform: `translate(${-dir * 15}px, -22px)`, offset: .25 },
        { opacity: 1, transform: "translate(0, -34px)" },
        { opacity: 1, transform: `translate(${dir * 15}px, -22px)`, offset: .75 },
        { opacity: 0, transform: `translate(${dir * 25}px, 0)` },
      ], { duration: 920, delay: i * 275, fill: "both" });
    }
  }

  private signature(duration: number, color?: string, full = false): void {
    const props = this.part("#props");
    props?.querySelectorAll("path").forEach((star, i) => {
      if (color && !full) star.setAttribute("fill", color);
      this.animate(star, [
        { opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "scale(1.12)", offset: .35 },
        { opacity: 0, transform: "scale(.8)" },
      ], { duration: duration - i * 65, delay: i * 65, fill: "both", easing: "ease-out" });
    });

    if (this.buddy === "cap") {
      const shine = document.createElementNS("http://www.w3.org/2000/svg", "path");
      shine.setAttribute("d", "M35 42 Q38 31 47 28 L69 67 Q69 73 65 77 Z");
      shine.setAttribute("fill", "white");
      this.part("#body")?.appendChild(shine);
      this.animate(shine, [
        { opacity: 0, transform: "translate(-5px, -4px)" },
        { opacity: .4, transform: "translate(1px, 1px)" },
        { opacity: 0, transform: "translate(6px, 4px)" },
      ], { duration, fill: "both" });
    } else if (this.buddy === "sprig") {
      for (const [suffix, angle] of [["l", -32], ["r", 32]] as const) {
        this.animate(this.part(`#sprout-${suffix}`), [
          { transform: "rotate(0) scale(.88)" }, { transform: `rotate(${angle}deg) scale(1.23)` },
          { transform: "rotate(0) scale(1)" },
        ], { duration });
      }
      const blossom = document.createElementNS("http://www.w3.org/2000/svg", "path");
      blossom.setAttribute("d", "M53.55 27C43 23 47 15 51 19C48 11 59 11 56 19C62 15 65 23 53.55 27Z");
      blossom.setAttribute("fill", color ?? "var(--mk-vit)");
      this.part("#body")?.appendChild(blossom);
      this.animate(blossom, [{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 1, offset: .75 }, { opacity: 0 }],
        { duration, fill: "both" });
    } else {
      this.stage.querySelectorAll('[id^="arc-"]').forEach((arc, i) => {
        this.animate(arc, [
          { opacity: .5, transform: "rotate(0deg)" },
          { opacity: 1, transform: `rotate(${full ? 360 : 28}deg)`, offset: .75 },
          { opacity: 1, transform: `rotate(${full ? 360 : 0}deg)` },
        ], { duration: duration - i * 65, delay: i * 65, easing: "ease-in-out" });
      });
    }

    if (full) {
      const halo = this.part("#halo");
      halo?.removeAttribute("opacity");
      halo?.setAttribute("stroke", "var(--mk-vit)");
      this.animate(halo, [
        { opacity: 0, transform: "scale(.75)" }, { opacity: .85, transform: "scale(1.05)" },
        { opacity: .32, transform: "scale(1)" },
      ], { duration, fill: "both" });
    }
  }

  get isReducedMotion(): boolean { return this.reduced; }
  get currentPose(): RigPose { return this.pose; }

  destroy(): void {
    this.clear();
    this.stage.remove();
  }
}
