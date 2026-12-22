import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type TouchEvent, type TransitionEvent } from "react";
import { Icon } from "./ui/Icon";
import { useReducedMotion } from "./motion/useReducedMotion";
import { haptic } from "../lib/haptics";
import { useT } from "../i18n";

export interface SwipeableFoodRowProps {
  entryId: string;
  entryName: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
  tabHidden?: boolean;
  /** The row was just put back by an explicit restore: it mounts already
   *  expanding from a visible sliver, on the same frame it appears. */
  entering?: boolean;
  /** Lets the list collapse its own end padding with its last row. */
  onRemovingChange?: (removing: boolean) => void;
  /** Hairline above the row (every row but the first in its meal). It is
   *  display:none, but it lives inside the motion wrapper so its footprint
   *  collapses and expands with the row. */
  ruleAbove?: boolean;
  children: ReactNode;
}

const REVEAL_WIDTH = 88;
const OPEN_THRESHOLD = 44;
const FULL_DELETE_RATIO = 0.56;
const LOCK_SLOP = 8;

/** How far the Delete button has come in, 0 (row closed) to 1 (fully
 *  revealed), from the row's horizontal offset. Past the reveal width it
 *  stays at 1: a longer drag turns the tray red instead. */
export function deleteRevealProgress(offsetPx: number, revealWidth = REVEAL_WIDTH): number {
  if (!Number.isFinite(offsetPx) || revealWidth <= 0) return 0;
  return Math.min(1, Math.max(0, Math.abs(offsetPx) / revealWidth));
}

/** The Delete button's look at a given reveal progress. It fades in over the
 *  middle of the reveal (none for the first 15%, full by 85%) and grows from
 *  60% to full size on an ease-out, so it arrives with the row rather than
 *  appearing at the start of the drag. */
export function deleteRevealStyle(progress: number): { opacity: number; scale: number } {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const opacity = Math.min(1, Math.max(0, (p - 0.15) / 0.7));
  const eased = 1 - (1 - p) * (1 - p);
  return { opacity: Math.round(opacity * 1000) / 1000, scale: Math.round((0.6 + 0.4 * eased) * 1000) / 1000 };
}

/** How long the Delete button takes to settle after a release or a close, in
 *  ms. It finishes inside the row's 300 ms settle window. */
export const REVEAL_SETTLE_MS = 280;

/** The settle curve: a cubic in-out, close to the row's own S-curve,
 *  cubic-bezier(0.65, 0, 0.35, 1). */
export function revealSettleEase(t: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 1));
  return c < 0.5 ? 4 * c ** 3 : 1 - (2 - 2 * c) ** 3 / 2;
}

/** Duration of the delete collapse and the restore expansion, in ms. The
 *  Diary waits on the same value before it lets the Today summary move. */
export const ROW_MOTION_MS = 220;

/** The collapse commits on its own transitionend. This bounds the wait when no
 *  transitionend arrives (hidden tab, interrupted transition), just past the
 *  collapse and inside the 240 ms the swipe tests allow. */
const COLLAPSE_FALLBACK_MS = ROW_MOTION_MS + 12;

/**
 * iOS-style swipe-left-to-delete wrapper for logged Diary food rows.
 *
 * Gesture arbitration:
 *   - Dragging LEFT on a food row claims the gesture (stopPropagation) so the
 *     horizontal tab pager never moves at the same time.
 *   - Dragging RIGHT while closed does NOT claim the gesture, letting rightward
 *     tab swipes bubble cleanly to the tab pager.
 *   - Releasing past 44 px snaps open with spring overshoot to reveal Delete;
 *     full swipe past 56% width (or fast left flick) removes immediately with
 *     the app's Undo toast.
 *
 * Removal: the row slides out and its whole footprint collapses over
 * ROW_MOTION_MS. The delete is dispatched only after the collapse, so the
 * score and the persisted diary change once the gap has closed. A rejected
 * delete brings the row back rather than leaving it hidden.
 */
