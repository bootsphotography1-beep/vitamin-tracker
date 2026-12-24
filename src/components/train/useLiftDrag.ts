import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { haptic } from "../../lib/haptics";
import type { Lift } from "../../lib/train/workout";

// Same intent threshold as dragging a meal on Today.
const HOLD_MS = 350;
const SLOP = 8;

interface Hold {
  id: number;
  touch: boolean;
  x: number;
  y: number;
  scrollTop: number;
  timer: number;
  from: number;
}

/** Use the real keyed cards for preview. Only the release changes the draft. */
export function useLiftDrag(scroll: RefObject<HTMLElement>, groups: Lift[][], enabled: boolean,
  capture: (cards: HTMLElement[]) => void, onMove: (id: string, target: string) => void) {
  const suppressUntil = useRef(0);
  const [dragging, setDragging] = useState(false);
  const latest = useRef({ groups, onMove, capture });
  useLayoutEffect(() => { latest.current = { groups, onMove, capture }; });
  // Ticks and set updates keep the drag alive. A structural change invalidates our measurements.
  const order = JSON.stringify(groups.map(group => group.map(l => l.id)));

  useLayoutEffect(() => {
    const list = scroll.current;
    if (!list || !enabled || latest.current.groups.length < 2) return;
    let hold: Hold | undefined;
    let frame = 0;

    const pickUp = () => {
      if (!hold) return;
      const cards = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-lift-id]"));
      const nodes = new Map(cards.map(card => [card.dataset.liftId, card]));
      const items = latest.current.groups.map(group => ({
        id: group[0].id, cards: group.map(l => nodes.get(l.id)!),
      }));
      if (items.some(item => item.cards.some(card => !card))) return;
      const { from, y } = hold;
      const bounds = list.getBoundingClientRect();
      const bottom = Math.min(bounds.bottom, ...Array.from(
        list.parentElement!.querySelectorAll(".tr-glassbar, .tr-keypad[data-open=true]"),
        overlay => overlay.getBoundingClientRect().top,
      ));
      const start = y + list.scrollTop;
      const boxes = items.map(item => {
        const top = item.cards[0].getBoundingClientRect().top;
        const end = item.cards.at(-1)!.getBoundingClientRect().bottom;
        return { top, end, mid: (top + end) / 2 };
      });
      const source = boxes[from];
      const height = source.end - source.top;
      let target = from;
      let finger = y;
      let lastFrame = 0;
      for (const card of items[from].cards) card.dataset.lifted = "true";
      setDragging(true);
      haptic("medium");

      const paint = () => {
        const dy = finger + list.scrollTop - start;
        const bounded = Math.max(boxes[0].top - source.top, Math.min(boxes.at(-1)!.end - source.end, dy));
        const offset = bounded + (dy - bounded) * .2;
        for (const card of items[from].cards) card.style.transform = `translateY(${offset}px)`;
        let next = from;
        if (dy > 0) {
          while (next + 1 < items.length && source.end + dy > boxes[next + 1].mid) next++;
        } else {
          while (next > 0 && source.top + dy < boxes[next - 1].mid) next--;
        }
        if (next === target) return;
        target = next;
        haptic("selection");
        items.forEach((item, i) => {
          if (i === from) return;
          const shift = i >= target && i < from ? height : i <= target && i > from ? -height : 0;
          for (const card of item.cards) card.style.transform = shift ? `translateY(${shift}px)` : "";
        });
      };

      const edgeScroll = (now: number) => {
        frame = 0;
        const edge = 56;
        const speed = Math.min(0, finger - bounds.top - edge) + Math.max(0, finger - bottom + edge);
        if (!speed) return;
        const before = list.scrollTop;
        // Avoid rounding a short frame to zero at high refresh rates.
        const step = Math.min(1, Math.abs(speed) / edge) * Math.min(32, now - lastFrame) * .75;
        list.scrollTop += Math.sign(speed) * Math.max(1, step);
        lastFrame = now;
        if (before !== list.scrollTop) {
          paint();
          frame = requestAnimationFrame(edgeScroll);
        }
      };
      drag = {
        move(clientY: number) {
          finger = clientY;
          paint();
          if (!frame) frame = requestAnimationFrame(edgeScroll);
        },
        finish(commit: boolean, cleanup: boolean) {
          cancelAnimationFrame(frame);
          frame = 0;
          if (!cleanup) latest.current.capture(cards);
          for (const card of cards) {
            delete card.dataset.lifted;
            card.style.transform = "";
          }
          setDragging(false);
          if (commit && from !== target) latest.current.onMove(items[from].id, items[target].id);
        },
      };
    };

    let drag: { move(y: number): void; finish(commit: boolean, cleanup: boolean): void } | undefined;
    const end = (commit = false, cleanup = false) => {
      if (!hold) return;
      clearTimeout(hold.timer);
      hold = undefined;
      if (drag) {
        suppressUntil.current = performance.now() + 450;
        drag.finish(commit, cleanup);
        drag = undefined;
      }
    };
    const start = (el: EventTarget | null, id: number, x: number, y: number, touch: boolean) => {
      suppressUntil.current = 0;
      if (hold || !(el instanceof Element) || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      // A short tap on the title still opens details. Set rows own their full swipe and tap areas.
      if (el.closest(".tr-swipe, input, label, a, button:not(.tr-title), [role=button]")) return;
      const card = el.closest<HTMLElement>(".tr-lift")?.closest<HTMLElement>("[data-lift-id]");
      if (!card) return;
      const from = latest.current.groups.findIndex(group => group.some(l => l.id === card.dataset.liftId));
      if (from >= 0) hold = { id, touch, x, y, from, scrollTop: list.scrollTop, timer: window.setTimeout(pickUp, HOLD_MS) };
    };
    const move = (x: number, y: number) => {
      if (drag) drag.move(y);
      else if (hold && Math.hypot(hold.x - x, hold.y - y) >= SLOP) end();
    };
    const events = new AbortController();
    const { signal } = events;
    list.addEventListener("scroll", () => {
      if (hold && !drag && hold.scrollTop !== list.scrollTop) end();
    }, { passive: true, signal });
    list.addEventListener("touchstart", e => {
      const t = e.touches[0];
      if (e.touches.length === 1) start(e.target, t.identifier, t.clientX, t.clientY, true);
    }, { passive: true, signal });
    window.addEventListener("touchstart", e => { if (e.touches.length > 1) end(); }, { passive: true, signal, capture: true });
    // WKWebView decides whether to scroll on the first move. Keep native pan
    // until a stationary hold wins, then consume only this finger's moves.
    list.addEventListener("touchmove", e => {
      if (!hold?.touch) return;
      const t = e.touches[0];
      if (e.touches.length !== 1 || t.identifier !== hold.id || !e.cancelable) return end();
      if (drag) { e.preventDefault(); e.stopPropagation(); }
      move(t.clientX, t.clientY);
    }, { passive: false, signal });
    list.addEventListener("touchend", e => {
      if (!hold?.touch || !Array.from(e.changedTouches).some(t => t.identifier === hold!.id)) return;
      if (drag && e.cancelable) e.preventDefault();
      end(true);
    }, { passive: false, signal });
    list.addEventListener("touchcancel", () => end(), { signal });
    list.addEventListener("pointerdown", e => {
      if (e.pointerType !== "touch" && e.isPrimary && e.button === 0) start(e.target, e.pointerId, e.clientX, e.clientY, false);
    }, { signal });
    window.addEventListener("pointermove", e => {
      if (hold && !hold.touch && e.pointerId === hold.id) move(e.clientX, e.clientY);
    }, { signal });
    window.addEventListener("pointerup", e => {
      if (hold && !hold.touch && e.pointerId === hold.id) end(true);
    }, { signal });
    window.addEventListener("pointercancel", () => { if (!hold?.touch) end(); }, { signal });
    list.addEventListener("contextmenu", e => { if (hold) e.preventDefault(); }, { signal });
    list.addEventListener("click", e => {
      if (e.detail && performance.now() < suppressUntil.current) { e.preventDefault(); e.stopPropagation(); }
    }, { capture: true, signal });
    window.addEventListener("blur", () => end(), { signal });
    window.addEventListener("resize", () => end(), { signal });
    document.addEventListener("visibilitychange", () => { if (document.hidden) end(); }, { signal });
    return () => { events.abort(); end(false, true); };
  }, [scroll, enabled, order]);
  return dragging;
}
