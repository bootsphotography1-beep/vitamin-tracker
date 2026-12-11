import { useLayoutEffect, useRef, useState } from "react";
import type { NutrientId } from "../../data/nutrients";
import type { BuddyId } from "../../state/buddyStore";
import { addDays } from "../../lib/dates";
import { haptic, type HapticKind } from "../../lib/haptics";
import { collectionLine, foodSaved, fullLine, greeting, groupLine, hiddenLine, itemLine, nodLine, welcomeBack } from "./copy";
import { cosmeticName, TRICK_LADDER } from "./catalog";
import { emptyDayRecord, evaluateDay, MOMENT_GAP_MS, newlyCovered, type DayInputs, type MomentPlan } from "./evaluateCompletion";
import { getMascotDay, useMascotDay } from "./mascotDay";
import { trackMascot } from "./mascotAnalytics";
import { commitLoggingItems, commitMoment, useMascotPlan } from "./mascotRewards";
import { getWorld, refreshWorld } from "./mascotWorld";
import { ART_BOX, at, clearAt, clearPath, distance, edge, FEET_IN_BOX, homePerch, hopPath, lerp, nearest, peekPoint, perches, routeAcrossPerches, visibleEdgePoint, type Perch, type Point } from "./mascotPaths";
import { EDGE_EASE, spring } from "./motionTiming";
import { applyMoment, getLedger, updateLedger, updateSettings } from "./rewardLedger";
import type { BuddyRenderer, Reaction } from "./renderers/types";

type Phase = "away" | "home" | "idle" | "look" | "sit" | "walk" | "hop" | "dodge" | "peek" | "held" | "drop"
  | "tap" | "giggle" | "dizzy" | "micro" | "food" | "group" | "full" | "nod" | "headsup"
  | "settled" | "drowse" | "sleep" | "reduced" | "edge";

export interface BubbleData { text?: string; nutrient?: NutrientId; point: Point }
export interface ToastData { text: string; item?: string; sticker?: string; point: Point }
interface Presentation {
  phase: Phase;
  hit: boolean;
  bubble?: BubbleData;
  toast?: ToastData;
  scrim: boolean;
}
const INITIAL: Presentation = { phase: "away", hit: false, scrim: false };
const COLOR = { vitamins: "var(--mk-vit)", minerals: "var(--mk-min)", electrolytes: "var(--mk-ele)" };
const RING = '[data-testid="score-stage"]';
const random = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pressPoint = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
const transform = (p: Point) => `translate3d(${p.x - ART_BOX / 2}px, ${p.y - FEET_IN_BOX}px, 0)`;
const priority: Partial<Record<Phase, number>> = {
  full: 10, group: 9, headsup: 8, held: 7, drop: 7, dodge: 6, food: 5, micro: 4, nod: 4,
  tap: 3, giggle: 3, dizzy: 3, edge: 11,
};

interface Inputs {
  buddy: BuddyId;
  name: string;
  dayKey: string;
  selectedDay: string;
  latestLoggingDay?: string;
  logging: number;
  save?: { at: number; meal?: string };
  blocked: boolean;
  active: boolean;
  reduced: boolean;
  lowPower: boolean;
  reactions: boolean;
  worldStamp: number;
}
interface Press {
  id: number;
  origin: Point;
  last: Point;
  at: number;
  velocity: number;
  top: number;
  moved: boolean;
  hit: HTMLButtonElement;
}
interface Moment {
  plan: MomentPlan;
  day: DayInputs;
  startedAt: number;
  shown: boolean;
}

interface PerchHandoff { skipGreeting?: boolean }
let pendingHandoff: PerchHandoff | undefined;
let mountedController: MascotController | undefined;

/** Hand ownership to Today in the same frame as a splash's resting pose.
 * A call before the perch mounts is consumed on the first measured layout. */
export function startFromPerch(options: PerchHandoff = {}): void {
  pendingHandoff = options;
  mountedController?.takePerchHandoff();
}

let greeted = false;
let lastHaptic = -Infinity;
export function buddyHaptic(kind: HapticKind): void {
  const now = Date.now();
  if (!getLedger().settings.haptics || document.hidden || now - lastHaptic < 250) return;
  lastHaptic = now;
  haptic(kind, { allowWithReducedMotion: true });
}

class MascotController {
  private ui = INITIAL;
  private point: Point = { x: -ART_BOX, y: 0 };
  private opacity = 0;
  private movement?: { animation: Animation; frames: { point: Point; opacity: number }[] };
  private revision = 0;
  private director?: number;
  private resume?: number;
  private scrollEnd?: number;
  private pressHold?: number;
  private pendingSkip?: number;
  private bubbleClock?: Animation;
  private toastClock?: Animation;
  private beats = new Set<Animation>();
  private press?: Press;
  private moment?: Moment;
  private covered = new Set<NutrientId>();
  private coveredDay?: string;
  private microAt = -Infinity;
  private microPending = false;
  private lastSave?: number;
  private pendingSave?: Inputs["save"];
  private loggingPending = true;
  private nodDay?: string;
  private taps: number[] = [];
  private quietUntil = 0;
  private awakeUntil = 0;
  private lastTouch = performance.now();
  private screenAt = performance.now();
  private lastWalk = -Infinity;
  private lastTrick = -Infinity;
  private lastMeal?: Point;
  private scrollY = 0;
  private scrolling = false;
  private scrollAt = 0;
  private resumeAt = 0;
  private sheetAt = -Infinity;
  private lastDay?: DayInputs | null;
  private inputs?: Inputs;