export function SwipeableFoodRow({
  entryId,
  entryName,
  isOpen,
  onOpenChange,
  onDelete,
  tabHidden,
  entering = false,
  onRemovingChange,
  ruleAbove = false,
  children,
}: SwipeableFoodRowProps) {
  const t = useT();
  const reduced = useReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const [commitReady, setCommitReady] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Bumped right after a delete is dispatched. If the row is still mounted
  // when that commit lands, the delete was rejected (see the effect below).
  const [settleTick, setSettleTick] = useState(0);

  const gesture = useRef<{
    id: number;
    startX: number;
    startY: number;
    startOffset: number;
    currentX: number;
    lastX: number;
    lastTime: number;
    vx: number;
    locked: "none" | "horizontal" | "vertical";
  } | null>(null);
  const suppressClickUntil = useRef(0);
  const commitReadyRef = useRef(false);
  // A ref, not state, so a second tap or a new touch within the same
  // frame cannot start a second removal.
  const removingRef = useRef(false);
  // The pending commit of the current removal; whichever of transitionend or
  // the fallback timer comes first runs it, exactly once.
  const commitRef = useRef<(() => void) | null>(null);

  /** The Delete button is painted straight onto its own inline opacity and
   *  transform, so a drag repaints it without a React render, on its own
   *  layer. Not through custom properties inherited from the row, and not with
   *  the `scale` property: iOS WebKit then repainted only the button's new,
   *  smaller box and left a faint ring of the old one on a closed row. The
   *  settle is eased here, frame by frame, not by a CSS transition. */
  const revealProgress = useRef(0);
  const revealFrame = useRef<number | null>(null);
  const revealTimer = useRef<number | null>(null);
  const stopRevealSettle = () => {
    if (revealFrame.current !== null) cancelAnimationFrame(revealFrame.current);
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    revealFrame.current = null;
    revealTimer.current = null;
  };
  const writeReveal = (progress: number) => {
    revealProgress.current = progress;
    const button = deleteRef.current;
    if (!button) return;
    const { opacity, scale } = deleteRevealStyle(progress);
    button.style.opacity = String(opacity);
    button.style.transform = `scale(${scale})`;
  };
  /** Follow the finger: paint the button for this offset now. */
  const paintReveal = (offsetPx: number) => {
    stopRevealSettle();
    writeReveal(deleteRevealProgress(offsetPx));
  };
  /** Ease the button to the offset the row is settling to. A timer paints the
   *  end value too, so it lands even if frames stop (hidden page). */
  const settleReveal = (offsetPx: number) => {
    stopRevealSettle();
    const to = deleteRevealProgress(offsetPx);
    const from = revealProgress.current;
    if (reduced || from === to || typeof requestAnimationFrame !== "function") {
      writeReveal(to);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = (now - start) / REVEAL_SETTLE_MS;
      if (t >= 1) {
        stopRevealSettle();
        writeReveal(to);
        return;
      }
      writeReveal(from + (to - from) * revealSettleEase(t));
      revealFrame.current = requestAnimationFrame(step);
    };
    revealFrame.current = requestAnimationFrame(step);
    revealTimer.current = window.setTimeout(() => {
      stopRevealSettle();
      writeReveal(to);
    }, REVEAL_SETTLE_MS + 40);
  };
  useEffect(() => stopRevealSettle, []);

  /** Move the food, and show the tray only where the food has moved away. On Today the food has no fill of its own
   *  (its meal card shows through), so an unclipped tray would sit behind the calories. Both settle on the same curve. */
  const moveRow = (offsetPx: number) => {
    const x = Math.round(offsetPx * 10) / 10;
    if (fgRef.current) fgRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
    if (trayRef.current) trayRef.current.style.clipPath = `inset(0 0 0 calc(100% - ${Math.abs(x)}px))`;
  };

  // Sync visual transform whenever `isOpen` changes externally (e.g., another row opens)
  useEffect(() => {
    if (dragging || removing) return;
    if (!fgRef.current) return;
    setSettling(true);
    moveRow(isOpen ? -REVEAL_WIDTH : 0);
    settleReveal(isOpen ? -REVEAL_WIDTH : 0);
    const timer = window.setTimeout(() => setSettling(false), 300);
    return () => window.clearTimeout(timer);
  }, [isOpen, dragging, removing]);

  // The delete was dispatched and this row is still mounted, so the store
  // refused it (for example a failed durable write). Bring the row back: the
  // reset also re-runs the sync effect above, which restores its resting
  // transform.
  useEffect(() => {
    if (settleTick === 0) return;
    removingRef.current = false;
    setRemoving(false);
  }, [settleTick]);

  const triggerRemove = () => {
    if (removingRef.current) return;
    removingRef.current = true;
    setRemoving(true);
    setDragging(false);
    setCommitReady(false);
    commitReadyRef.current = false;
    onOpenChange(false);
    const commit = () => {
      if (commitRef.current !== commit) return;
      commitRef.current = null;
      onRemovingChange?.(false);
      onDelete();
      setSettleTick((tick) => tick + 1);
    };
    commitRef.current = commit;
    if (reduced) {
      commit();
      return;
    }
    onRemovingChange?.(true);
    // The CSS collapse starts on the render after this tap, so a timer started
    // here would end it early: commit when the footprint has actually closed.
    // Not cancelled on unmount: a tap that was confirmed still deletes, even
    // if the person has already moved to another tab.
    window.setTimeout(commit, COLLAPSE_FALLBACK_MS);
  };

  const onMotionTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "grid-template-rows") return;
    commitRef.current?.();
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (removingRef.current || event.touches.length !== 1 || document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const touch = event.touches[0];
    setSettling(false);
    gesture.current = {
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      startOffset: isOpen ? -REVEAL_WIDTH : 0,
      currentX: isOpen ? -REVEAL_WIDTH : 0,
      lastX: touch.clientX,
      lastTime: performance.now(),
      vx: 0,
      locked: "none",
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.identifier !== g.id) return;

    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;

    if (g.locked === "none") {
      if (Math.abs(dy) > LOCK_SLOP && Math.abs(dy) >= Math.abs(dx)) {
        g.locked = "vertical";
        return;
      }
      if (Math.abs(dx) > LOCK_SLOP && Math.abs(dx) > Math.abs(dy) * 1.15) {
        // Only hijack left-drags (or right-drags while already open to close).
        if (dx < 0 || isOpen) {
          g.locked = "horizontal";
          setDragging(true);
        } else {
          g.locked = "vertical"; // Let rightward swipe bubble up to the tab pager
          return;
        }
      } else {
        return;
      }
    }

    if (g.locked !== "horizontal") return;

    event.stopPropagation();
    const now = performance.now();
    const dt = Math.max(1, now - g.lastTime);
    g.vx = (touch.clientX - g.lastX) / dt;
    g.lastX = touch.clientX;
    g.lastTime = now;

    const rowWidth = wrapRef.current?.getBoundingClientRect().width || 340;
    const raw = g.startOffset + dx;
    let clamped = Math.min(0, raw);
    const softMax = -rowWidth * 0.72;
    if (clamped < softMax) {
      clamped = softMax + (clamped - softMax) * 0.35;
    }
    g.currentX = clamped;

    moveRow(clamped);
    paintReveal(clamped);

    const ready = Math.abs(clamped) >= rowWidth * FULL_DELETE_RATIO;
    if (ready !== commitReadyRef.current) {
      // One tick each way over the commit threshold, not per frame of drag.
      commitReadyRef.current = ready;
      setCommitReady(ready);
      haptic("selection");
    }
  };

  const finishGesture = (event: TouchEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.locked !== "horizontal") return;

    event.stopPropagation();
    suppressClickUntil.current = Date.now() + 380;
    setDragging(false);

    const rowWidth = wrapRef.current?.getBoundingClientRect().width || 340;
    const absX = Math.abs(g.currentX);
    const shouldFullDelete = absX >= Math.max(168, rowWidth * FULL_DELETE_RATIO);

    if (shouldFullDelete) {
      triggerRemove();
      return;
    }

    const shouldOpen = absX >= OPEN_THRESHOLD && (g.vx < 0.45 || absX >= REVEAL_WIDTH);
    commitReadyRef.current = false;
    setCommitReady(false);
    setSettling(true);
    moveRow(shouldOpen ? -REVEAL_WIDTH : 0);
    settleReveal(shouldOpen ? -REVEAL_WIDTH : 0);
    onOpenChange(shouldOpen);
    window.setTimeout(() => setSettling(false), 300);
  };

  const onForegroundClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (suppressClickUntil.current > Date.now()) {
      suppressClickUntil.current = 0;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (isOpen) {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
    }
  };

  const motionClass = `mike-food-swipe-motion${removing && !reduced ? " is-collapsing" : ""}${entering && !removing && !reduced ? " is-entering" : ""}`;

  return (
    <div className={motionClass} onTransitionEnd={onMotionTransitionEnd}>
      <div className="mike-food-swipe-motion-inner">
        {ruleAbove ? <hr className="mike-rule" /> : null}
        <div
          ref={wrapRef}
          className={`mike-food-swipe${dragging ? " is-dragging" : ""}${settling ? " is-settling" : ""}${isOpen ? " is-open" : ""}${commitReady ? " is-commit" : ""}${removing ? " is-removing" : ""}`}
          data-testid={`diary-swipe-row-${entryId}`}
          data-swipe-open={isOpen ? "true" : undefined}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={finishGesture}
          onTouchCancel={finishGesture}
        >
          <div ref={trayRef} className="mike-food-swipe-tray" aria-hidden={!isOpen}>
            <button
              type="button"
              ref={deleteRef}
              className="mike-food-swipe-delete"
              data-testid={`diary-delete-${entryId}`}
              aria-label={t("Delete {name}", { name: entryName })}
              tabIndex={tabHidden || !isOpen ? -1 : 0}
              onClick={(event) => {
                event.stopPropagation();
                triggerRemove();
              }}
            >
              <Icon name="trash" size={20} />
              <span>{t("Delete")}</span>
            </button>
          </div>
          <div
            ref={fgRef}
            className="mike-food-swipe-fg"
            onClickCapture={onForegroundClickCapture}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
