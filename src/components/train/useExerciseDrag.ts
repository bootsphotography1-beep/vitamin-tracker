import { useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";

/** Capture the current visual positions, even halfway through a previous move.
 * React keeps the keyed elements, so we can animate them back from those positions. */
export function useOrderMotion(reduced: boolean) {
  const before = useRef(new Map<HTMLElement, number>());
  useLayoutEffect(() => {
    const positions = before.current;
    if (!positions.size) return;
    for (const el of positions.keys()) {
      for (const animation of el.getAnimations?.() ?? []) if (animation.id === "workout-order") animation.cancel();
    }
    for (const [el, top] of positions) {
      const dy = top - el.getBoundingClientRect().top;
      if (el.isConnected && Math.abs(dy) >= 1) {
        el.animate?.([{ transform: `translateY(${dy}px)` }, { transform: "none" }],
          { id: "workout-order", duration: 240, easing: "cubic-bezier(0.65, 0, 0.35, 1)" });
      }
    }
    positions.clear();
  });
  return (rows: Iterable<HTMLElement>) => {
    if (!reduced) for (const el of rows) before.current.set(el, el.getBoundingClientRect().top);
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
 * own the drag immediately. Mouse and pen use pointer capture. */
export function useExerciseDrag(list: RefObject<HTMLElement>, move: (id: string, target: string) => void) {
  const capture = useOrderMotion(useReducedMotion());
  const [, settle] = useReducer(n => n + 1, 0);
  const latest = useRef({ move, capture });
  useLayoutEffect(() => { latest.current = { move, capture }; });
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
      const preview = () => {
        const source = groups[from];
        const dy = Math.max(groups[0].top - source.top, Math.min(groups.at(-1)!.bottom - source.bottom,
          y - startY + scroller.scrollTop - initialScroll));
        for (const row of source.rows) row.style.transform = "translateY(" + dy + "px)";
        const next = dragTarget(groups, from, dy);
        if (next === to) return;
        to = next;
        haptic("selection");
        groups.forEach((group, i) => {
          if (i === from) return;
          const shift = i >= to && i < from ? step : i <= to && i > from ? -step : 0;
          for (const row of group.rows) row.style.transform = shift ? "translateY(" + shift + "px)" : "";
        });
      };
      const edgeScroll = () => {
        frame = 0;
        const { top, bottom } = scroller.getBoundingClientRect();
        const edge = Math.min(48, scroller.clientHeight / 4);
        const speed = Math.min(0, y - top - edge) + Math.max(0, y - bottom + edge);
        if (!speed) return;
        const before = scroller.scrollTop;
        scroller.scrollTop += Math.max(-12, Math.min(12, speed / 4));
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
        latest.current.capture(items);
        delete scroller.dataset.dragging;
        for (const row of items) {
          row.style.transform = "";
          delete row.dataset.lifted;
        }
        const current = rows();
        if (commit && from !== to && current.length === items.length && current.every((row, i) => row === items[i])) {
          latest.current.move(id, groups[to].id);
        }
        settle();
      };
      const lift = () => {
        if (!handle.isConnected || scroller.scrollTop !== initialScroll) return finish(false);
        items = rows();
        for (const row of items) for (const animation of row.getAnimations?.() ?? []) {
          if (animation.id === "workout-order") animation.cancel();
        }
        groups = measure(items);
        from = to = groups.findIndex(g => g.id === id);
        if (from < 0 || groups.length < 2) return finish(false);
        const gap = Math.max(0, groups[1].top - groups[0].bottom);
        step = groups[from].bottom - groups[from].top + gap;
        if (pointer != null) {
          try { handle.setPointerCapture(pointer); } catch { /* window listeners still track the pointer */ }
        }
        dragging = suppressClick = true;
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
  }, [list]);
}
