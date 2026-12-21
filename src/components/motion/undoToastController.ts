/* Undo toast: the timing and state rules, with no React and no DOM.
 *
 * UndoToast.tsx renders what this controller says. Everything that can go
 * wrong with an Undo window lives here so it can be tested with fake timers:
 *
 *  - One toast at a time. show() while one is up replaces it: the old toast
 *    leaves (onDismiss "replaced"), the new one enters after the old one's
 *    exit plus a short empty beat.
 *  - The toast leaves on its own after `durationMs` (default 5 s), counted
 *    only while nothing holds it.
 *  - Hover (real pointer), press, keyboard focus and a hidden page each hold
 *    the timer. When the last hold lets go the countdown resumes with what
 *    was left, never less than UNDO_TOAST_RESUME_FLOOR_MS.
 *  - Undo works until the toast starts leaving, and runs at most once.
 *  - Every toast reports exactly one onDismiss reason.
 *  - Reduced motion only changes how long the exit and the swap take
 *    (fade only); the Undo window is the same.
 */

import {
  MOTION_MS,
  UNDO_TOAST_DURATION_MS,
  UNDO_TOAST_RESUME_FLOOR_MS,
} from "./motionTokens";
import { t } from "../../i18n";

export type UndoToastVariant = "compact" | "wide" | "train" | "notice";
export type UndoToastDismissReason = "timeout" | "undo" | "replaced" | "dismissed";
export type UndoToastHold = "hover" | "press" | "focus" | "hidden";

export interface UndoToastOptions {
  /** Sentence case, e.g. "Entry deleted", "Breakfast hidden". */
  message: string;
  /** Called once if the person taps Undo while the toast is up. */
  onUndo: () => void;
  /** Called once when the toast goes, with why. Not called before onUndo on "undo". */
  onDismiss?: (reason: UndoToastDismissReason) => void;
  /** Defaults to "Undo". */
  undoLabel?: string;
  /** Defaults to 5000 ms. */
  durationMs?: number;
  /** "compact": centred pill above the tab bar (Today, I3). "wide": full-width pill (Meals manager, 07a/07b). */
  variant?: UndoToastVariant;
  /** Shows a thin bar that shrinks over the toast's time (account deletion's 5 s Undo). */
  countdown?: boolean;
  /** A second, quieter line under the message (e.g. the barcode digits). */
  detail?: string;
  /** Adds a close (×) button that dismisses the toast without running the action. */
  closable?: boolean;
  /** Stays up until the action or close is tapped, or it is replaced or dismissed: no timeout. */
  sticky?: boolean;
}

export interface UndoToastItem {
  id: string;
  message: string;
  undoLabel: string;
  variant: UndoToastVariant;
  /** "open" while it can be used; "closing" while it animates out. */
  state: "open" | "closing";
  /** Entered in place of another toast: its entrance waits `enterDelayMs`. */
  enterDelayMs: number;
  /** With a countdown bar: how long the bar runs, in ms. */
  countdownMs?: number;
  /** True while the timer is paused (pressed, focused, hovered or backgrounded): the bar pauses too. */
  held?: boolean;
  detail?: string;
  closable?: boolean;
}

export interface UndoToastHandle {
  id: string;
  dismiss: () => void;
}

export interface UndoToastScheduler {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
}

interface Entry {
  item: UndoToastItem;
  options: UndoToastOptions;
  holds: Set<UndoToastHold>;
  remainingMs: number;
  startedAt: number | null;
  timer: unknown;
  removeTimer: unknown;
  settled: boolean;
}

const browserScheduler: UndoToastScheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

let nextId = 0;

export class UndoToastController {
  private scheduler: UndoToastScheduler;
  private active: Entry | null = null;
  private leaving: Entry | null = null;
  private reducedMotion = false;
  private pageHidden = false;
  private listeners = new Set<() => void>();
  private snapshot: readonly UndoToastItem[] = [];

  constructor(scheduler: UndoToastScheduler = browserScheduler) {
    this.scheduler = scheduler;
  }