  constructor(
    private host: HTMLElement,
    private renderer: BuddyRenderer,
    private scroller: HTMLElement,
    private publish: (value: Presentation) => void,
    private onHide: (side: -1 | 1, goodbye?: string) => void,
  ) {
    this.scrollY = scroller.scrollTop;
    document.addEventListener("pointerdown", this.pointerDown, { capture: true, passive: true });
    window.addEventListener("pointermove", this.pointerMove, { passive: false });
    window.addEventListener("pointerup", this.pointerUp, { passive: true });
    window.addEventListener("pointercancel", this.pointerCancel, { passive: true });
    scroller.addEventListener("scroll", this.scroll, { passive: true });
  }

  private updateUI(patch: Partial<Presentation>) {
    this.ui = { ...this.ui, ...patch };
    this.host.dataset.motion = this.ui.phase;
    this.publish(this.ui);
  }

  private state(phase: Phase, tappable = false) {
    const hitbox = { x: this.point.x - 22, y: this.point.y - 42, w: 44, h: 44 };
    this.updateUI({ phase, hit: tappable && clearAt(this.point, getWorld(), hitbox) });
  }

  private get frozen(): boolean {
    return !this.inputs?.active || this.inputs.blocked || Date.now() < this.resumeAt || this.scrolling;
  }

  private get stationary(): boolean {
    return !!(this.inputs?.reduced || this.inputs?.lowPower || !this.inputs?.reactions);
  }

  update(next: Inputs, day: DayInputs | null, plan: MomentPlan | null): void {
    const previous = this.inputs;
    this.inputs = next;
    if (day && day !== this.lastDay) {
      const sameDay = this.coveredDay === day.dayKey;
      if (sameDay && !day.isSample && day.dayKey === next.dayKey && newlyCovered(this.covered, day.score).length) this.microPending = true;
      this.covered = new Set(day.score.segments.filter((s) => s.state === "covered").map((s) => s.id));
      this.coveredDay = day.dayKey;
    }
    this.lastDay = day;
    if (next.save && next.save.at !== this.lastSave && Date.now() - next.save.at < 5000) {
      this.lastSave = next.save.at;
      this.pendingSave = next.save;
      this.loggingPending = true;
    }

    const routeChanged = previous && previous.selectedDay !== next.selectedDay;
    if (!previous || routeChanged || previous.active !== next.active) this.screenAt = performance.now();
    if (routeChanged) {
      this.interrupt(true);
      this.microPending = false;
      this.pendingSave = undefined;
      this.resumeAt = 0;
    }
    if (previous?.reduced !== next.reduced || previous?.lowPower !== next.lowPower || previous?.reactions !== next.reactions) {
      this.interrupt(true);
      this.renderer.setReducedMotion(next.reduced || next.lowPower);
      this.renderer.setQuiet(!next.reactions);
    }
    if (!next.active || next.blocked) {
      if (!previous || previous.active !== next.active || previous.blocked !== next.blocked) this.goAway(next.active);
      return;
    }
    if (previous?.blocked || (previous && !previous.active)) {
      this.resumeAt = Date.now() + (previous.blocked ? 400 : 0);
      this.resumeAfter(this.resumeAt - Date.now(), () => {
        this.resumeAt = 0;
        this.sheetAt = Date.now();
        refreshWorld();
        this.returnToPerch();
      });
      return;
    }
    if (this.frozen || this.takePerchHandoff()) return;

    if ((previous && previous.worldStamp !== next.worldStamp) || routeChanged) {
      const world = getWorld();
      const current = this.currentPoint();
      const standing = this.ui.phase !== "held" && this.ui.phase !== "away" && this.ui.phase !== "peek";
      if (standing && (!clearAt(current, world) || current.y < world.insets.top + 40)) {
        this.interrupt(true);
        this.position(current, 0);
        this.state("away");
      }
    }
    if (this.ui.phase === "away" || routeChanged || previous?.reduced !== next.reduced ||
      previous?.lowPower !== next.lowPower || previous?.reactions !== next.reactions ||
      (this.stationary && previous?.worldStamp !== next.worldStamp && !this.moment) || (this.ui.phase === "peek" && previous?.worldStamp !== next.worldStamp)) {
      this.returnToPerch();
      return;
    }
    this.react(plan);
  }

  takePerchHandoff(): boolean {
    if (!pendingHandoff || this.frozen) return false;
    const home = homePerch(getWorld());
    if (!home) return false;
    const { skipGreeting } = pendingHandoff;
    pendingHandoff = undefined;
    if (skipGreeting) greeted = true;
    this.interrupt(true);
    this.renderer.setPaused(false);
    this.renderer.setSettled(false);
    this.renderer.look(0, 0);
    this.renderer.setLocomotion("idle");
    this.position(home);
    this.state("home", this.inputs?.reactions);
    const revision = this.revision;
    requestAnimationFrame(() => {
      if (revision === this.revision && !this.frozen) this.rest(true);
    });
    return true;
  }

  private nowAt(frames: { point: Point; opacity: number }[]) {
    const progress = this.movement?.animation.effect?.getComputedTiming().progress ?? 0;
    const index = Math.min(frames.length - 2, Math.floor(progress * (frames.length - 1)));
    const t = progress * (frames.length - 1) - index;
    const a = frames[index];
    const b = frames[index + 1];
    return { point: lerp(a.point, b.point, t), opacity: a.opacity + (b.opacity - a.opacity) * t };
  }

  private currentPoint(): Point {
    return this.movement ? this.nowAt(this.movement.frames).point : this.point;
  }

  private position(point: Point, opacity = 1) {
    this.point = point;
    this.opacity = opacity;
    this.host.style.transform = transform(point);
    this.host.style.opacity = String(opacity);
  }

  private cancelMove() {
    if (!this.movement) return;
    const { point, opacity } = this.nowAt(this.movement.frames);
    this.movement.animation.cancel();
    this.movement = undefined;
    this.host.style.willChange = "";
    this.position(point, opacity);
  }

