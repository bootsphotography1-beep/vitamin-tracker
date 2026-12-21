import { useLayoutEffect, useRef, useState } from "react";
import type { NutrientId } from "../../data/nutrients";
import type { BuddyId } from "../../state/buddyStore";
import { addDays } from "../../lib/dates";
import { haptic, type HapticKind } from "../../lib/haptics";
import { collectionLine, foodSaved, fullLine, greeting, groupLine, hiddenLine, itemLine, nodLine } from "./copy";
import { cosmeticName, TRICK_LADDER } from "./catalog";
import { emptyDayRecord, evaluateDay, MOMENT_GAP_MS, newlyCovered, type DayInputs, type MomentPlan } from "./evaluateCompletion";
import { getMascotDay, useMascotDay } from "./mascotDay";
import { trackMascot } from "./mascotAnalytics";
import { commitLoggingItems, commitMoment, useMascotPlan } from "./mascotRewards";
import { applyMoment, getLedger, updateLedger, updateSettings } from "./rewardLedger";
import type { BuddyRenderer, Reaction } from "./renderers/types";
import { t } from "../../i18n";

/**
 * The buddy is a face anchored in Today's scroll content. It never moves: there is no position tween, no
 * animation-frame follow and no scroll listener here. The page scrolls it. What the controller decides is
 * which expression the face wears and when: taps, tier 1, 2 and 3 moments, the food-saved nod, the upper-limit
 * heads-up, the greeting and sleep. The renderer owns how the face changes.
 */
type Phase = "away" | "home" | "idle" | "look" | "tap" | "giggle" | "dizzy" | "micro" | "food" | "group" | "full"
  | "nod" | "headsup" | "settled" | "drowse" | "sleep" | "reduced";

export interface BubbleData { text?: string; nutrient?: NutrientId }
export interface ToastData { text: string; item?: string; sticker?: string }
interface Presentation {
  phase: Phase;
  hit: boolean;
  bubble?: BubbleData;
  toast?: ToastData;
  /** The long-press actions (Hide buddy, Open earned items). */
  menu: boolean;
}
const INITIAL: Presentation = { phase: "away", hit: false, menu: false };
const COLOR = { vitamins: "var(--mk-vit)", minerals: "var(--mk-min)", electrolytes: "var(--mk-ele)" };
const RING = '[data-testid="score-stage"]';
const random = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const priority: Partial<Record<Phase, number>> = {
  full: 10, group: 9, headsup: 8, food: 5, micro: 4, nod: 4, tap: 3, giggle: 3, dizzy: 3,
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
}
interface Moment {
  plan: MomentPlan;
  day: DayInputs;
  startedAt: number;
  shown: boolean;
}

let mountedController: MascotController | undefined;
let greeted = false;

/** Kept for the splash hand-off: the splash's resting pose is the same face, so Today skips the greeting. */
export function startFromPerch(options: { skipGreeting?: boolean } = {}): void {
  if (options.skipGreeting) greeted = true;
  mountedController?.rest();
}

let lastHaptic = -Infinity;
export function buddyHaptic(kind: HapticKind): void {
  const now = Date.now();
  if (!getLedger().settings.haptics || document.hidden || now - lastHaptic < 250) return;
  lastHaptic = now;
  haptic(kind, { allowWithReducedMotion: true });
}

class MascotController {
  private ui = INITIAL;
  private director?: number;
  private resume?: number;
  private pressHold?: number;
  private pendingSkip?: number;
  private revision = 0;
  private bubbleClock?: Animation;
  private toastClock?: Animation;
  private beats = new Set<Animation>();
  private press?: { id: number; x: number; y: number; menu: boolean };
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
  private lastTrick = -Infinity;
  private resumeAt = 0;
  private sheetAt = -Infinity;
  private lastDay?: DayInputs | null;
  private inputs?: Inputs;

  constructor(
    private host: HTMLElement,
    private renderer: BuddyRenderer,
    private scroller: HTMLElement,
    private publish: (value: Presentation) => void,
    private onHide: (goodbye?: string) => void,
  ) {
    document.addEventListener("pointerdown", this.pointerDown, { capture: true, passive: true });
    window.addEventListener("pointermove", this.pointerMove, { passive: true });
    window.addEventListener("pointerup", this.pointerUp, { passive: true });
    window.addEventListener("pointercancel", this.pointerCancel, { passive: true });
  }