  /* ---------- store protocol (useSyncExternalStore) ---------- */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): readonly UndoToastItem[] => this.snapshot;

  /* ---------- public API ---------- */

  show = (options: UndoToastOptions): UndoToastHandle => {
    const replacing = this.active;
    let enterDelayMs = 0;
    if (replacing) {
      this.close(replacing, "replaced");
      enterDelayMs = this.reducedMotion ? MOTION_MS.toastFade : MOTION_MS.toastExit + MOTION_MS.toastSwapGap;
    }
    const id = `undo-toast-${++nextId}`;
    const duration = Math.max(0, options.durationMs ?? UNDO_TOAST_DURATION_MS);
    const entry: Entry = {
      item: {
        id,
        message: options.message,
        undoLabel: options.undoLabel ?? t("Undo"),
        variant: options.variant ?? "compact",
        state: "open",
        enterDelayMs,
        ...(options.countdown ? { countdownMs: duration, held: this.pageHidden } : {}),
        ...(options.detail ? { detail: options.detail } : {}),
        ...(options.closable ? { closable: true } : {}),
      },
      options,
      holds: new Set(this.pageHidden ? ["hidden"] : []),
      // A replacement is on screen for its full duration: the wait for the
      // old toast to leave is added on top.
      remainingMs: duration + enterDelayMs,
      startedAt: null,
      timer: null,
      removeTimer: null,
      settled: false,
    };
    this.active = entry;
    this.runTimer(entry);
    this.emit();
    return { id, dismiss: () => this.dismiss(id) };
  };

  /** Runs the toast's Undo. Returns false if it is not up any more. */
  undo = (id: string): boolean => {
    const entry = this.active;
    if (!entry || entry.item.id !== id || entry.item.state !== "open") return false;
    this.close(entry, "undo", () => entry.options.onUndo());
    return true;
  };

  /** Dismisses the given toast (or the current one). */
  dismiss = (id?: string): void => {
    const entry = this.active;
    if (!entry || (id !== undefined && entry.item.id !== id)) return;
    this.close(entry, "dismissed");
  };

  hold = (id: string, reason: UndoToastHold): void => {
    const entry = this.active;
    if (!entry || entry.item.id !== id || entry.item.state !== "open") return;
    if (entry.holds.has(reason)) return;
    entry.holds.add(reason);
    this.stopTimer(entry);
    if (entry.item.countdownMs != null && !entry.item.held) {
      entry.item = { ...entry.item, held: true };
      this.emit();
    }
  };

  release = (id: string, reason: UndoToastHold): void => {
    const entry = this.active;
    if (!entry || entry.item.id !== id || !entry.holds.has(reason)) return;
    entry.holds.delete(reason);
    if (entry.holds.size === 0) {
      entry.remainingMs = Math.max(entry.remainingMs, UNDO_TOAST_RESUME_FLOOR_MS);
      this.runTimer(entry);
      if (entry.item.countdownMs != null && entry.item.held) {
        entry.item = { ...entry.item, held: false };
        this.emit();
      }
    }
  };

  /** The page went to the background (or came back): holds every toast. */
  setPageHidden = (hidden: boolean): void => {
    if (this.pageHidden === hidden) return;
    this.pageHidden = hidden;
    const entry = this.active;
    if (!entry) return;
    if (hidden) this.hold(entry.item.id, "hidden");
    else this.release(entry.item.id, "hidden");
  };

  setReducedMotion = (reduced: boolean): void => {
    this.reducedMotion = reduced;
  };

  /** Clears every timer without calling back (provider unmount). */
  destroy = (): void => {
    for (const entry of [this.active, this.leaving]) {
      if (!entry) continue;
      this.stopTimer(entry);
      if (entry.removeTimer != null) this.scheduler.clearTimeout(entry.removeTimer);
    }
    this.active = null;
    this.leaving = null;
    this.listeners.clear();
    this.snapshot = [];
  };

  /** How long a closing toast stays mounted. */
  exitDurationMs(): number {
    return this.reducedMotion ? MOTION_MS.toastFade : MOTION_MS.toastExit;
  }

  /* ---------- internals ---------- */

  private runTimer(entry: Entry): void {
    if (entry.holds.size > 0 || entry.timer != null || entry.options.sticky) return;
    entry.startedAt = this.scheduler.now();
    entry.timer = this.scheduler.setTimeout(() => {
      entry.timer = null;
      entry.startedAt = null;
      if (this.active === entry) this.close(entry, "timeout");
    }, entry.remainingMs);
  }

  private stopTimer(entry: Entry): void {
    if (entry.timer == null) return;
    this.scheduler.clearTimeout(entry.timer);
    entry.timer = null;
    if (entry.startedAt != null) {
      entry.remainingMs = Math.max(0, entry.remainingMs - (this.scheduler.now() - entry.startedAt));
    }
    entry.startedAt = null;
  }

  private close(entry: Entry, reason: UndoToastDismissReason, beforeDismiss?: () => void): void {
    if (entry.settled) return;
    entry.settled = true;
    this.stopTimer(entry);
    entry.holds.clear();
    entry.item = { ...entry.item, state: "closing" };
    if (this.active === entry) this.active = null;

    // Only one toast animates out at a time: a still-leaving older one goes now.
    if (this.leaving && this.leaving !== entry) this.removeNow(this.leaving);
    this.leaving = entry;
    entry.removeTimer = this.scheduler.setTimeout(() => this.removeNow(entry), entry.item.variant === "train" ? 400 : this.exitDurationMs());
    this.emit();

    try {
      beforeDismiss?.();
    } finally {
      entry.options.onDismiss?.(reason);
    }
  }

  private removeNow(entry: Entry): void {
    if (entry.removeTimer != null) this.scheduler.clearTimeout(entry.removeTimer);
    entry.removeTimer = null;
    if (this.leaving === entry) this.leaving = null;
    this.emit();
  }

  private emit(): void {
    const items: UndoToastItem[] = [];
    if (this.leaving) items.push(this.leaving.item);
    if (this.active) items.push(this.active.item);
    this.snapshot = items;
    for (const listener of [...this.listeners]) listener();
  }
}
