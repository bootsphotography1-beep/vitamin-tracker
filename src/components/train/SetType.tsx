import { useState } from "react";
import { msg, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { clock } from "../../lib/train/workout";
import { SET_KINDS, type SetKind } from "../../lib/train/types";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "./shared";
import "./setType.css";

const types = {
  working: { label: msg("Normal"), icon: "train" },
  warmup: { label: msg("Warmup"), icon: "flame" },
  drop: { label: msg("Drop set"), icon: "trendDown" },
  failure: { label: msg("Failure"), icon: "quickLog" },
  "myo-reps": { label: msg("Myo-reps"), icon: "rhythm" },
  "rest-pause": { label: msg("Rest-pause"), icon: "timer" },
} satisfies Record<SetKind, { label: string; icon: IconName }>;

interface SetNumberProps {
  index: number;
  kind?: SetKind;
}

export function SetBadge({ index, kind = "working" }: SetNumberProps) {
  const t = useT();
  if (kind === "working" || !SET_KINDS.includes(kind)) return <>{index}</>;
  return <span className="tr-kind-icon" data-kind={kind} role="img" aria-label={t(types[kind].label)}>
    <Icon name={types[kind].icon} size={20}/>
  </span>;
}

export function SetNumber({ index, kind = "working", onClick, disabled }: SetNumberProps & {
  onClick: () => void; disabled?: boolean;
}) {
  const t = useT();
  const label = types[kind]?.label ?? types.working.label;
  return <button type="button" className="tr-kind-trigger" aria-haspopup="dialog" disabled={disabled}
    aria-label={t("Set {index} actions", { index })} aria-description={t(label)}
    onClick={onClick}>
    <SetBadge index={index} kind={kind}/>
  </button>;
}

interface SetActions {
  kind?: SetKind;
  change: (kind: SetKind) => void;
  remove: () => void;
  /** This set's own rest, where the page keeps one. */
  rest?: { index: number; seconds: number; open: () => void };
}

export function SetTypeMenu({ kind = "working", change, remove, rest }: SetActions) {
  const t = useT();
  return <div className="tr-kind-menu">
    <h2>{t("Set type")}</h2>
    {SET_KINDS.map(value => <button type="button" key={value} data-kind={value}
      aria-pressed={kind === value} onClick={() => { haptic("selection"); change(value); }}>
      <span className="tr-kind-icon"><Icon name={types[value].icon} size={20}/></span>
      {t(types[value].label)}
      {kind === value && <Icon name="check" size={20}/>}
    </button>)}
    <div role="separator"/>
    {rest && <button type="button" data-kind="rest" onClick={rest.open}
      aria-label={t("Rest after set {index}, {time}", { index: rest.index, time: clock(rest.seconds) })}>
      <span className="tr-kind-icon"><Icon name="timer" size={20}/></span>
      {t("Rest timer")}<b>{clock(rest.seconds)}</b><Icon name="chevronRight" size={16}/>
    </button>}
    <button type="button" data-kind="delete" onClick={remove}>
      <span className="tr-kind-icon"><Icon name="trash" size={20}/></span>
      {t("Delete set")}
    </button>
  </div>;
}

/** Editors share one sheet per page, independent of the lifetime of the deleted row. */
export function useSetTypeMenu() {
  const t = useT();
  const [actions, setActions] = useState<SetActions>();
  const close = () => setActions(undefined);
  return {
    open(actions: SetActions) { haptic("medium"); setActions(actions); },
    sheet: <Sheet open={!!actions} close={close} label={t("Set type")}>
      {actions && <SetTypeMenu kind={actions.kind}
        change={kind => { actions.change(kind); close(); }}
        remove={() => { actions.remove(); close(); }}/>}
    </Sheet>,
  };
}
