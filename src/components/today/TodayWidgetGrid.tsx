/** Today's widget grid (Pass 2). Full-width widgets and two-up squares on one
 *  masonry grid, in the person's order.
 *
 *  Edit mode (long-press anywhere on Today, or Edit): every widget that can
 *  leave wears a small red "−" at its top-left. Tapping it shrinks and fades
 *  the widget out while the rest reflow on a spring; Undo (or Add widget) puts
 *  it back. Hold a widget and drag it to move it: the others slide out of the
 *  way as it passes and it settles into its slot on release.
 *
 *  Motion: every reflow is FLIP (measure, invert, play) on transform only, so
 *  the iOS WebView composites it. Springs come from spring.ts. Reduced motion
 *  keeps the order changes and drops the travel. */

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { haptic } from "../../lib/haptics";
import { springCss } from "../../lib/spring";
import { trackEvent } from "../../lib/analytics";
import {
  visibleWidgets,
  widgetDef,
  widgetSize,
  type TodayWidgetLayout,
  type WidgetId,
  type WidgetSize,
} from "../../lib/todayWidgets";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";

/** A sibling making room, or a widget closing a gap: quick, barely any overshoot. */
const REFLOW_SPRING = springCss(0.42, 0.82);
/** The dropped widget settling into its slot. */
const SETTLE_SPRING = springCss(0.36, 0.78);
/** A widget arriving from Add widget or Undo. */
const ENTER_SPRING = springCss(0.5, 0.8);

const HOLD_MS = 180;
const HOLD_SLOP_PX = 8;
const MOUSE_SLOP_PX = 4;
/** How deep the auto-scroll band reaches in from the visible top and bottom edges. */
export const AUTO_SCROLL_BAND_PX = 96;
/** Top speed, reached with the finger at (or past) the very edge. */
export const AUTO_SCROLL_MAX_PX_PER_S = 1100;
/** Removal: the shrink and fade, before the others close the gap. */
export const WIDGET_REMOVE_MS = 200;

/** Widgets that are already their own card (or list of cards) on Today: the
 *  grid adds no surface of its own around them. */
const FRAMELESS: ReadonlySet<WidgetId> = new Set(["week", "summary", "meals", "daySummary", "glucose"]);

/** Layout events carry a widget id and an action, never a value. */
export function trackWidget(id: WidgetId | "all", action: "add" | "remove" | "move" | "resize" | "undo" | "reset" | "edit_open"): void {
  trackEvent("today_layout_changed", { section: id, action });
}

interface Rect { x: number; y: number; w: number; h: number }

/** Web Animations where the engine has them (tests and old engines just skip the motion). */
function play(el: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  if (typeof el.animate !== "function") return;
  el.getAnimations?.().forEach((a) => a.cancel());
  el.animate(keyframes, options);
}

interface DragState {
  id: WidgetId;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  /** Pointer offset inside the widget at the lift, in grid px. */
  grabX: number;
  grabY: number;
  active: boolean;
  timer: number;
  raf: number;
  moved: boolean;
  /** Last auto-scroll frame time, and the sub-pixel scroll not yet applied. */
  scrollAt: number;
  scrollCarry: number;
}

/** The part of the scroller the person can actually see: under the app header, above the edit bar or dock. */
export function visibleScrollBand(scroller: HTMLElement): { top: number; bottom: number } {
  const box = scroller.getBoundingClientRect();
  let top = box.top;
  let bottom = box.bottom;
  const header = document.querySelector<HTMLElement>(".app-header");
  if (header) {
    const h = header.getBoundingClientRect();
    if (h.height > 0 && h.bottom > top && h.top <= top + 1) top = h.bottom;
  }
  const bar = document.querySelector<HTMLElement>('.tw-edit-bar[data-state="open"]');
  if (bar) {
    const b = bar.getBoundingClientRect();
    if (b.height > 0 && b.top < bottom) bottom = b.top;
  }
  return { top, bottom: Math.max(top + 1, bottom) };
}