  private async move(points: Point[], duration: number, easing = "linear", alphas?: number[]): Promise<boolean> {
    this.cancelMove();
    const to = points[points.length - 1];
    const opacity = alphas?.[alphas.length - 1] ?? 1;
    if (!this.host.animate || !duration) {
      this.position(to, opacity);
      return true;
    }
    const frames = points.map((point, i) => ({ point, opacity: alphas?.[i] ?? 1 }));
    const travels = points.some((p) => distance(p, points[0]) > 0);
    if (travels) this.host.style.willChange = "transform";
    const animation = this.host.animate(frames.map((f) => ({ transform: transform(f.point), opacity: f.opacity })),
      { duration, easing, fill: "both" });
    this.movement = { animation, frames };
    try { await animation.finished; } catch { return false; }
    if (this.movement?.animation !== animation) return false;
    this.position(to, opacity);
    this.cancelMove();
    return true;
  }

  private async slide(to: Point, entering: boolean, duration = entering ? 260 : 220): Promise<boolean> {
    const from = this.currentPoint();
    if (this.stationary) {
      if (entering) this.position(to, 0);
      return this.move([this.point, this.point], 200, "ease-out", entering ? [0, 1] : [this.opacity, 0]);
    }
    const world = getWorld();
    const safe = visibleEdgePoint(entering ? to : from, entering ? from : to, world);
    if (distance(safe, entering ? from : to) < 1) {
      return this.move([from, to], duration, EDGE_EASE, entering ? [this.opacity, 1] : [this.opacity, 0]);
    }
    const before = lerp(safe, entering ? to : from, .38);
    return entering
      ? this.move([from, safe, before, to], duration, EDGE_EASE, [0, 0, 1, 1])
      : this.move([from, before, safe, to], duration, EDGE_EASE, [this.opacity, this.opacity, 0, 0]);
  }

  private interrupt(clearMessages = false) {
    this.revision++;
    this.cancelMove();
    clearTimeout(this.director);
    clearTimeout(this.pressHold);
    clearTimeout(this.pendingSkip);
    this.director = this.pressHold = this.pendingSkip = undefined;
    this.press = undefined;
    this.beats.forEach((a) => a.cancel());
    this.beats.clear();
    this.renderer.setLocomotion("idle");
    if (this.moment?.shown) this.commit(this.moment);
    this.moment = undefined;
    if (clearMessages) {
      this.toastClock?.cancel();
      this.bubbleClock?.cancel();
      this.updateUI({ bubble: undefined, toast: undefined, scrim: false });
    }
  }

  private arm(delay: number, run: () => void) {
    clearTimeout(this.director);
    this.director = window.setTimeout(() => {
      this.director = undefined;
      if (!this.frozen) run();
    }, Math.max(0, delay));
  }

  /** A WAAPI clock for the short beats inside an explicitly requested reaction.
   * Reduced Motion has no director, interval, or timeout running in idle. */
  private beat(delay: number, run: () => void) {
    const revision = this.revision;
    if (!this.host.animate) return;
    const animation = this.host.animate([], { duration: delay });
    this.beats.add(animation);
    void animation.finished.then(() => {
      if (revision === this.revision && !this.frozen) run();
    }).catch(() => undefined).finally(() => this.beats.delete(animation));
  }

  private resumeAfter(delay: number, run: () => void) {
    clearTimeout(this.resume);
    this.resume = window.setTimeout(() => {
      this.resume = undefined;
      if (this.inputs?.active && !this.inputs.blocked) run();
    }, delay);
  }

  private goAway(animate: boolean) {
    this.interrupt(true);
    clearTimeout(this.resume);
    clearTimeout(this.scrollEnd);
    this.scrolling = false;
    this.scrollY = this.scroller.scrollTop;
    this.state("away");
    if (this.inputs?.blocked) this.sheetAt = Date.now();
    this.renderer.setPaused(true);
    if (animate && this.opacity) void this.slide(edge(this.point, getWorld()), false);
    else this.position(this.point, 0);
  }

  private returnToPerch() {
    if (this.frozen) return;
    const world = getWorld();
    if (!world.stamp) return;
    const oldPhase = this.ui.phase;
    const home = homePerch(world);
    const target = this.stationary || this.night() ? home
      : oldPhase === "peek" ? nearest(perches(world, this.point), this.point)
        : home ?? nearest(perches(world, this.point), this.point);
    this.renderer.setPaused(false);
    if (!target) {
      this.interrupt();
      this.state("peek");
      if (this.stationary) this.position(this.point, 0);
      else {
        this.position(peekPoint(world), 1);
        this.renderer.setLocomotion("peek");
      }
      return;
    }
    this.interrupt();
    if (oldPhase === "peek" && this.opacity && !this.stationary) {
      void this.travel(target, "hop").then((arrived) => { if (arrived) this.rest(); });
      return;
    }
    if (this.stationary) {
      const visible = this.point.x >= 0 && this.opacity > 0;
      if (visible && distance(this.point, target) > 2) {
        const revision = this.revision;
        this.state("edge");
        void this.slide(this.point, false).then(async (done) => {
          if (!done || revision !== this.revision) return;
          if (await this.slide(target, true) && revision === this.revision) this.rest(true);
        });
        return;
      }
      this.position(target, 1);
    } else if (oldPhase === "away" && this.point.x >= 0 && distance(this.point, target) > 2) {
      const revision = this.revision;
      this.state("edge");
      this.position(edge(target, world), 0);
      void this.slide(target, true).then((done) => { if (done && revision === this.revision) this.rest(true); });
      return;
    } else if (this.opacity === 0) this.position(target, 1);
    else if (distance(this.point, target) > 2) {
      void this.travel(target, "hop").then((arrived) => { if (arrived) this.rest(); });
      return;
    }
    this.rest(true);
  }