  private updateUI(patch: Partial<Presentation>) {
    this.ui = { ...this.ui, ...patch };
    this.host.dataset.motion = this.ui.phase;
    this.publish(this.ui);
  }

  private state(phase: Phase, tappable = false) {
    this.updateUI({ phase, hit: tappable });
  }

  private get frozen(): boolean {
    return !this.inputs?.active || this.inputs.blocked || Date.now() < this.resumeAt;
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

    const routeChanged = !!previous && previous.selectedDay !== next.selectedDay;
    if (routeChanged) {
      this.interrupt(true);
      this.microPending = false;
      this.pendingSave = undefined;
      this.resumeAt = 0;
    }
    const modeChanged = previous?.reduced !== next.reduced || previous?.lowPower !== next.lowPower || previous?.reactions !== next.reactions;
    if (modeChanged) {
      this.interrupt(true);
      this.renderer.setReducedMotion(next.reduced || next.lowPower);
      this.renderer.setQuiet(!next.reactions);
    }
    if (!next.active || next.blocked) {
      if (!previous || previous.active !== next.active || previous.blocked !== next.blocked) this.goAway();
      return;
    }
    if (previous?.blocked || (previous && !previous.active)) {
      // A sheet or the keyboard closed, or the app came back: wait 400 ms after a sheet, then carry on.
      this.resumeAt = Date.now() + (previous.blocked ? 400 : 0);
      this.resumeAfter(this.resumeAt - Date.now(), () => {
        this.resumeAt = 0;
        this.sheetAt = Date.now();
        this.renderer.setPaused(false);
        this.rest(true);
      });
      return;
    }
    if (this.frozen) return;
    if (!previous || this.ui.phase === "away" || routeChanged || modeChanged) {
      this.renderer.setPaused(false);
      this.rest(true);
      return;
    }
    this.react(plan);
  }

  private interrupt(clearMessages = false) {
    this.revision++;
    clearTimeout(this.director);
    clearTimeout(this.pressHold);
    clearTimeout(this.pendingSkip);
    this.director = this.pressHold = this.pendingSkip = undefined;
    this.press = undefined;
    this.beats.forEach((a) => a.cancel());
    this.beats.clear();
    if (this.moment?.shown) this.commit(this.moment);
    this.moment = undefined;
    if (clearMessages) {
      this.toastClock?.cancel();
      this.bubbleClock?.cancel();
      this.updateUI({ bubble: undefined, toast: undefined, menu: false });
    }
  }

  private arm(delay: number, run: () => void) {
    clearTimeout(this.director);
    this.director = window.setTimeout(() => {
      this.director = undefined;
      if (!this.frozen) run();
    }, Math.max(0, delay));
  }

  /** A WAAPI clock for the short beats inside an explicitly requested reaction. Idle has no timer in Reduce Motion. */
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

  private goAway() {
    this.interrupt(true);
    clearTimeout(this.resume);
    this.renderer.setPaused(true);
    if (this.inputs?.blocked) this.sheetAt = Date.now();
    this.state("away");
  }

  private night(now = new Date()): "drowse" | "sleep" | null {
    const minutes = now.getHours() * 60 + now.getMinutes();
    if (Date.now() < this.awakeUntil) return null;
    if (minutes >= 22 * 60 + 30 || minutes < 5 * 60 + 30) return "sleep";
    return minutes >= 21 * 60 + 30 ? "drowse" : null;
  }

