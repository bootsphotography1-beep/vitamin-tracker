import type { BuddyRenderer, Locomotion, Reaction } from "../types";
import { rigSvg, type RigBuddy, type RigEyes, type RigMouth, type RigPose, type RigTheme } from "./rigSvg";
import { accessoryMarkup, COSMETIC_PLACE, type CosmeticId, type CosmeticSlot } from "./accessories";

/**
 * Layered SVG buddy: the STATIC renderer. It draws any pose, face and equipped items from the rig and does nothing else.
 *
 * No animation lives here yet. Walk, hop, peek, tap, celebration, blink and breathe are implemented from
 * qa/mascot-v1/motion-handoff.md (Web Animations API on the named groups this file leaves in the DOM:
 * #buddy, #eyes, #mouth, #arm-l, #arm-r, #foot-l, #foot-r, #body, #sprout-l, #sprout-r, #arc-*, #props, #halo).
 * Every method below that is empty on purpose is a seam for that work; the signatures are the contract.
 */
const LOCO_POSE: Record<Locomotion, RigPose> = { idle: "rest", walk: "walk-a", hop: "hop-up", sit: "sit", peek: "rest", held: "held", sleep: "sleep" };

export class SvgRenderer implements BuddyRenderer {
  private buddy: RigBuddy = "cap";
  private theme: RigTheme = "light";
  private pose: RigPose = "rest";
  private eyes: RigEyes | undefined;
  private mouth: RigMouth | undefined;
  private settled = false;
  private reduced = false;
  private equipped: Partial<Record<CosmeticSlot, string>> = {};
  private stage: HTMLElement;

  constructor(private host: HTMLElement) {
    this.stage = document.createElement("div");
    this.stage.className = "mk-stage";
    host.appendChild(this.stage);
    this.render();
  }

  private render(): void {
    this.stage.innerHTML = rigSvg({ buddy: this.buddy, theme: this.theme, pose: this.pose, eyes: this.eyes, mouth: this.mouth, css: true });
    const root = this.stage.querySelector("svg");
    if (!root) return;
    root.setAttribute("aria-hidden", "true");
    root.setAttribute("focusable", "false");
    const place = COSMETIC_PLACE[this.buddy];
    (Object.keys(this.equipped) as CosmeticSlot[]).forEach((slot) => {
      const id = this.equipped[slot];
      if (!id) return;
      const p = place[slot];
      const g = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      g.setAttribute("x", String(p.x)); g.setAttribute("y", String(p.y));
      g.setAttribute("width", String(40 * p.s)); g.setAttribute("height", String(40 * p.s));
      g.setAttribute("viewBox", "0 0 40 40"); g.setAttribute("overflow", "visible");
      g.setAttribute("data-slot", slot);
      g.innerHTML = accessoryMarkup(id as CosmeticId);
      root.querySelector("#buddy")?.appendChild(g);
    });
  }

  setBuddy(id: RigBuddy, theme: RigTheme): void {
    if (id === this.buddy && theme === this.theme) return;
    this.buddy = id; this.theme = theme; this.render();
  }

  /** Static: shows the pose for the locomotion kind. The walk cycle, bob and roll are not implemented yet. */
  setLocomotion(kind: Locomotion): void {
    this.pose = this.settled && kind === "idle" ? "settled" : LOCO_POSE[kind];
    this.eyes = undefined; this.mouth = undefined;
    this.render();
  }

  /** Not implemented yet (lean of 6 degrees toward the direction of travel). */
  setFacing(_dir: -1 | 1): void { /* motion handoff */ }

  /** Static: picks the nearest of look-l, open, look-r. Smooth pupil drift is not implemented yet. */
  look(x: number): void {
    const eyes: RigEyes = x < -0.3 ? "look-l" : x > 0.3 ? "look-r" : "open";
    if (this.pose === "rest" || this.pose === "sit") { this.eyes = eyes; this.render(); }
  }

  setSettled(on: boolean): void {
    this.settled = on;
    this.pose = on ? "settled" : "rest";
    this.render();
  }

  equip(slots: Partial<Record<CosmeticSlot, string>>): void {
    this.equipped = { ...slots };
    this.render();
  }

  /** Records the flag. Reduced motion has nothing to switch off yet, because nothing moves. */
  setReducedMotion(on: boolean): void {
    this.reduced = on;
    this.host.toggleAttribute("data-reduced", on);
  }

  /** Not implemented yet: every reaction resolves immediately. The beats and timings are in the motion handoff. */
  async play(_reaction: Reaction): Promise<void> { /* motion handoff */ }

  /** Whether Reduce Motion is on (the motion work reads this to pick its pose-change fallback). */
  get isReducedMotion(): boolean { return this.reduced; }

  /** Test and QA hook: the pose currently drawn. */
  get currentPose(): RigPose { return this.pose; }

  destroy(): void { this.stage.remove(); }
}