  private night(now = new Date()): "drowse" | "sleep" | null {
    const minutes = now.getHours() * 60 + now.getMinutes();
    if (Date.now() < this.awakeUntil) return null;
    if (minutes >= 22 * 60 + 30 || minutes < 5 * 60 + 30) return "sleep";
    return minutes >= 21 * 60 + 30 ? "drowse" : null;
  }

  private rest(first = false) {
    if (this.frozen || !this.inputs) return;
    const home = homePerch(getWorld());
    const night = this.night();
    if (night && this.inputs.reactions && home) {
      if (distance(home, this.point) > 2) {
        if (this.stationary) this.position(home);
        else {
          void this.travel(home, "hop").then((arrived) => { if (arrived) this.rest(first); });
          return;
        }
      }
      this.state(night, true);
      this.renderer.setSleep(night === "sleep");
    } else {
      const settled = !!getLedger().celebrated[this.inputs.dayKey]?.full && this.inputs.selectedDay === this.inputs.dayKey;
      this.renderer.setSettled(settled);
      this.renderer.look(0, 0);
      this.renderer.setLocomotion("idle");
      this.state(this.stationary ? "reduced" : settled ? "settled" : !home || distance(this.point, home) > 2 ? "idle" : "home",
        this.inputs.reactions);
    }
    if (this.react()) return;
    if (!greeted && !night && this.inputs.reactions) {
      greeted = true;
      const last = this.inputs.latestLoggingDay;
      const back = last && last <= addDays(this.inputs.dayKey, -3);
      if (!this.stationary) {
        this.say(back ? welcomeBack[this.inputs.buddy] : greeting[this.inputs.buddy]);
        this.play("tap", "wave");
        return;
      }
    }
    if (!this.stationary) this.schedule(first ? random(3000, 12000) : random(6000, 14000), () => this.direct(first));
  }

  private schedule(delay: number, run: () => void) {
    const ledger = getLedger();
    const record = ledger.celebrated[this.inputs!.dayKey];
    const plan = this.plan();
    const groupWait = plan?.reason === "cooldown" && record ? record.lastMomentAt + MOMENT_GAP_MS - Date.now() : Infinity;
    const headsUpWait = plan?.headsUp.length ? this.bubbleWait() : Infinity;
    const clock = new Date();
    const sleepChanges = [330, 1290, 1350, 1440];
    const minute = clock.getHours() * 60 + clock.getMinutes();
    const boundary = (sleepChanges.find((n) => n > minute) ?? 1440) - minute;
    const sleepWait = boundary * 60_000 - clock.getSeconds() * 1000 - clock.getMilliseconds();
    const next = Math.min(delay, groupWait, headsUpWait > 0 ? headsUpWait : Infinity, sleepWait);
    if (Number.isFinite(next)) this.arm(next, next === delay ? run : () => this.rest());
  }

  private direct(first: boolean) {
    if (this.stationary || this.frozen || !this.inputs) return;
    if (this.night()) { this.rest(); return; }
    if (this.react()) return;
    const roll = Math.random() * 100;
    const now = performance.now();
    if ((first || (roll >= 72 && roll < 90)) && now - this.screenAt >= 3000 &&
        now - this.lastTouch >= 2000 && now - this.lastWalk >= 4000) {
      const target = this.waypoint();
      if (target) {
        this.lastWalk = now;
        void this.roam(target).then((arrived) => {
          if (arrived) { this.lastWalk = performance.now(); this.rest(); }
        });
        return;
      }
    }
    if (roll >= 40 && roll < 60) {
      this.state("look", true);
      this.lookToward(getWorld().ring ?? { x: this.point.x + 80, y: this.point.y });
      this.schedule(random(1800, 2600), () => this.rest());
    } else if (roll >= 60 && roll < 72) {
      this.state("sit", true);
      this.renderer.setLocomotion("sit");
      this.schedule(random(6000, 14000), () => this.rest());
    } else if (roll >= 90 && roll < 95) {
      this.play("tap", "yawn", now - this.lastTouch < 90_000 ? { stretch: true } : {});
    } else if (roll >= 95 && now - this.lastTrick >= 180_000) {
      const tricks = TRICK_LADDER.filter((t) => getLedger().tricks.includes(t.id));
      const trick = tricks[Math.floor(Math.random() * tricks.length)];
      if (trick) {
        this.lastTrick = now;
        this.play("tap", "trick", { trick: trick.id });
        return;
      }
      this.schedule(random(4000, 9000), () => this.direct(false));
    } else {
      this.state("idle", true);
      this.schedule(random(4000, 9000), () => this.direct(false));
    }
  }

  private waypoint(): Perch | undefined {
    const world = getWorld();
    const options = perches(world);
    const here = this.currentPoint();
    if (!Number.isFinite(this.lastWalk)) {
      const broadest = options.reduce<Perch | undefined>((best, p) => !best ||
        p.platform.x2 - p.platform.x1 > best.platform.x2 - best.platform.x1 ? p : best, undefined);
      if (broadest && broadest.platform.x2 - broadest.platform.x1 >= 24) return broadest;
    }
    const local = options.filter(({ platform: p }) => Math.abs(p.y - here.y) < 2 && p.x1 <= here.x && p.x2 >= here.x);
    const roll = Math.random();
    const aim = roll < .3 ? this.lastMeal : roll < .5 ? world.ring : roll < .7 ? homePerch(world) : undefined;
    const candidates = options.filter((p) => distance(p, here) >= 8);
    const preferred = aim ? nearest(candidates, aim) : candidates[Math.floor(Math.random() * candidates.length)];
    if (local.length && Math.random() < .55) {
      const p = local[0].platform;
      const x = here.x - p.x1 > p.x2 - here.x ? p.x1 : p.x2;
      if (Math.abs(x - here.x) >= 8) return at(p, x);
    }
    return preferred;
  }

