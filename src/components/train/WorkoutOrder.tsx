import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { byId, type Lift } from "../../lib/train/workout";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { ExerciseThumb } from "./ExerciseThumb";

/** Capture the current visual positions, even halfway through a previous move.
 * React keeps the keyed elements, so we can animate them back from those positions. */
export function useOrderMotion(reduced: boolean) {
  const before = useRef(new Map<HTMLElement, number>());
  useLayoutEffect(() => {
    const positions = before.current;
    if (!positions.size) return;
    for (const el of positions.keys()) {
      for (const animation of el.getAnimations()) if (animation.id === "workout-order") animation.cancel();
    }
    for (const [el, top] of positions) {
      const dy = top - el.getBoundingClientRect().top;
      if (el.isConnected && Math.abs(dy) >= 1) {
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }],
          { id: "workout-order", duration: 300, easing: "cubic-bezier(0.65, 0, 0.35, 1)" });
      }
    }
    positions.clear();
  });
  return (rows: Iterable<HTMLElement>) => {
    if (!reduced) for (const el of rows) before.current.set(el, el.getBoundingClientRect().top);
  };
}

interface Drag {
  pointer: number;
  from: number;
  target: number;
  start: number;
  y: number;
  frame: number;
  rows: HTMLElement[];
  ids: string[];
  mids: number[];
  height: number;
}

export function WorkoutOrder({ groups, onMove, close }: {
  groups: Lift[][];
  onMove: (id: string, target: string) => void;
  close: () => void;
}) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<Drag>();
  const [lifted, setLifted] = useState<string>();
  const focus = useRef<HTMLButtonElement>();
  const reduced = useReducedMotion();
  const capture = useOrderMotion(reduced);
  const [announcement, announce] = useState("");
  const names = groups.map(group => group.map(l => t(byId.get(l.slot.exerciseId)!.name)));
  const rows = () => Array.from(list.current!.querySelectorAll("li"));

  useLayoutEffect(() => {
    if (!focus.current) return;
    focus.current.focus({ preventScroll: true });
    // scrollIntoView sees the animated starting position. Use layout offsets
    // so the focused control stays visible after the move finishes.
    const el = list.current!;
    const row = focus.current.closest("li")!;
    const top = row.offsetTop, bottom = top + row.offsetHeight;
    if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
      el.scrollTo({ top: top < el.scrollTop ? top : bottom - el.clientHeight, behavior: reduced ? "instant" : "smooth" });
    }
    focus.current = undefined;
  }, [groups, reduced]);
  useLayoutEffect(() => () => {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
  }, []);

  const move = (from: number, to: number, button?: HTMLButtonElement) => {
    if (drag.current || !groups[to] || from === to) return;
    if (button) {
      capture(rows());
      focus.current = button;
    }
    haptic("selection");
    onMove(groups[from][0].id, groups[to][0].id);
    announce(t("{label} moved to position {pos} of {total}.", {
      label: names[from].join(" + "), pos: to + 1, total: groups.length,
    }));
  };

  // Preview on transforms only. The handle owns the pointer, leaving the
  // rest of each row available for native scrolling, including on iOS.
  const preview = (d: Drag) => {
    const el = list.current!;
    const source = d.rows[d.from];
    const dy = Math.max(-source.offsetTop, Math.min(el.scrollHeight - source.offsetTop - source.offsetHeight,
      d.y + el.scrollTop - d.start));
    source.style.transform = `translateY(${dy}px)`;
    let target = d.from;
    if (dy < 0) {
      while (target > 0 && source.offsetTop + dy < d.mids[target - 1]) target--;
    } else {
      while (target < d.rows.length - 1 && source.offsetTop + dy + d.height > d.mids[target + 1]) target++;
    }
    if (target !== d.target) {
      d.target = target;
      d.rows.forEach((row, i) => {
        if (i === d.from) return;
        const shift = i >= target && i < d.from ? d.height : i <= target && i > d.from ? -d.height : 0;
        row.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    }
  };
  const edgeScroll = (d: Drag) => {
    const el = list.current!;
    const { top, bottom } = el.getBoundingClientRect();
    const edge = Math.min(48, el.clientHeight / 4);
    const speed = Math.min(0, d.y - top - edge) + Math.max(0, d.y - bottom + edge);
    if (speed) {
      const before = el.scrollTop;
      el.scrollTop += Math.max(-12, Math.min(12, speed / 4));
      if (el.scrollTop !== before) preview(d);
    }
    d.frame = speed ? requestAnimationFrame(() => edgeScroll(d)) : 0;
  };
  const start = (event: PointerEvent, from: number) => {
    if (drag.current || event.button !== 0 || !event.isPrimary) return;
    const el = list.current!;
    event.currentTarget.setPointerCapture(event.pointerId);
    const items = rows();
    const source = items[from];
    const d: Drag = {
      pointer: event.pointerId, from, target: from, rows: items, ids: groups.map(g => g[0].id), y: event.clientY,
      start: event.clientY + el.scrollTop, frame: 0, height: source.offsetHeight,
      mids: items.map(row => row.offsetTop + row.offsetHeight / 2),
    };
    drag.current = d;
    setLifted(d.ids[from]);
    haptic("light");
  };
  const end = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointer) return;
    cancelAnimationFrame(d.frame);
    capture(d.rows);
    drag.current = undefined;
    setLifted(undefined);
    d.rows.forEach(row => { row.style.transform = ""; });
    if (event.type === "pointerup" && d.ids.every((id, i) => id === groups[i]?.[0].id)) move(d.from, d.target);
  };

  return <>
    <div className="tr-between tr-order-head">
      <h2>{t("Reorder exercises")}</h2>
      <button type="button" className="tr-accent" onClick={close}>{t("Done")}</button>
    </div>
    <ol className="tr-order-list" ref={list} data-dragging={lifted && "true"}>
      {groups.map((group, index) => {
        const name = names[index].join(" + ");
        return <li key={group[0].id} data-lifted={lifted === group[0].id || undefined}>
          <div className="tr-order-row">
            <span className="tr-order-grip" aria-hidden="true"
              onPointerDown={e => start(e, index)}
              onPointerMove={e => {
                const d = drag.current;
                if (!d || d.pointer !== e.pointerId) return;
                d.y = e.clientY;
                preview(d);
                if (!d.frame) d.frame = requestAnimationFrame(() => edgeScroll(d));
              }}
              onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
              <svg width="18" height="22" viewBox="0 0 18 22" fill="currentColor">
                {[4, 11, 18].map(y => <g key={y}><circle cx="5" cy={y} r="2"/><circle cx="13" cy={y} r="2"/></g>)}
              </svg>
            </span>
            <div className="tr-order-names">{group.map((lift, i) =>
              <div key={lift.id}><ExerciseThumb exerciseId={lift.slot.exerciseId} size={32}/>{names[index][i]}</div>
            )}</div>
            {([-1, 1] as const).map(step =>
              <button key={step} type="button" aria-disabled={!groups[index + step]}
                aria-label={`${step < 0 ? t("Move up") : t("Move down")}, ${name}`}
                onClick={e => move(index, index + step, e.currentTarget)}>
                <Icon name={step < 0 ? "chevronUp" : "chevronDown"} size={20}/>
              </button>)}
          </div>
        </li>;
      })}
    </ol>
    <span className="sr-only" role="status">{announcement}</span>
  </>;
}
