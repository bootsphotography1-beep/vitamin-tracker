import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { trackEvent } from "../lib/analytics";
import { haptic } from "../lib/haptics";
import {
  isTodayLayoutDefault,
  reorderVisibleTodaySections,
  resetTodayLayout,
  saveTodayLayout,
  sectionDef,
  setTodaySectionVisible,
  visibleTodaySections,
  type TodayLayout,
  type TodaySectionId,
} from "../lib/todayLayout";
import { useReducedMotion } from "./motion/useReducedMotion";
import { usePresence } from "./motion/usePresence";
import { Icon } from "./ui/Icon";
import "../styles/today-layout.css";

/** Today's edit mode (owner 2026-12-08: like the iPhone home screen's edit
 *  mode, not a page that slides in). Sections wiggle in place; the "−" badge
 *  removes one, touch-and-hold (or press and drag with a mouse) moves one, "+"
 *  adds a hidden one back, and ✓ finishes. Every change saves at once.
 *
 *  Without a pointer: each section also has Move up / Move down buttons that
 *  appear on keyboard focus, and Escape finishes. */

const HOLD_MS = 220;
const HOLD_SLOP_PX = 8;
const MOUSE_SLOP_PX = 4;
const EDGE_PX = 36;
const EDGE_BOTTOM_PX = 130;
const REMOVE_MS = 180;

function track(section: string, action: string) {
  trackEvent("today_layout_changed", { section, action });
}

// ---------- the top bar: + and ✓ ----------