  private async roam(to: Point): Promise<boolean> {
    const route = routeAcrossPerches(this.currentPoint(), to, getWorld());
    if (!route) return this.travel(to, "walk");
    for (const leg of route) {
      if (this.frozen || !await this.travel(leg.to, leg.kind)) return false;
    }
    return true;
  }

  private async travel(to: Point, phase: "walk" | "hop" | "drop" | "dodge", peak?: number): Promise<boolean> {
    const revision = this.revision;
    const world = getWorld();
    const from = this.currentPoint();
    if (this.stationary) return false;
    this.renderer.setPaused(false);
    this.renderer.setFacing(to.x >= from.x ? 1 : -1);
    const dx = Math.abs(to.x - from.x);
    if (phase === "walk" && dx >= 8 && Math.abs(to.y - from.y) < 2 && clearPath(from, to, world)) {
      this.state("walk");
      this.renderer.setLocomotion("walk");
      const leg = dx > 220 ? lerp(from, to, 220 / dx) : to;
      return this.move([from, leg], Math.abs(leg.x - from.x) / 48 * 1000);
    }
    const path = hopPath(from, to, world, peak == null ? undefined : [peak, peak / 2, 5]);
    if (path && this.opacity > 0) {
      this.state(phase === "walk" ? "hop" : phase);
      this.renderer.setLocomotion("hop");
      const ms = phase === "drop" ? 320 : phase === "dodge" ? 260 : 380;
      const easing = phase === "drop" ? spring(.30, .6, ms) : phase === "dodge" ? spring(.24, .7, ms) : EDGE_EASE;
      if (!await this.move(path, ms, easing) || revision !== this.revision) return false;
      this.renderer.land();
      await this.pauseForLanding(revision);
      return revision === this.revision;
    }

    this.state(phase === "dodge" ? "dodge" : phase === "drop" ? "drop" : "edge");
    this.renderer.setLocomotion("peek");
    const out = edge(from, world);
    if (!await this.slide(out, false, phase === "dodge" ? 125 : 220) || revision !== this.revision) return false;
    const entry = edge(to, world);
    this.position(entry, 0);
    const access = visibleEdgePoint(to, entry, world);
    const walkIn = phase === "walk" && Math.abs(access.x - to.x) >= 16;
    if (walkIn) {
      const start = lerp(to, access, .82);
      if (!await this.slide(start, true) || revision !== this.revision) return false;
      return this.travel(to, "walk");
    }
    return this.slide(to, true, phase === "dodge" ? 135 : 260);
  }

  private pauseForLanding(revision: number): Promise<void> {
    const a = this.host.animate?.([], { duration: 120 });
    if (!a) return Promise.resolve();
    this.beats.add(a);
    return a.finished.catch(() => undefined).then(() => {
      if (revision === this.revision) this.beats.delete(a);
    });
  }

  private lookToward(point: Point) {
    this.renderer.look((point.x - this.point.x) / 70, (point.y - this.point.y + 22) / 80);
  }

  private play(phase: Phase, reaction: Reaction, options?: Parameters<BuddyRenderer["play"]>[1]) {
    this.interrupt();
    const revision = this.revision;
    this.state(phase, true);
    if (phase === "micro") {
      if (getWorld().ring) this.lookToward(getWorld().ring!);
      this.ringPulse([], 460);
    }
    if (phase === "tap" && reaction === "tap" && !this.stationary) {
      const hop = hopPath(this.point, this.point, getWorld(), [10, 5]);
      if (hop) void this.move(hop, 420);
    }
    void this.renderer.play(reaction, options).then(() => {
      if (revision === this.revision) this.rest();
    });
  }

  private plan(): MomentPlan | null {
    const day = getMascotDay();
    if (!day || day.dayKey !== this.inputs?.dayKey || day.dayKey !== this.inputs.selectedDay) return null;
    return evaluateDay(day, getLedger().celebrated[day.dayKey] ?? emptyDayRecord(), Date.now());
  }

  private react(supplied?: MomentPlan | null): boolean {
    if (this.frozen || !this.inputs) return false;
    const day = getMascotDay();
    const plan = day?.dayKey === this.inputs.dayKey ? supplied ?? this.plan() : null;
    const busy = priority[this.ui.phase] ?? 0;
    if (!this.inputs.reactions || this.inputs.lowPower) {
      this.pendingSave = undefined;
      this.microPending = false;
      return false;
    }
    if (!busy && this.loggingPending && !this.moment) {
      this.loggingPending = false;
      if (plan?.kind !== "full" && plan?.kind !== "group") commitLoggingItems(this.inputs.dayKey, this.inputs.logging);
    }
    if (day && plan && (plan.kind === "full" || plan.kind === "group") && (plan.kind === "full" ? 10 : 9) > busy) {
      this.celebrate(plan, day);
      return true;
    }
    if (busy) return true;
    if (day && plan?.headsUp.length && this.bubbleWait() <= 0) {
      const nutrient = plan.headsUp[0];
      this.interrupt();
      this.state("headsup", true);
      if (this.say(undefined, nutrient)) {
        commitMoment({ kind: "none", groups: [], earn: { groups: [], full: false }, headsUp: [nutrient] }, day, this.inputs.logging);
      }
      this.beat(2400, () => this.finishReaction());
      return true;
    }
    if (plan?.kind === "nod" && this.nodDay !== this.inputs.dayKey) {
      this.nodDay = this.inputs.dayKey;
      this.say(nodLine);
      this.play("nod", "nod");
      return true;
    }
    if (this.pendingSave) {
      const save = this.pendingSave;
      this.pendingSave = undefined;
      if (Date.now() - save.at < 5000 && this.inputs.selectedDay === this.inputs.dayKey) {
        this.say(foodSaved[this.inputs.buddy]);
        this.play("food", "wave");
        const world = getWorld();
        const meal = save.meal ? world.meals[save.meal] : undefined;
        const close = meal && nearest(perches(world).filter((p) =>
          distance(this.point, p) <= 120 && Math.abs(p.x - meal.x) < 90 && Math.abs(p.y - meal.y) < 90), meal);
        if (close && this.ui.phase === "food" && !this.stationary) {
          const path = hopPath(this.point, close, world);
          if (path) void this.move(path, 380, EDGE_EASE);
        }
        return true;
      }
    }
    if (this.microPending) {
      this.microPending = false;
      if (performance.now() - this.microAt >= 20_000) {
        this.microAt = performance.now();
        this.play("micro", "glance");
        return true;
      }
    }
    return false;
  }

