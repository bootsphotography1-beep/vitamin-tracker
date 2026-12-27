import { useExerciseDrag, useOrderMotion } from "./useExerciseDrag";
import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { byId, type Lift } from "../../lib/train/workout";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { ExerciseThumb } from "./ExerciseThumb";

export function WorkoutOrder({ groups, onMove, close }: {
  groups: Lift[][];
  onMove: (id: string, target: string) => void;
  close: () => void;
}) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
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
  const move = (from: number, to: number, button?: HTMLButtonElement) => {
    if (!groups[from] || !groups[to] || from === to) return;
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

  useExerciseDrag(list, (id, target) => {
    move(groups.findIndex(g => g[0].id === id), groups.findIndex(g => g[0].id === target));
  });

  return <>
    <div className="tr-between tr-order-head">
      <h2>{t("Reorder exercises")}</h2>
      <button type="button" className="tr-accent" onClick={close}>{t("Done")}</button>
    </div>
    <ol className="tr-order-list" ref={list}>
      {groups.map((group, index) => {
        const name = names[index].join(" + ");
        return <li key={group[0].id} data-order-id={group[0].id}>
          <div className="tr-order-row">
            <span className="tr-order-grip" aria-hidden="true"
              data-order-grip>
              <svg width="18" height="22" viewBox="0 0 18 22" fill="currentColor">
                {[4, 11, 18].map(y => <g key={y}><circle cx="5" cy={y} r="2"/><circle cx="13" cy={y} r="2"/></g>)}
              </svg>
            </span>
            <div className="tr-order-names" data-order-hold>{group.map((lift, i) =>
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