/** Auto-scroll speed (px/s, signed) for a finger at `y`: zero outside the edge bands, easing up as it nears an edge. */
export function autoScrollVelocity(y: number, band: { top: number; bottom: number }, size = AUTO_SCROLL_BAND_PX, max = AUTO_SCROLL_MAX_PX_PER_S): number {
  const reach = Math.min(size, (band.bottom - band.top) / 3);
  if (reach <= 0) return 0;
  const intoTop = band.top + reach - y;
  const intoBottom = y - (band.bottom - reach);
  const depth = intoTop > 0 ? intoTop : intoBottom > 0 ? intoBottom : 0;
  if (depth <= 0) return 0;
  const t = Math.min(1, depth / reach);
  // Ease in: a gentle start just inside the band, full speed at the edge.
  const speed = max * t * t;
  return intoTop > 0 ? -speed : speed;
}

function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  return el?.closest<HTMLElement>(".scroll-viewport") ?? null;
}

export interface TodayWidgetGridProps {
  readonly layout: TodayWidgetLayout;
  readonly editing: boolean;
  readonly render: (id: WidgetId, size: WidgetSize) => ReactNode;
  /** Removes a widget (after its exit animation). */
  readonly onRemove: (id: WidgetId, index: number) => void;
  /** Commits a new order of the shown widgets. */
  readonly onReorder: (order: WidgetId[], moved: WidgetId) => void;
  /** The widget just added (Add widget or Undo): it plays its entrance. */
  readonly arriving?: WidgetId | null;
  /** Cards that are not widgets (resume, get started, the premium banner), shown full width after the first widget. */
  readonly leadAfterFirst?: ReactNode;
}