  private celebrate(plan: MomentPlan, day: DayInputs) {
    this.interrupt(true);
    const full = plan.kind === "full";
    const kind = full ? "full" : "group";
    const duration = full ? 3400 : 2400;
    const moment = { plan, day, startedAt: Date.now(), shown: false };
    this.moment = moment;
    this.state(kind);
    this.updateUI({ scrim: full && !this.stationary });
    const world = getWorld();
    if (world.ring) this.lookToward(world.ring);
    const color = plan.groups[0] ? COLOR[plan.groups[0]] : undefined;
    void this.renderer.play("cheer", { moment: kind, color });
    this.beat(duration, () => {
      this.commit(moment);
      this.moment = undefined;
      this.finishReaction();
    });
    this.beat(full ? 700 : 650, () => buddyHaptic("success"));
    this.beat(full ? 1000 : 800, () => this.ringPulse(plan.groups, this.stationary ? 300 : 680, color));
    this.beat(2400, () => this.updateUI({ scrim: false }));
    this.beat(1500, () => {
      const valid = this.validPlan(moment);
      if (!valid) return;
      const result = applyMoment(getLedger(), valid, { dayKey: day.dayKey, now: Date.now(), logging: this.inputs!.logging });
      const item = result.awards.find((a) => a.kind !== "sticker");
      const sticker = (full ? result.awards.find((a) => a.kind === "sticker" && a.id.startsWith("full:")) : undefined)
        ?? result.awards.find((a) => a.kind === "sticker");
      const itemName = item?.kind === "trick" ? TRICK_LADDER.find((t) => t.id === item.id)?.name
        : item ? cosmeticName(item.id) : undefined;
      const { buddy, name } = this.inputs!;
      moment.shown = true;
      this.toast({
        text: full ? fullLine[buddy] : groupLine(buddy, plan.groups),
        item: itemName ? itemLine(itemName, name) : result.collectionComplete ? collectionLine[buddy] : undefined,
        sticker: sticker?.id ?? `${plan.groups[0] ?? "full"}:1`,
        point: this.currentPoint(),
      });
    });
    if (!this.stationary) {
      this.beat(full ? 400 : 300, () => {
        const live = getWorld();
        const p2 = live.calories && nearest(perches(live, this.point).filter((p) =>
          Math.abs(p.y - live.calories!.y) <= 24 && p.x > live.calories!.x + 100 && p.x < live.calories!.x + live.calories!.w), this.point);
        const path = (p2 && hopPath(this.point, p2, live, [full ? 28 : 24, 14])) ||
          hopPath(this.point, this.point, live, [full ? 28 : 24, 15, 6]);
        if (path) void this.move(path, full ? 430 : 500, EDGE_EASE);
      });
      if (full) this.beat(830, () => {
        const path = hopPath(this.currentPoint(), this.currentPoint(), getWorld(), [11, 6]);
        if (path) void this.move(path, 170);
      });
    }
  }

  private validPlan(moment: Moment): MomentPlan | null {
    const latest = this.plan();
    if (!latest || latest.kind !== moment.plan.kind) return null;
    const groups = moment.plan.groups.filter((g) => latest.groups.includes(g));
    if (latest.kind === "group" && !groups.length) return null;
    return {
      ...moment.plan, groups, headsUp: [],
      earn: {
        full: moment.plan.earn.full && latest.earn.full,
        groups: moment.plan.earn.groups.filter((g) => latest.earn.groups.includes(g)),
      },
    };
  }

  private commit(moment: Moment) {
    const valid = this.validPlan(moment);
    if (valid) commitMoment(valid, moment.day, this.inputs!.logging, Math.max(moment.startedAt, Date.now()));
  }

  skip = () => {
    const moment = this.moment;
    if (!moment) return;
    this.commit(moment);
    this.moment = undefined;
    this.interrupt();
    this.updateUI({ scrim: false });
    this.finishReaction();
    if (moment.plan.kind === "full") this.host.animate?.([{ opacity: .66 }, { opacity: 1 }], { duration: 200 });
  };

  private finishReaction() {
    this.state("idle", true);
    this.rest();
  }

  private ringPulse(groups: MomentPlan["groups"], duration: number, color?: string) {
    const stage = this.scroller.querySelector(RING);
    const paints = stage?.querySelectorAll(".score-ring-3d, .mike-gauge");
    if (!paints) return;
    for (const node of paints) {
      const animation = node.animate?.([{ opacity: 1 }, { opacity: .6 }, { opacity: 1 }], { duration });
      if (!animation) continue;
      this.beats.add(animation);
      void animation.finished.catch(() => undefined).then(() => this.beats.delete(animation));
    }
    if (color && groups.length) {
      const accent = this.scroller.querySelectorAll("[data-testid=score-gauge] [data-group], [data-testid=score-groups] [data-group]");
      accent.forEach((node) => {
        const group = node.getAttribute("data-group");
        if (groups.some((g) => g === group || g === `${group}s`)) {
          const animation = node.animate?.([{ opacity: 1 }, { opacity: .6 }, { opacity: 1 }], { duration });
          if (!animation) return;
          this.beats.add(animation);
          void animation.finished.catch(() => undefined).then(() => this.beats.delete(animation));
        }
      });
    }
  }

