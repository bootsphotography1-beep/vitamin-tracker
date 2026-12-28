import { useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";

const EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
/** Exercises folding into bars and opening again. Matched in logger.css. */
const FOLD_MS = 280;

/** What the eye follows while a row moves: the middle of its title line, or the row's own top. */
function mark(row: HTMLElement) {
  const { top, height } = (row.querySelector(".tr-lift-head") ?? row).getBoundingClientRect();
  return row.querySelector(".tr-lift-head") ? top + height / 2 : top;
}

const isOrder = (animation: Animation) => animation.id === "workout-order";

/** Slide a row in from where it was, on top of any transform it already has. */
function slide(row: HTMLElement, from: number, duration: number) {
  const dy = from - mark(row);
  if (row.isConnected && Math.abs(dy) >= 1) {
    row.animate?.([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
      { id: "workout-order", duration, easing: EASE, composite: "add" });
  }
}

const settling = new WeakMap<HTMLElement, number>();
/** Fold every exercise into one bar, or open them all again. The sets fade while the titles travel. */
export function setFolded(list: HTMLElement, folded: boolean) {
  window.clearTimeout(settling.get(list));
  if (folded) {
    list.dataset.folded = "folding";
    settling.set(list, window.setTimeout(() => { list.dataset.folded = "true"; }, FOLD_MS));
    return;
  }
  delete list.dataset.folded;
  for (const body of list.querySelectorAll<HTMLElement>(".tr-lift-body")) {
    body.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: FOLD_MS, easing: EASE });
  }
}

/** Capture the current visual positions, even halfway through a previous move.
 * React keeps the keyed elements, so we can animate them back from those positions.
 * With an anchor, the list first scrolls to keep that row where it was. */
export function useOrderMotion(reduced: boolean) {
  const before = useRef(new Map<HTMLElement, number>());
  const kept = useRef<{ row: HTMLElement; list: HTMLElement; at: number }>();
  const length = useRef(240);
  useLayoutEffect(() => {
    const positions = before.current, anchor = kept.current;
    if (!positions.size && !anchor) return;
    kept.current = undefined;
    for (const el of positions.keys()) {
      for (const animation of el.getAnimations?.() ?? []) if (isOrder(animation)) animation.cancel();
    }
    if (anchor?.row.isConnected) anchor.list.scrollTop += mark(anchor.row) - anchor.at;
    for (const [el, top] of positions) slide(el, top, length.current);
    positions.clear();
  });
  return (rows: Iterable<HTMLElement>, anchor?: { row: HTMLElement; list: HTMLElement }, duration = 240) => {
    length.current = duration;
    if (anchor) kept.current = { ...anchor, at: mark(anchor.row) };
    if (!reduced) for (const el of rows) before.current.set(el, mark(el));
  };
}

type Group = { id: string; rows: HTMLElement[]; top: number; bottom: number };