export function TodayWidgetGrid({ layout, editing, render, onRemove, onReorder, arriving = null, leadAfterFirst = null }: TodayWidgetGridProps) {
  const t = useT();
  const reduced = useReducedMotion();
  const saved = visibleWidgets(layout);
  const [dragOrder, setDragOrder] = useState<WidgetId[] | null>(null);
  const order = dragOrder ?? saved;
  const [dragging, setDragging] = useState<WidgetId | null>(null);
  const [removing, setRemoving] = useState<WidgetId | null>(null);
  const [announce, setAnnounce] = useState("");
  const gridRef = useRef<HTMLDivElement>(null);
  const cells = useRef(new Map<WidgetId, HTMLDivElement>());
  const rects = useRef(new Map<WidgetId, Rect>());
  const drag = useRef<DragState | null>(null);
  const removeTimer = useRef<number | undefined>(undefined);
  const orderRef = useRef(order);
  orderRef.current = order;
  /** Where each widget is on screen right before an order change, mid-animation
   *  included, so an interrupted slide carries on from where it is. */
  const visualBefore = useRef<Map<WidgetId, Rect> | null>(null);
  const snapshot = useCallback(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const box = grid.getBoundingClientRect();
    const next = new Map<WidgetId, Rect>();
    cells.current.forEach((el, id) => {
      const r = el.getBoundingClientRect();
      next.set(id, { x: r.left - box.left, y: r.top - box.top, w: el.offsetWidth, h: el.offsetHeight });
    });
    visualBefore.current = next;
  }, []);

  /** Where each widget sits in the grid, ignoring transforms (offsets don't see them). */
  const measure = useCallback((): Map<WidgetId, Rect> => {
    const next = new Map<WidgetId, Rect>();
    cells.current.forEach((el, id) => {
      next.set(id, { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    });
    return next;
  }, []);

  /** Keeps the lifted widget under the finger, wherever its slot now is. */
  const placeDragged = useCallback(() => {
    const d = drag.current;
    const grid = gridRef.current;
    if (!d || !d.active || !grid) return;
    const el = cells.current.get(d.id);
    const slot = rects.current.get(d.id);
    if (!el || !slot) return;
    const box = grid.getBoundingClientRect();
    const x = d.lastX - box.left - d.grabX - slot.x;
    const y = d.lastY - box.top - d.grabY - slot.y;
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.04)`;
  }, []);

  // FLIP: after every order or size change, each widget that moved plays from
  // where it was to where it is. New ones (Add widget, Undo) grow in.
  const sizeKey = order.map((id) => `${id}:${widgetSize(layout, id)}`).join(",");
  useLayoutEffect(() => {
    const before = visualBefore.current ?? rects.current;
    visualBefore.current = null;
    const after = measure();
    rects.current = after;
    if (reduced) {
      placeDragged();
      return;
    }
    after.forEach((now, id) => {
      const el = cells.current.get(id);
      if (!el || id === drag.current?.id) return;
      const was = before.get(id);
      if (!was) {
        if (before.size > 0 || id === arriving) {
          play(
            el,
            [{ transform: "scale(0.86)", opacity: 0 }, { transform: "none", opacity: 1 }],
            { duration: ENTER_SPRING.durationMs, easing: ENTER_SPRING.easing },
          );
        }
        return;
      }
      const dx = was.x - now.x;
      const dy = was.y - now.y;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      play(
        el,
        [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: "none" }],
        { duration: REFLOW_SPRING.durationMs, easing: REFLOW_SPRING.easing },
      );
    });
    placeDragged();
  }, [sizeKey, measure, reduced, placeDragged, arriving]);

  // Widgets that change height on their own (a meal opening) move the ones
  // below: keep the slot map fresh so a drag measures the page as it is.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      if (!drag.current?.active) rects.current = measure();
    });
    ro.observe(grid);
    return () => ro.disconnect();
  }, [measure]);

  // While a widget is lifted the page must not scroll under the finger.
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return undefined;
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, []);

  // Leaving Today mid-drag or mid-remove: no stray timers or frame loops.
  useEffect(() => () => {
    const d = drag.current;
    drag.current = null;
    if (d) {
      window.clearTimeout(d.timer);
      cancelAnimationFrame(d.raf);
    }
    window.clearTimeout(removeTimer.current);
  }, []);

  // Leaving edit mode mid-drag drops the widget where it is.
  useEffect(() => {
    if (!editing && drag.current) endDrag(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  /** The slot under the pointer: the widget there, when the pointer is well inside it. */
  const retarget = useCallback(() => {
    const d = drag.current;
    const grid = gridRef.current;
    if (!d || !d.active || !grid) return;
    const box = grid.getBoundingClientRect();
    const px = d.lastX - box.left;
    const py = d.lastY - box.top;
    const current = orderRef.current;
    const from = current.indexOf(d.id);
    let to = -1;
    for (let i = 0; i < current.length; i += 1) {
      const id = current[i];
      if (id === d.id) continue;
      const r = rects.current.get(id);
      if (!r) continue;
      // The middle 70%: brushing an edge never swaps.
      const insetX = r.w * 0.15;
      const insetY = Math.min(r.h * 0.15, 40);
      if (px >= r.x + insetX && px <= r.x + r.w - insetX && py >= r.y + insetY && py <= r.y + r.h - insetY) {
        to = i;
        break;
      }
    }
    if (to < 0 || to === from) return;
    const next = [...current];
    next.splice(from, 1);
    next.splice(to, 0, d.id);
    haptic("selection");
    snapshot();
    setDragOrder(next);
  }, [snapshot]);

  /* Build 158: holding a lifted widget near the top or bottom of what is visible scrolls Today
   * smoothly, so a widget can travel the whole page. Time based (the same speed at 60 and 120 Hz),
   * eased in from the band's inner edge, with sub-pixel carry so slow speeds never stutter. */
  const autoScroll = useCallback((time?: number) => {
    const d = drag.current;
    if (!d || !d.active) return;
    const scroller = scrollerOf(gridRef.current);
    const now = typeof time === "number" ? time : performance.now();
    const dt = d.scrollAt ? Math.min(48, Math.max(0, now - d.scrollAt)) : 0;
    d.scrollAt = now;
    if (scroller && dt > 0) {
      const velocity = autoScrollVelocity(d.lastY, visibleScrollBand(scroller));
      if (velocity === 0) {
        d.scrollCarry = 0;
      } else {
        const exact = d.scrollCarry + (velocity * dt) / 1000;
        const whole = exact < 0 ? Math.ceil(exact) : Math.floor(exact);
        d.scrollCarry = exact - whole;
        if (whole !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop = before + whole;
          if (scroller.scrollTop !== before) {
            placeDragged();
            retarget();
          } else {
            d.scrollCarry = 0;
          }
        }
      }
    }
    d.raf = requestAnimationFrame(autoScroll);
  }, [placeDragged, retarget]);

  const beginDrag = (d: DragState) => {
    const grid = gridRef.current;
    const slot = rects.current.get(d.id) ?? measure().get(d.id);
    if (!grid || !slot) return;
    const box = grid.getBoundingClientRect();
    d.grabX = d.startX - box.left - slot.x;
    d.grabY = d.startY - box.top - slot.y;
    d.active = true;
    setDragging(d.id);
    setDragOrder([...orderRef.current]);
    haptic("medium");
    placeDragged();
    d.raf = requestAnimationFrame(autoScroll);
  };

  function endDrag(commit: boolean) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    window.clearTimeout(d.timer);
    cancelAnimationFrame(d.raf);
    if (!d.active) return;
    const el = cells.current.get(d.id);
    const final = orderRef.current;
    const changed = final.join() !== saved.join();
    // Settle from under the finger into the slot.
    if (el) {
      const from = el.style.transform;
      el.style.transform = "";
      if (!reduced && from) {
        play(el, [{ transform: from }, { transform: "none" }], { duration: SETTLE_SPRING.durationMs, easing: SETTLE_SPRING.easing });
      }
    }
    setDragging(null);
    setDragOrder(null);
    haptic("light");
    if (commit && changed) {
      onReorder(final, d.id);
      setAnnounce(t("{label} moved to position {pos} of {total}.", { label: t(widgetDef(d.id).label), pos: final.indexOf(d.id) + 1, total: final.length }));
    }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>, id: WidgetId) => {
    if (!editing || drag.current || removing) return;
    if ((e.target as HTMLElement).closest(".tw-remove, .tw-key")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const d: DragState = {
      id, pointerId: e.pointerId, pointerType: e.pointerType,
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
      grabX: 0, grabY: 0, active: false, timer: 0, raf: 0, moved: false, scrollAt: 0, scrollCarry: 0,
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
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    const moved = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (!d.active) {
      if (d.pointerType === "mouse") {
        if (moved > MOUSE_SLOP_PX) beginDrag(d);
      } else if (moved > HOLD_SLOP_PX) {
        // A swipe before the hold finished is a scroll, not a drag.
        endDrag(false);
      }
      return;
    }
    placeDragged();
    retarget();
  };

  const remove = (id: WidgetId) => {
    if (removing) return;
    haptic("light");
    const index = saved.indexOf(id);
    // Keyboard and VoiceOver: focus sits on this minus and is about to leave with it.
    const hadFocus = Boolean(cells.current.get(id)?.contains(document.activeElement));
    if (reduced) {
      onRemove(id, index);
      focusAfterRemove(id, index, hadFocus);
      return;
    }
    setRemoving(id);
    removeTimer.current = window.setTimeout(() => {
      snapshot();
      setRemoving(null);
      onRemove(id, index);
      focusAfterRemove(id, index, hadFocus);
    }, WIDGET_REMOVE_MS);
  };

  /** The focused minus left with its widget: hand focus to the next one (or Add widget) and say what happened. */
  const focusAfterRemove = (id: WidgetId, index: number, hadFocus: boolean) => {
    setAnnounce(t("{label} removed.", { label: t(widgetDef(id).label) }));
    if (!hadFocus) return;
    // The nearest widget after it, else before it, else Add widget.
    const others = saved.filter((w) => w !== id);
    const candidates = [...others.slice(index), ...others.slice(0, index).reverse()];
    requestAnimationFrame(() => {
      const next = candidates
        .map((w) => gridRef.current?.querySelector<HTMLButtonElement>(`[data-widget="${w}"] .tw-remove`))
        .find(Boolean) ?? document.querySelector<HTMLButtonElement>('[data-testid="today-edit-add"]');
      next?.focus({ preventScroll: true });
    });
  };

  const moveBy = (id: WidgetId, delta: -1 | 1) => {
    const from = saved.indexOf(id);
    const to = from + delta;
    if (to < 0 || to >= saved.length) return;
    const next = [...saved];
    next.splice(from, 1);
    next.splice(to, 0, id);
    haptic("selection");
    snapshot();
    onReorder(next, id);
    setAnnounce(t("{label} moved to position {pos} of {total}.", { label: t(widgetDef(id).label), pos: to + 1, total: next.length }));
    requestAnimationFrame(() => {
      const want = document.querySelector<HTMLButtonElement>(`[data-widget-move="${id}:${delta}"]:not(:disabled)`)
        ?? document.querySelector<HTMLButtonElement>(`[data-widget-move="${id}:${-delta}"]`);
      want?.focus({ preventScroll: true });
    });
  };

  return (
    <div
      ref={gridRef}
      className={`tw-grid${editing ? " is-editing" : ""}${dragging ? " is-dragging" : ""}${reduced ? " is-still" : ""}`}
      data-testid="today-widget-grid"
      data-editing={editing ? "true" : undefined}
    >
      {order.map((id, index) => {
        const def = widgetDef(id);
        const size = widgetSize(layout, id);
        return (
          <Fragment key={id}>
          {index === 1 && leadAfterFirst ? <div className="tw-lead">{leadAfterFirst}</div> : null}
          <div
            ref={(el) => {
              if (el) cells.current.set(id, el);
              else cells.current.delete(id);
            }}
            className={`tw-cell${dragging === id ? " is-lifted" : ""}${removing === id ? " is-removing" : ""}`}
            data-widget={id}
            data-size={size}
            data-frameless={FRAMELESS.has(id) ? "true" : undefined}
            data-testid={`widget-${id}`}
            style={editing ? { animationDelay: `${Math.min(index, 8) * 22}ms` } : undefined}
            role={editing ? "group" : undefined}
            aria-label={editing ? t("{label}, editing", { label: t(def.label) }) : undefined}
            onPointerDown={(e) => onPointerDown(e, id)}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => {
              if (e.pointerId === drag.current?.pointerId) endDrag(true);
            }}
            onPointerCancel={(e) => {
              if (e.pointerId === drag.current?.pointerId) endDrag(false);
            }}
            onLostPointerCapture={(e) => {
              if (e.pointerId === drag.current?.pointerId) endDrag(false);
            }}
            onContextMenu={editing ? (e) => e.preventDefault() : undefined}
          >
            <div
              className="tw-body"
              ref={(el) => {
                // While editing a widget is a picture: no taps, no focus.
                if (!el) return;
                if (editing) el.setAttribute("inert", "");
                else el.removeAttribute("inert");
              }}
              aria-hidden={editing ? true : undefined}
            >
              {render(id, size)}
            </div>
            {editing ? (
              <>
                <span className="tw-empty" aria-hidden="true">{t(def.label)}<small>{t("Shows when there is something to show")}</small></span>
                <button
                  type="button"
                  className="tw-remove"
                  aria-label={t("Remove {label}", { label: t(def.label) })}
                  data-testid={`widget-remove-${id}`}
                  onClick={() => remove(id)}
                >
                  <Icon name="minus" size={16} />
                </button>
                <span className="tw-keys">
                  <button type="button" className="tw-key" data-widget-move={`${id}:-1`} disabled={index === 0} onClick={() => moveBy(id, -1)}>
                    {t("Move {label} earlier", { label: t(def.label) })}
                  </button>
                  <button type="button" className="tw-key" data-widget-move={`${id}:1`} disabled={index === order.length - 1} onClick={() => moveBy(id, 1)}>
                    {t("Move {label} later", { label: t(def.label) })}
                  </button>
                </span>
              </>
            ) : null}
          </div>
          </Fragment>
        );
      })}
      <p className="ms-sr-only" role="status" aria-live="polite">{announce}</p>
    </div>
  );
}