  private bubbleWait(): number {
    const flags = getLedger().flags.filter((f) => f.startsWith(`bubble:${this.inputs?.dayKey}:`));
    if (flags.length >= 8) return Infinity;
    const last = Math.max(-Infinity, ...flags.map((f) => Number(f.split(":")[2]) || 0));
    return Math.max(last + 45_000 - Date.now(), this.sheetAt + 2000 - Date.now());
  }

  private say(text?: string, nutrient?: NutrientId): boolean {
    if (!this.inputs?.reactions || this.frozen || this.bubbleWait() > 0) return false;
    updateLedger((ledger) => ({
      ...ledger,
      flags: [...ledger.flags.filter((f) => !f.startsWith("bubble:") || f.startsWith(`bubble:${this.inputs!.dayKey}:`)),
        `bubble:${this.inputs!.dayKey}:${Date.now()}`],
    }));
    this.bubbleClock?.cancel();
    this.updateUI({ bubble: { text, nutrient, point: this.currentPoint() } });
    this.bubbleClock = this.host.animate?.([], { duration: nutrient ? 2400 : 3300 });
    void this.bubbleClock?.finished.then(() => this.updateUI({ bubble: undefined })).catch(() => undefined);
    return true;
  }

  private toast(data: ToastData) {
    this.toastClock?.cancel();
    this.updateUI({ toast: data });
    this.toastClock = this.host.animate?.([], { duration: 4200 });
    void this.toastClock?.finished.then(() => this.updateUI({ toast: undefined })).catch(() => undefined);
  }

  private scroll = () => {
    if (!this.inputs?.active || this.inputs.blocked) return;
    const y = Math.max(0, Math.min(this.scroller.scrollTop, getWorld().scrollLimit));
    const delta = y - this.scrollY;
    if (!this.scrolling && Math.abs(delta) <= 8) return;
    const now = Date.now();
    const fast = Math.abs(delta) > 42 && now - this.scrollAt < 75;
    this.scrollY = y;
    this.scrollAt = now;
    if (!this.scrolling) {
      this.scrolling = true;
      this.interrupt(true);
      this.state("peek");
      this.renderer.setLocomotion("peek");
      this.renderer.setPaused(true);
      if (this.stationary) void this.slide(this.point, false);
      else {
        const peek = peekPoint(getWorld());
        if (fast) this.position(peek);
        else {
          const from = this.point;
          const edgeStart = edge(from, getWorld(), 1);
          const safe = visibleEdgePoint(from, edgeStart, getWorld());
          void this.move([from, safe, edgeStart, { x: edgeStart.x, y: peek.y }, peek], 220, EDGE_EASE,
            [clearAt(from, getWorld()) ? this.opacity : 0, 0, 0, 0, 1]);
        }
      }
    } else if (fast && this.movement && !this.stationary) {
      this.cancelMove();
      this.position(peekPoint(getWorld()));
    }
    clearTimeout(this.scrollEnd);
    this.scrollEnd = window.setTimeout(() => {
      this.scrollEnd = undefined;
      this.resumeAfter(400, () => {
        this.scrolling = false;
        refreshWorld();
        this.returnToPerch();
      });
    }, 250);
  };

  private scheduleSkip(delay: number) {
    clearTimeout(this.pendingSkip);
    this.pendingSkip = window.setTimeout(() => {
      this.pendingSkip = undefined;
      if (this.moment && !this.frozen) this.skip();
    }, delay);
  }

  private pointerDown = (event: PointerEvent) => {
    this.lastTouch = performance.now();
    if (this.frozen || !this.inputs?.reactions || !event.isPrimary || event.button !== 0) return;
    // Defer skip past pointerdown so iOS WebKit does not suppress click on the touched control.
    if (this.moment) { this.scheduleSkip(250); return; }
    const target = event.target instanceof Element ? event.target : null;
    const hit = target?.closest<HTMLButtonElement>(".mk-hit");
    const point = pressPoint(event);
    if (target?.closest(".mike-meal")) this.lastMeal = point;
    if (hit && this.ui.hit) {
      this.press = { id: event.pointerId, origin: point, last: point, at: performance.now(), velocity: 0,
        top: this.scroller.scrollTop, moved: false, hit };
      if (this.stationary || this.ui.phase === "sleep") return;
      this.pressHold = window.setTimeout(() => {
        const press = this.press;
        if (!press || press.moved || this.frozen) return;
        this.interrupt();
        this.press = press;
        this.state("held");
        this.renderer.setLocomotion("held");
        buddyHaptic("medium");
      }, 450);
      return;
    }
    if (this.stationary || this.night() || (priority[this.ui.phase] ?? 0) >= 6 || !this.opacity) return;
    const p = this.currentPoint();
    if (distance({ x: p.x, y: p.y - 20 }, point) > 80) return;
    const targetPerch = nearest(perches(getWorld(), p).filter((dest) =>
      distance(dest, p) >= 120 && distance({ x: dest.x, y: dest.y - 20 }, point) > 80), p);
    if (!targetPerch) return;
    this.interrupt();
    void this.travel(targetPerch, "dodge").then((arrived) => { if (arrived) this.rest(); });
  };