/** One slot per exercise or superset. Measure once at pickup, before applying any transforms. */
function measure(rows: HTMLElement[]) {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const id = row.dataset.orderId!;
    const { top, bottom } = row.getBoundingClientRect();
    const group = groups.get(id) ?? { id, rows: [], top, bottom };
    group.rows.push(row);
    group.bottom = bottom;
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function dragTarget(groups: readonly Pick<Group, "top" | "bottom">[], from: number, dy: number) {
  const mid = (i: number) => (groups[i].top + groups[i].bottom) / 2;
  let target = from;
  if (dy < 0) {
    while (target > 0 && groups[from].top + dy < mid(target - 1)) target--;
  } else {
    while (target + 1 < groups.length && groups[from].bottom + dy > mid(target + 1)) target++;
  }
  return target;
}

/** WebKit decides touch-action before a long press can fire. Leave the header scrollable
 * until pickup, then cancel native panning with a non-passive touchmove. Dedicated grips
 * own the drag immediately. Mouse and pen use pointer capture.
 * With `folds`, pickup folds every exercise into a bar around the finger and the drop opens them. */
export function useExerciseDrag(list: RefObject<HTMLElement>, move: (id: string, target: string) => void, folds = false) {
  const reduced = useReducedMotion();
  const capture = useOrderMotion(reduced);
  const [, settle] = useReducer(n => n + 1, 0);
  const latest = useRef({ move, capture, reduced });
  useLayoutEffect(() => { latest.current = { move, capture, reduced }; });
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const rows = () => Array.from(el.querySelectorAll<HTMLElement>("[data-order-id]"));
    let active: { move: (x: number, y: number, event: Event) => void; finish: (commit: boolean) => void;
      pointer?: number; touch?: number } | undefined;
    let suppressClick = false;

    function begin(event: Event, x: number, y: number, touch?: number, pointer?: number) {
      suppressClick = false;
      if (active) { active.finish(false); return; }
      const target = event.target as HTMLElement;
      const handle = target.closest<HTMLElement>("[data-order-hold], [data-order-grip]");
      const id = handle?.closest<HTMLElement>("[data-order-id]")?.dataset.orderId;
      if (!handle || !id || !el || new Set(rows().map(r => r.dataset.orderId)).size < 2) return;
      if (target.closest("button") && !target.closest("button[data-order-hold], button[data-order-grip], .tr-title")) return;
      const scroller = el;
      const initialScroll = scroller.scrollTop;
      const startY = y;
      let frame = 0, timeout = 0;
      let dragging = false;
      let items: HTMLElement[] = [];
      let groups: Group[] = [];
      let from = 0, to = 0, step = 0;
      let folded = false, moved = false;
      // Folded, the whole list is offset so the held bar meets the finger.
      let offset = 0, origin = startY, base = initialScroll, end = Infinity;
      const preview = (first = false) => {
        const source = groups[from];
        const dy = Math.max(groups[0].top - source.top, Math.min(groups.at(-1)!.bottom - source.bottom,
          y - origin + scroller.scrollTop - base));
        for (const row of source.rows) row.style.transform = "translateY(" + (dy + offset) + "px)";
        const next = dragTarget(groups, from, dy);
        if (next === to && !first) return;
        to = next;
        if (!first) haptic("selection");
        groups.forEach((group, i) => {
          if (i === from) return;
          const shift = offset + (i >= to && i < from ? step : i <= to && i > from ? -step : 0);
          for (const row of group.rows) row.style.transform = shift ? "translateY(" + shift + "px)" : "";
        });
      };
      /** Center the bars on the finger, as far as the page has room. A longer list scrolls instead. */
      const gather = () => {
        const { top, bottom } = scroller.getBoundingClientRect();
        // The padding holds the home indicator, the rest timer and 96 px of air. Only the air is free.
        const floor = bottom - Math.max(0, parseFloat(getComputedStyle(scroller).paddingBottom) - 84 || 0);
        const first = groups[0].top, last = groups.at(-1)!.bottom, center = (groups[from].top + groups[from].bottom) / 2;
        base = 0;
        end = Math.max(0, last - floor);
        if (!end) offset = Math.max(top + 8 - first, Math.min(floor - last, y - center));
        else scroller.scrollTop = Math.max(0, Math.min(end, center - y));
        origin = center + offset;
      };
      const edgeScroll = () => {
        frame = 0;
        const { top, bottom } = scroller.getBoundingClientRect();
        const edge = Math.min(48, scroller.clientHeight / 4);
        const speed = Math.min(0, y - top - edge) + Math.max(0, y - bottom + edge);
        if (!speed) return;
        const before = scroller.scrollTop;
        scroller.scrollTop = Math.min(end, before + Math.max(-12, Math.min(12, speed / 4)));
        if (scroller.scrollTop === before) return;
        preview();
        frame = requestAnimationFrame(edgeScroll);
      };
      const finish = (commit: boolean) => {
        active = undefined;
        clearTimeout(timeout);
        cancelAnimationFrame(frame);
        if (pointer != null && handle.hasPointerCapture?.(pointer)) handle.releasePointerCapture(pointer);
        if (!dragging) return;
        latest.current.capture(items, folded ? { row: groups[from].rows[0], list: scroller } : undefined, folded ? FOLD_MS : 240);
        delete scroller.dataset.dragging;
        if (folded) setFolded(scroller, false);
        for (const row of items) {
          row.style.transform = "";
          delete row.dataset.lifted;
        }
        const current = rows();
        if (commit && (moved || !folded) && from !== to && current.length === items.length && current.every((row, i) => row === items[i])) {
          latest.current.move(id, groups[to].id);
        }
        settle();
      };
      const lift = () => {
        if (!handle.isConnected || scroller.scrollTop !== initialScroll) return finish(false);
        items = rows();
        for (const row of items) for (const animation of row.getAnimations?.() ?? []) {
          if (isOrder(animation)) animation.cancel();
        }
        folded = folds && scroller.dataset.folded === undefined;
        const before = folded ? items.map(mark) : [];
        if (folded) {
          (document.activeElement as HTMLElement | null)?.blur?.();
          setFolded(scroller, true);
          scroller.scrollTop = 0;
        }
        groups = measure(items);
        from = to = groups.findIndex(g => g.id === id);
        if (from < 0 || groups.length < 2) {
          if (folded) setFolded(scroller, false);
          return finish(false);
        }
        const gap = Math.max(0, groups[1].top - groups[0].bottom);
        step = groups[from].bottom - groups[from].top + gap;
        if (pointer != null) {
          try { handle.setPointerCapture(pointer); } catch { /* window listeners still track the pointer */ }
        }
        dragging = suppressClick = true;
        if (folded) {
          gather();
          preview(true);
          if (!latest.current.reduced) items.forEach((row, i) => slide(row, before[i], FOLD_MS));
        }
        scroller.dataset.dragging = "true";
        for (const row of groups[from].rows) row.dataset.lifted = "true";
        haptic("medium");
      };
      active = { finish, pointer, touch, move(cx, cy, e) {
        if (!dragging) {
          if (Math.hypot(cx - x, cy - startY) > 8) finish(false);
          return;
        }
        if (e.cancelable) e.preventDefault();
        y = cy;
        moved ||= Math.abs(cy - startY) > 6;
        preview();
        if (!frame) frame = requestAnimationFrame(edgeScroll);
      } };
      if (handle.hasAttribute("data-order-grip")) lift();
      else timeout = window.setTimeout(lift, 320);
    }

    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    el.addEventListener("touchstart", e => {
      if (active?.pointer != null && e.touches.length === 1) return;
      if (e.touches.length !== 1) return active?.finish(false);
      const t = e.touches[0];
      begin(e, t.clientX, t.clientY, t.identifier);
    }, { ...options, passive: true });
    el.addEventListener("touchmove", e => {
      if (active?.touch == null) return;
      const t = e.touches[0];
      if (e.touches.length !== 1 || t.identifier !== active.touch) return active.finish(false);
      active.move(t.clientX, t.clientY, e);
    }, { ...options, passive: false });
    el.addEventListener("touchend", e => {
      if (active?.touch == null) return;
      if (suppressClick && e.cancelable) e.preventDefault();
      active.finish(!e.touches.length);
    }, { ...options, passive: false });
    el.addEventListener("touchcancel", () => active?.finish(false), options);
    el.addEventListener("pointerdown", e => {
      const grip = (e.target as Element).closest("[data-order-grip]");
      if ((grip || e.pointerType !== "touch") && e.isPrimary && e.button === 0) begin(e, e.clientX, e.clientY, undefined, e.pointerId);
    }, options);
    window.addEventListener("pointermove", e => {
      if (e.pointerId === active?.pointer) active.move(e.clientX, e.clientY, e);
    }, options);
    const end = (e: PointerEvent) => { if (e.pointerId === active?.pointer) active.finish(e.type === "pointerup"); };
    window.addEventListener("pointerup", end, options);
    window.addEventListener("pointercancel", end, options);
    el.addEventListener("lostpointercapture", end, options);
    el.addEventListener("click", e => {
      if (!suppressClick || e.detail === 0) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
    }, options);
    el.addEventListener("contextmenu", e => { if (active) e.preventDefault(); }, options);
    window.addEventListener("blur", () => active?.finish(false), options);
    return () => { controller.abort(); active?.finish(false); };
  }, [list, folds]);
}