export function TodayEditBar({ layout, onDone }: { readonly layout: TodayLayout; readonly onDone: () => void }) {
  const [addOpen, setAddOpen] = useState(false);
  const hidden = layout.hidden;
  const addRef = useRef<HTMLButtonElement>(null);
  // The menu stays mounted through its exit and scales out of (and back into) the + pill.
  const addMenu = usePresence<HTMLDivElement>(addOpen);

  useEffect(() => {
    if (!addOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setAddOpen(false);
        addRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [addOpen]);

  const add = (id: TodaySectionId) => {
    saveTodayLayout(setTodaySectionVisible(layout, id, true));
    haptic("light");
    track(id, "show");
    setAddOpen(false);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-edit-frame="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  };

  return (
    <div className="tle-bar" data-testid="today-edit-bar">
      <div className="tle-bar-slot">
        <button
          ref={addRef}
          type="button"
          className="tle-pill"
          aria-label="Add a section"
          aria-expanded={addOpen}
          aria-haspopup="true"
          data-testid="today-edit-add"
          onClick={() => setAddOpen((o) => !o)}
        >
          <Icon name="plus" size={20} />
        </button>
        {addMenu.mounted ? (
          <>
            <div className="tle-pop-scrim mike-pop-scrim" data-state={addMenu.phase} aria-hidden="true" onClick={() => setAddOpen(false)} />
            <div
              ref={addMenu.panelRef}
              className="tle-pop mike-pop"
              data-state={addMenu.phase}
              role="menu"
              aria-label="Add to Today"
              aria-hidden={addOpen ? undefined : true}
              data-testid={addOpen ? "today-edit-add-menu" : undefined}
            >
              {hidden.length === 0 ? (
                <p className="tle-pop-empty">Everything is already on Today.</p>
              ) : (
                hidden.map((id) => (
                  <button key={id} type="button" role="menuitem" className="tle-pop-item" onClick={() => add(id)} data-testid={`today-edit-add-${id}`}>
                    <span className="tle-pop-plus" aria-hidden="true"><Icon name="plus" size={16} /></span>
                    <span className="tle-pop-text">
                      <strong>{sectionDef(id).label}</strong>
                      <span>{sectionDef(id).detail}</span>
                    </span>
                  </button>
                ))
              )}
              <button
                type="button"
                role="menuitem"
                className="tle-pop-reset"
                disabled={isTodayLayoutDefault(layout)}
                onClick={() => {
                  resetTodayLayout();
                  haptic("light");
                  track("all", "reset");
                  setAddOpen(false);
                }}
              >
                Reset to default
              </button>
            </div>
          </>
        ) : null}
      </div>
      <p className="tle-bar-hint" aria-hidden="true">Hold to move · − to remove</p>
      <button type="button" className="tle-pill" aria-label="Done editing Today" data-testid="today-edit-done" onClick={onDone}>
        <Icon name="check" size={20} />
      </button>
    </div>
  );
}

// ---------- the wiggling sections ----------

interface DragState {
  id: TodaySectionId;
  pointerId: number;
  pointerType: string;
  startY: number;
  lastY: number;
  scrollStart: number;
  active: boolean;
  timer: number;
  /** Frame tops (in scroll-content px) and heights, in shown order, at drag start. */
  tops: number[];
  heights: number[];
  from: number;
  to: number;
  raf: number;
}

function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  return el?.closest<HTMLElement>(".scroll-viewport") ?? null;
}

export function TodayEditSections({ layout, render, onDone }: {
  readonly layout: TodayLayout;
  readonly render: (id: TodaySectionId) => ReactNode;
  readonly onDone: () => void;
}) {
  const reduced = useReducedMotion();
  const ids = visibleTodaySections(layout);
  const frames = useRef(new Map<TodaySectionId, HTMLDivElement>());
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const clearAfterCommit = useRef(false);
  const [dragging, setDragging] = useState<TodaySectionId | null>(null);
  const [removing, setRemoving] = useState<TodaySectionId | null>(null);
  const [announce, setAnnounce] = useState("");

  // Escape finishes, as ✓ does.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  // While a section is being dragged, the page must not scroll under the finger.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, []);

  const order = ids.join(",");
  // After a drop, the new order renders first and only then do the shifts come
  // off, so nothing jumps back to its old place for a frame.
  useLayoutEffect(() => {
    if (!clearAfterCommit.current) return;
    clearAfterCommit.current = false;
    frames.current.forEach((el) => {
      el.style.transition = "none";
      el.style.transform = "";
      void el.offsetHeight;
      el.style.transition = "";
    });
  }, [order]);

  const applyShifts = useCallback((d: DragState) => {
    const scroller = scrollerOf(listRef.current);
    const scrollNow = scroller?.scrollTop ?? 0;
    const dy = d.lastY + scrollNow - (d.startY + d.scrollStart);
    const centre = d.tops[d.from] + d.heights[d.from] / 2 + dy;
    let to = 0;
    for (let i = 0; i < ids.length; i += 1) {
      if (i === d.from) continue;
      if (d.tops[i] + d.heights[i] / 2 < centre) to += 1;
    }
    const gap = ids.length > 1
      ? (d.from + 1 < ids.length ? d.tops[d.from + 1] - (d.tops[d.from] + d.heights[d.from]) : d.tops[d.from] - (d.tops[d.from - 1] + d.heights[d.from - 1]))
      : 0;
    const shift = d.heights[d.from] + Math.max(0, gap);
    ids.forEach((id, i) => {
      const el = frames.current.get(id);
      if (!el) return;
      if (i === d.from) {
        el.style.transform = `translate3d(0, ${dy}px, 0) scale(1.02)`;
        return;
      }
      let y = 0;
      if (d.from < to && i > d.from && i <= to) y = -shift;
      if (d.from > to && i >= to && i < d.from) y = shift;
      el.style.transform = y ? `translate3d(0, ${y}px, 0)` : "";
    });
    if (to !== d.to) {
      d.to = to;
      haptic("selection");
    }
  }, [ids]);

  const autoScroll = useCallback(() => {
    const d = drag.current;
    if (!d || !d.active) return;
    const scroller = scrollerOf(listRef.current);
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      // The top zone starts under the sticky edit bar (and the header above it),
      // not at the scroller's own edge, which sits behind them.
      const bar = document.querySelector<HTMLElement>(".tle-bar")?.getBoundingClientRect();
      const topEdge = Math.max(box.top, bar ? bar.bottom : box.top);
      let step = 0;
      if (d.lastY < topEdge + EDGE_PX) step = -Math.ceil((topEdge + EDGE_PX - d.lastY) / 6);
      else if (d.lastY > box.bottom - EDGE_BOTTOM_PX) step = Math.ceil((d.lastY - (box.bottom - EDGE_BOTTOM_PX)) / 6);
      if (step) {
        scroller.scrollTop += step;
        applyShifts(d);
      }
    }
    d.raf = requestAnimationFrame(autoScroll);
  }, [applyShifts]);

  const beginDrag = (d: DragState) => {
    const scroller = scrollerOf(listRef.current);
    const scrollTop = scroller?.scrollTop ?? 0;
    d.tops = ids.map((id) => (frames.current.get(id)?.getBoundingClientRect().top ?? 0) + scrollTop);
    d.heights = ids.map((id) => frames.current.get(id)?.getBoundingClientRect().height ?? 0);
    d.scrollStart = scrollTop;
    d.active = true;
    d.to = d.from;
    setDragging(d.id);
    haptic("medium");
    applyShifts(d);
    d.raf = requestAnimationFrame(autoScroll);
  };

  const endDrag = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    window.clearTimeout(d.timer);
    cancelAnimationFrame(d.raf);
    if (!d.active) return;
    setDragging(null);
    if (commit && d.to !== d.from) {
      const next = [...ids];
      next.splice(d.from, 1);
      next.splice(d.to, 0, d.id);
      clearAfterCommit.current = true;
      saveTodayLayout(reorderVisibleTodaySections(layout, next));
      track(d.id, "move");
      setAnnounce(`${sectionDef(d.id).label} moved to position ${d.to + 1} of ${ids.length}.`);
    } else {
      frames.current.forEach((el) => {
        el.style.transform = "";
      });
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>, id: TodaySectionId) => {
    if ((e.target as HTMLElement).closest("button") || drag.current || removing) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const d: DragState = {
      id, pointerId: e.pointerId, pointerType: e.pointerType, startY: e.clientY, lastY: e.clientY,
      scrollStart: scrollerOf(listRef.current)?.scrollTop ?? 0, active: false, timer: 0,
      tops: [], heights: [], from: ids.indexOf(id), to: ids.indexOf(id), raf: 0,
    };
    drag.current = d;
    if (e.pointerType !== "mouse") {
      d.timer = window.setTimeout(() => {
        if (drag.current === d) beginDrag(d);
      }, HOLD_MS);
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* optional */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    d.lastY = e.clientY;
    const moved = Math.abs(e.clientY - d.startY);
    if (!d.active) {
      if (d.pointerType === "mouse") {
        if (moved > MOUSE_SLOP_PX) beginDrag(d);
      } else if (moved > HOLD_SLOP_PX) {
        // A swipe before the hold finished is a scroll, not a drag.
        endDrag(false);
      }
      return;
    }
    applyShifts(d);
  };

  const remove = (id: TodaySectionId) => {
    if (sectionDef(id).required) return;
    haptic("light");
    track(id, "hide");
    setAnnounce(`${sectionDef(id).label} removed from Today. Use Add to bring it back.`);
    const commit = () => {
      setRemoving(null);
      saveTodayLayout(setTodaySectionVisible(layout, id, false));
    };
    if (reduced) {
      commit();
      return;
    }
    setRemoving(id);
    window.setTimeout(commit, REMOVE_MS);
  };

  const moveBy = (id: TodaySectionId, delta: -1 | 1) => {
    const from = ids.indexOf(id);
    const to = from + delta;
    if (to < 0 || to >= ids.length) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    saveTodayLayout(reorderVisibleTodaySections(layout, next));
    track(id, delta < 0 ? "up" : "down");
    setAnnounce(`${sectionDef(id).label} moved to position ${to + 1} of ${ids.length}.`);
    requestAnimationFrame(() => {
      const want = document.querySelector<HTMLButtonElement>(`[data-edit-move="${id}:${delta}"]:not(:disabled)`)
        ?? document.querySelector<HTMLButtonElement>(`[data-edit-move="${id}:${-delta}"]`);
      want?.focus({ preventScroll: true });
    });
  };

  return (
    <div ref={listRef} className={`tle-sections${dragging ? " is-dragging" : ""}${reduced ? " is-still" : ""}`} data-testid="today-edit-sections">
      {ids.map((id, index) => {
        const def = sectionDef(id);
        return (
          <div
            key={id}
            ref={(el) => {
              if (el) frames.current.set(id, el);
              else frames.current.delete(id);
            }}
            className={`tle-frame${dragging === id ? " is-lifted" : ""}${removing === id ? " is-removing" : ""}`}
            style={{ animationDelay: `${(index % 3) * -90}ms` }}
            role="group"
            aria-label={`${def.label}, editing`}
            data-edit-frame={id}
            data-testid={`today-edit-frame-${id}`}
            onPointerDown={(e) => onPointerDown(e, id)}
            onPointerMove={onPointerMove}
            onPointerUp={() => endDrag(true)}
            onPointerCancel={() => endDrag(false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div
              className="tle-frame-body"
              aria-hidden="true"
              ref={(el) => {
                // The section is a picture while editing: no taps, no focus.
                if (el) el.setAttribute("inert", "");
              }}
            >
              {render(id)}
            </div>
            <span className="tle-frame-name" aria-hidden="true">{def.label}</span>
            {def.required ? null : (
              <button
                type="button"
                className="tle-remove"
                aria-label={`Remove ${def.label}`}
                data-testid={`today-edit-remove-${id}`}
                onClick={() => remove(id)}
              >
                <Icon name="minus" size={16} />
              </button>
            )}
            <span className="tle-keys">
              <button type="button" className="tle-key" data-edit-move={`${id}:-1`} disabled={index === 0} onClick={() => moveBy(id, -1)}>
                Move {def.label} up
              </button>
              <button type="button" className="tle-key" data-edit-move={`${id}:1`} disabled={index === ids.length - 1} onClick={() => moveBy(id, 1)}>
                Move {def.label} down
              </button>
            </span>
          </div>
        );
      })}
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>
    </div>
  );
}