  private pointerMove = (event: PointerEvent) => {
    const press = this.press;
    if (!press || event.pointerId !== press.id) return;
    const point = pressPoint(event);
    const now = performance.now();
    press.velocity = (point.x - press.last.x) / Math.max(1, now - press.at);
    press.last = point;
    press.at = now;
    if (distance(point, press.origin) <= 6 && !press.moved) return;
    press.moved = true;
    clearTimeout(this.pressHold);
    if (this.ui.phase === "held") {
      if (event.cancelable) event.preventDefault();
      const next = { x: point.x, y: point.y - 4 };
      this.position(next, clearAt(next, getWorld()) ? 1 : 0);
    } else if (Math.abs(point.y - press.origin.y) > Math.abs(point.x - press.origin.x)) {
      // The fixed hit target is outside Today's scrolling element. Forward a
      // vertical gesture that started on it, leaving ordinary scrolls alone.
      if (event.cancelable) event.preventDefault();
      this.scroller.scrollTop = press.top + press.origin.y - point.y;
    }
  };

  private pointerUp = (event: PointerEvent) => {
    if (this.pendingSkip !== undefined) this.scheduleSkip(0);
    if (this.press?.id !== event.pointerId) return;
    const press = this.press;
    this.press = undefined;
    clearTimeout(this.pressHold);
    const point = pressPoint(event);
    const held = this.ui.phase === "held";
    const width = getWorld().viewport.w;
    const side: -1 | 1 = point.x < width / 2 ? -1 : 1;
    const towardEdge = side * (point.x - press.origin.x) > 36;
    const nearEdge = point.x < 40 || point.x > width - 40;
    const fast = side * press.velocity > .45 && performance.now() - press.at < 120;
    if (press.moved && towardEdge && nearEdge && (fast || held)) { this.hide(side); return; }
    if (held) { this.drop(point); return; }
    if (!press.moved && distance(point, press.origin) <= 6) this.tap();
  };

  private pointerCancel = (event: PointerEvent) => {
    if (this.pendingSkip !== undefined) this.scheduleSkip(0);
    if (this.press?.id !== event.pointerId) return;
    const point = this.press.last;
    this.press = undefined;
    clearTimeout(this.pressHold);
    if (this.ui.phase === "held") this.drop(point);
  };

  private drop(point: Point) {
    const world = getWorld();
    const perch = nearest(perches(world, point), point);
    if (!perch) { this.returnToPerch(); return; }
    buddyHaptic("light");
    const onPerch = Math.abs(perch.x - point.x) <= 1 && Math.abs(perch.y - point.y) <= 8;
    void this.travel(onPerch ? { x: point.x, y: point.y } : perch, "drop")
      .then((arrived) => { if (arrived) this.rest(); });
  }

  tap = () => {
    if (!this.ui.hit || this.frozen || !this.inputs?.reactions) return;
    if (this.ui.phase === "headsup") { this.interrupt(true); this.finishReaction(); return; }
    const now = Date.now();
    if (this.ui.phase === "sleep" || this.ui.phase === "drowse") {
      this.awakeUntil = now + 180_000;
      this.renderer.setLocomotion("idle");
      this.play("tap", "yawn", { wake: true });
      return;
    }
    if (now < this.quietUntil) {
      if (this.ui.phase !== "dizzy") this.play("tap", "nod");
      return;
    }
    this.taps = [...this.taps.filter((t) => now - t <= 4000), now];
    if (this.taps.length >= 6) {
      this.taps = [];
      this.quietUntil = now + 12_000;
      buddyHaptic("selection");
      this.play("dizzy", "dizzy");
    } else if (this.taps.filter((t) => now - t <= 1200).length === 3) {
      buddyHaptic("light");
      this.play("giggle", "giggle");
    } else if (this.ui.phase !== "giggle" && this.ui.phase !== "food" && this.ui.phase !== "micro") {
      buddyHaptic("light");
      this.play("tap", "tap");
    }
  };

  hide = (side: -1 | 1 = this.point.x < getWorld().viewport.w / 2 ? -1 : 1) => {
    if (!this.inputs || this.frozen) return;
    const { dayKey, buddy } = this.inputs;
    const goodbye = this.bubbleWait() <= 0 && this.inputs.reactions ? hiddenLine[buddy] : undefined;
    this.interrupt(true);
    this.state("edge");
    buddyHaptic("light");
    void this.slide(edge(this.point, getWorld(), side), false).then((done) => {
      if (!done) return;
      this.onHide(side, goodbye);
      updateSettings({ hiddenUntilDayKey: addDays(dayKey, 1) });
      trackMascot("mascot_hidden", { via: "swipe" });
    });
  };

  destroy() {
    this.interrupt();
    clearTimeout(this.resume);
    clearTimeout(this.scrollEnd);
    this.bubbleClock?.cancel();
    this.toastClock?.cancel();
    document.removeEventListener("pointerdown", this.pointerDown, true);
    window.removeEventListener("pointermove", this.pointerMove);
    window.removeEventListener("pointerup", this.pointerUp);
    window.removeEventListener("pointercancel", this.pointerCancel);
    this.scroller.removeEventListener("scroll", this.scroll);
  }
}

export function useMascotController(
  host: HTMLElement | null,
  renderer: BuddyRenderer | null,
  scroller: HTMLElement | null,
  inputs: Inputs,
  onHide: (side: -1 | 1, goodbye?: string) => void,
) {
  const day = useMascotDay();
  const plan = useMascotPlan();
  const [presentation, setPresentation] = useState<Presentation>(INITIAL);
  const ref = useRef<MascotController>();
  useLayoutEffect(() => {
    if (!host || !renderer || !scroller) return;
    const controller = new MascotController(host, renderer, scroller, setPresentation, onHide);
    ref.current = controller;
    mountedController = controller;
    return () => {
      controller.destroy();
      ref.current = undefined;
      if (mountedController === controller) mountedController = undefined;
    };
  }, [host, renderer, scroller, onHide]);
  useLayoutEffect(() => { ref.current?.update(inputs, day, plan); });
  return { presentation, controller: ref };
}