  rest(first = false) {
    if (this.frozen || !this.inputs) return;
    const night = this.night();
    if (night && this.inputs.reactions) {
      this.renderer.setSleep(night === "sleep" ? "deep" : "drowse");
      this.state(night, true);
    } else {
      const settled = !!getLedger().celebrated[this.inputs.dayKey]?.full && this.inputs.selectedDay === this.inputs.dayKey;
      this.renderer.setSleep("off");
      this.renderer.setSettled(settled);
      this.renderer.look(0, 0);
      this.state(this.stationary ? "reduced" : settled ? "settled" : "home", this.inputs.reactions);
    }
    if (this.react()) return;
    if (!greeted && !night && this.inputs.reactions && !this.stationary) {
      greeted = true;
      const last = this.inputs.latestLoggingDay;
      // Reopening after a gap stays quiet: no "welcome back" bubble (Fin, Pass 1).
      const back = last && last <= addDays(this.inputs.dayKey, -3);
      if (!back) {
        this.say(greeting[this.inputs.buddy]);
        this.play("tap", "wave");
        return;
      }
    }
    if (!this.stationary) this.schedule(first ? random(3000, 12000) : random(6000, 14000), () => this.direct());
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

  /** The idle director: the face glances around, yawns after a long quiet spell, and now and then does an unlocked trick. */
  private direct() {
    if (this.stationary || this.frozen || !this.inputs) return;
    if (this.night()) { this.rest(); return; }
    if (this.react()) return;
    const roll = Math.random() * 100;
    const now = performance.now();
    if (roll < 40) {
      this.state("look", true);
      this.lookAtRing();
      this.schedule(random(1800, 2600), () => this.rest());
    } else if (roll < 50) {
      this.play("tap", "yawn", now - this.lastTouch < 90_000 ? { stretch: true } : {});
    } else if (roll < 55 && now - this.lastTrick >= 180_000) {
      const tricks = TRICK_LADDER.filter((t) => getLedger().tricks.includes(t.id));
      const trick = tricks[Math.floor(Math.random() * tricks.length)];
      if (trick) {
        this.lastTrick = now;
        this.play("tap", "trick", { trick: trick.id });
        return;
      }
      this.schedule(random(4000, 9000), () => this.direct());
    } else {
      this.state("idle", true);
      this.schedule(random(4000, 9000), () => this.direct());
    }
  }

  /** One read per glance (never per frame): which way is the ring from the face? */
  private lookAtRing() {
    const ring = this.scroller.querySelector(RING)?.getBoundingClientRect();
    const face = this.host.getBoundingClientRect();
    if (!ring || !ring.width) { this.renderer.look(random(-1, 1), random(-.4, .4)); return; }
    this.renderer.look((ring.x + ring.width / 2 - face.x) / 140, (ring.y + ring.height / 2 - face.y) / 220);
  }

  private play(phase: Phase, reaction: Reaction, options?: Parameters<BuddyRenderer["play"]>[1]) {
    this.interrupt();
    const revision = this.revision;
    this.state(phase, true);
    if (phase === "micro") {
      this.lookAtRing();
      this.ringPulse([], 460);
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
      this.say(t(nodLine));
      this.play("nod", "nod");
      return true;
    }
    if (this.pendingSave) {
      const save = this.pendingSave;
      this.pendingSave = undefined;
      if (Date.now() - save.at < 5000 && this.inputs.selectedDay === this.inputs.dayKey) {
        this.say(foodSaved[this.inputs.buddy]);
        this.play("food", "wave");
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
    this.lookAtRing();
    const color = plan.groups[0] ? COLOR[plan.groups[0]] : undefined;
    void this.renderer.play("cheer", { moment: kind, color });
    this.beat(duration, () => {
      this.commit(moment);
      this.moment = undefined;
      this.finishReaction();
    });
    this.beat(full ? 700 : 650, () => buddyHaptic("success"));
    this.beat(full ? 1000 : 800, () => this.ringPulse(plan.groups, this.stationary ? 300 : 680, color));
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
      });
    });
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
    this.finishReaction();
  };

  private finishReaction() {
    this.state("idle", true);
    this.rest();
  }

  /** The ring's own pulse: an opacity dip on the paint that is already on screen. */
  private ringPulse(groups: MomentPlan["groups"], duration: number, color?: string) {
    const stage = this.scroller.querySelector(RING);
    const paints = stage?.querySelectorAll(".score-ring-3d, .mike-gauge");
    if (!paints) return;
    const dip = (node: Element) => {
      const animation = node.animate?.([{ opacity: 1 }, { opacity: .6 }, { opacity: 1 }], { duration });
      if (!animation) return;
      this.beats.add(animation);
      void animation.finished.catch(() => undefined).then(() => this.beats.delete(animation));
    };
    paints.forEach(dip);
    if (color && groups.length) {
      this.scroller.querySelectorAll("[data-testid=score-gauge] [data-group], [data-testid=score-groups] [data-group]").forEach((node) => {
        const group = node.getAttribute("data-group");
        if (groups.some((g) => g === group || g === `${group}s`)) dip(node);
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
    this.updateUI({ bubble: { text, nutrient } });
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

  private scheduleSkip(delay: number) {
    clearTimeout(this.pendingSkip);
    this.pendingSkip = window.setTimeout(() => {
      this.pendingSkip = undefined;
      if (this.moment && !this.frozen) this.skip();
    }, delay);
  }

  private onFace = (event: PointerEvent) => event.target instanceof Element && !!event.target.closest(".mk-hit");

  private pointerDown = (event: PointerEvent) => {
    this.lastTouch = performance.now();
    if (this.ui.menu && !(event.target instanceof Element && event.target.closest(".mk-actions"))) this.updateUI({ menu: false });
    if (this.frozen || !this.inputs?.reactions || !event.isPrimary || event.button !== 0) return;
    // Defer the skip past pointerdown so iOS WebKit still sends the click to the control that was touched.
    if (this.moment) { this.scheduleSkip(250); return; }
    if (!this.ui.hit || !this.onFace(event)) return;
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, menu: false };
    if (this.ui.phase === "sleep") return;
    this.pressHold = window.setTimeout(() => {
      if (!this.press || this.frozen) return;
      this.press.menu = true;
      buddyHaptic("medium");
      this.updateUI({ menu: true });
    }, 450);
  };

  private pointerMove = (event: PointerEvent) => {
    if (!this.press || event.pointerId !== this.press.id) return;
    // A touch that travels over 6 pt is the page scrolling, never a tap.
    if (Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > 6) {
      clearTimeout(this.pressHold);
      this.press = undefined;
    }
  };

  private pointerUp = (event: PointerEvent) => {
    if (this.pendingSkip !== undefined) this.scheduleSkip(0);
    if (this.press?.id !== event.pointerId) return;
    const { menu } = this.press;
    this.press = undefined;
    clearTimeout(this.pressHold);
    if (!menu) this.tap();
  };

  private pointerCancel = (event: PointerEvent) => {
    if (this.pendingSkip !== undefined) this.scheduleSkip(0);
    if (this.press?.id !== event.pointerId) return;
    this.press = undefined;
    clearTimeout(this.pressHold);
  };

  tap = () => {
    if (!this.ui.hit || this.frozen || !this.inputs?.reactions) return;
    if (this.ui.phase === "headsup") { this.interrupt(true); this.finishReaction(); return; }
    const now = Date.now();
    if (this.ui.phase === "sleep" || this.ui.phase === "drowse") {
      this.awakeUntil = now + 180_000;
      this.renderer.setSleep("off");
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

  closeMenu = () => this.updateUI({ menu: false });

  hide = () => {
    if (!this.inputs || this.frozen) return;
    const { dayKey, buddy } = this.inputs;
    const goodbye = this.bubbleWait() <= 0 && this.inputs.reactions ? hiddenLine[buddy] : undefined;
    this.interrupt(true);
    buddyHaptic("light");
    this.onHide(goodbye);
    updateSettings({ hiddenUntilDayKey: addDays(dayKey, 1) });
    trackMascot("mascot_hidden", { via: "menu" });
  };

  destroy() {
    this.interrupt();
    clearTimeout(this.resume);
    this.bubbleClock?.cancel();
    this.toastClock?.cancel();
    document.removeEventListener("pointerdown", this.pointerDown, true);
    window.removeEventListener("pointermove", this.pointerMove);
    window.removeEventListener("pointerup", this.pointerUp);
    window.removeEventListener("pointercancel", this.pointerCancel);
  }
}

export function useMascotController(
  host: HTMLElement | null,
  renderer: BuddyRenderer | null,
  scroller: HTMLElement | null,
  inputs: Inputs,
  onHide: (goodbye?: string) => void,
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
