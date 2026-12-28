import { useLayoutEffect, useRef, useState } from "react";
import { formatNumber, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { equipmentClass } from "../../lib/train/equipment";
import { savedCalibration, calibrationFor, convertMachineWeight, machineBasis, selectMachine } from "../../lib/train/machineConversion";
import { machinesForExercise } from "../../lib/train/machinePresets";
import { machinePresetFor, type LoadingPreferences, type MachineCalibration } from "../../lib/train/plateCalculator";
import type { Exercise, TypedLoad } from "../../lib/train/types";
import { convert, unitLabel } from "../../lib/train/units";
import { Icon } from "../ui/Icon";
import { InlineReveal } from "../motion/InlineReveal";
import "./machinePicker.css";

const number = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const display = (load: TypedLoad) => number(load.amount) + " " + unitLabel(load.unit);

interface PickerProps {
  exercise: Exercise;
  prefs: LoadingPreferences;
  weight: TypedLoad | null;
  setNumber?: number;
  close: () => void;
  onChange: (next: LoadingPreferences, load?: TypedLoad) => void;
}

/** Nothing leaves the sheet until Use or Apply, including a first-time comparison. */
export function MachinePicker({ exercise, prefs, weight, setNumber, close, onChange }: PickerProps) {
  const t = useT();
  const [source, setSource] = useState(prefs);
  const [selected, setSelected] = useState<string>();
  const panel = useRef<HTMLElement>(null);
  const previousHeight = useRef(0);
  // Keep the grabber and sheet corners attached as the list becomes a preview.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const height = el.offsetHeight;
    const before = previousHeight.current;
    previousHeight.current = height;
    if (!before || !el.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = el.animate([{ height: before + "px" }, { height: height + "px" }],
      { duration: 300, easing: "cubic-bezier(0.65, 0, 0.35, 1)" });
    return () => animation.cancel();
  }, [selected]);
  const [query, setQuery] = useState("");
  const [usual, setUsual] = useState(weight ? String(weight.amount) : "");
  const [gym, setGym] = useState("");
  const [tuning, setTuning] = useState<MachineCalibration>({ percent: 0 });
  const [details, setDetails] = useState(false);
  const [custom, setCustom] = useState(source.customMachine);
  const kind = equipmentClass(exercise);
  const { unit } = source;
  const current = machinePresetFor(source);
  const hasSource = !!source.machinePresetId;
  const choose = (id: string) => {
    haptic("selection");
    setSelected(id);
    setGym(source.machineGyms?.[id] ?? "");
    setTuning(calibrationFor(source, id));
    setDetails(id === "custom");
    if (id === "custom" && !custom) setCustom({
      brandLabel: "", model: "", loading: kind === "plate-loaded-machine" ? "plate-loaded" : "selectorized",
      action: "bilateral", startingResistance: { amount: 0, unit },
      stackIncrement: { amount: unit === "kg" ? 5 : 10, unit },
    });
  };
  const list = () => { setSelected(undefined); setQuery(""); };
  const name = exercise.id.startsWith("custom-") ? exercise.name : t(exercise.name);
  const heading = <header>
    {selected && <button type="button" aria-label={t("Back")} onClick={list}><Icon name="chevronLeft" size={20}/></button>}
    <div><h2>{selected ? hasSource ? t("Convert weight") : t("Your machine") : t("Choose machine")}</h2>
      <small>{name}</small></div>
    <button type="button" aria-label={t("Close")} onClick={close}><Icon name="close" size={20}/></button>
  </header>;

  if (!selected) {
    const models = machinesForExercise(exercise.id, kind === "cable");
    if (hasSource && current.id !== "custom" && !models.some(m => m.id === current.id)) models.unshift(current);
    const matches = models.filter(m => (m.brandLabel + " " + m.model).toLowerCase().includes(query.trim().toLowerCase()));
    const rank = (id: string, stack: boolean) => id === current.id ? 0 : stack === (kind !== "plate-loaded-machine") ? 1 : 2;
    matches.sort((a, b) => rank(a.id, !!a.stackIncrement) - rank(b.id, !!b.stackIncrement) || a.brandLabel.localeCompare(b.brandLabel));
    return <section ref={panel} className="tr-machine" key="list">{heading}
      <label className="tr-machine-search"><Icon name="search" size={20}/>
        <input type="search" aria-label={t("Search brands or models")} placeholder={t("Search brands or models")}
          value={query} onChange={e => setQuery(e.target.value)}/></label>
      <div className="tr-machine-list">
        {matches.map(m => <button type="button" key={m.id} aria-current={m.id === current.id} onClick={() => choose(m.id)}>
          <span>{m.brandLabel}<small>{m.model}</small></span>
          <small>{m.stackIncrement ? t("Stack") : t("Plates")}</small>
          <Icon name={m.id === current.id ? "check" : "chevronRight"} size={16}/>
        </button>)}
        <button type="button" onClick={() => choose("custom")} aria-current={current.id === "custom"}>
          <span>{custom?.brandLabel || t("Another machine")}</span><small>{t("Custom")}</small><Icon name="plus" size={16}/>
        </button>
      </div>
    </section>;
  }

  const target = selectMachine({ ...source, customMachine: custom }, selected, gym, tuning);
  const from = machineBasis(source);
  const to = machineBasis(target);
  const model = to.preset;
  const compare = hasSource && (selected !== current.id ||
    gym.trim().toLowerCase() !== (source.machineGyms?.[current.id] ?? "").toLowerCase() ||
    tuning.percent !== calibrationFor(source, current.id).percent ||
    to.minimum !== from.minimum || to.action !== from.action);
  const input = { amount: Number(usual), unit: weight?.unit ?? unit };
  const result = compare ? convertMachineWeight(input, source, target) : null;
  const save = (load?: TypedLoad) => { haptic("selection"); onChange(target, load); };
  const basis = (b: typeof from) => b.stack
    ? t("Pin × {factor}", { factor: number(b.factor) })
    : t("{empty} empty + plates × {factor}", { empty: display({ amount: b.rest, unit }), factor: number(b.factor) });
  const adjust = (delta: number) => { haptic("selection"); setTuning({ ...tuning, percent: tuning.percent + delta }); };
  const start = to.stack ? tuning.min : tuning.start;
  const step = tuning.increment ?? model.stackIncrement;
  const changeGym = (next: string) => {
    setGym(next);
    const saved = savedCalibration(source, selected, next);
    // Leave a saved gym without copying its tuning to a new location.
    if (saved || savedCalibration(source, selected, gym) || !next.trim()) {
      setTuning(saved ?? calibrationFor(source, selected, next));
    }
  };

  return <section ref={panel} className="tr-machine" key="preview">{heading}
    {compare && <label className="tr-machine-pair">
      <span><small>{t("Usual weight")}</small>{current.brandLabel}<small>{current.model}</small></span>
      <span className="tr-machine-value"><input aria-label={t("Usual weight")} inputMode="decimal" value={usual}
        onFocus={e => e.target.select()} onChange={e => {
          const value = e.target.value.replace(",", ".");
          if (/^\d{0,4}(\.\d{0,3})?$/.test(value)) setUsual(value);
        }}/>{unitLabel(input.unit)}</span>
    </label>}
    <div className="tr-machine-pair">
      <span><small>{compare ? t("Estimated equivalent") : model.estimated ? t("Estimated profile") : t("Machine")}</small>
        {model.brandLabel}<small>{model.model}</small></span>
      {compare ? <strong aria-live="polite">{result && !result.limited ? display(result.load) : "–"}</strong>
        : <small>{to.stack ? t("Stack") : t("Plates")}</small>}
    </div>
    {compare && <p className="tr-machine-note">
      {!result ? t("Enter a usual weight at or above the machine minimum.")
        : result.limited ? t("Outside this machine’s range. No equivalent setting.")
        : result.perSleeve != null && target.machineSleeves === 1 ? t("Add {weight} to the sleeve.", { weight: display({ amount: result.perSleeve, unit }) })
        : result.perSleeve != null ? t("Load {weight} per side. The total includes the empty machine.", { weight: display({ amount: result.perSleeve, unit }) })
        : t("Nearest pin in {step} steps.", { step: step ? display(step) : unitLabel(unit) })}
    </p>}
    <div className="tr-machine-math">
      {compare && <small>{from.preset.brandLabel} · {basis(from)}{from.scale !== 1 && t(" (adjusted × {n})", { n: number(from.scale) })}</small>}
      <small>{model.brandLabel} · {basis(to)}</small>
    </div>
    <div className="tr-machine-tune">
      <span>{t("Personal calibration")}<small>{tuning.percent === 0 ? t("As estimated") : tuning.percent > 0
        ? t("{n}% heavier", { n: tuning.percent }) : t("{n}% lighter", { n: -tuning.percent })}</small></span>
      <div><button type="button" aria-label={t("Feels lighter")} disabled={tuning.percent <= -50} onClick={() => adjust(-5)}><Icon name="minus" size={16}/></button>
        <button type="button" aria-label={t("Feels heavier")} disabled={tuning.percent >= 50} onClick={() => adjust(5)}><Icon name="plus" size={16}/></button></div>
    </div>
    <button type="button" className="tr-machine-details" aria-expanded={details} onClick={() => setDetails(!details)}>
      {gym || t("Gym and machine settings")}<Icon name={details ? "chevronUp" : "chevronDown"} size={16}/>
    </button>
    <InlineReveal>{details && <div className="tr-machine-fields">
      {selected === "custom" && custom && <label>{t("Machine name")}<input maxLength={40} value={custom.brandLabel}
        onChange={e => setCustom({ ...custom, brandLabel: e.target.value })}/></label>}
      <label>{t("Gym name")}<input maxLength={40} placeholder={t("Optional")} value={gym} onChange={e => changeGym(e.target.value)}/></label>
      <label>{to.stack ? t("First pin") : t("Empty machine")} ({unitLabel(unit)})
        <MachineNumber key={selected + gym} load={start} fallback={model.startingResistance} unit={unit}
          update={value => setTuning({ ...tuning, [to.stack ? "min" : "start"]: value })}/></label>
      {to.stack && step ? <label>{t("Pin step")} ({unitLabel(unit)})
        <MachineNumber key={"step" + selected + gym} load={tuning.increment} fallback={model.stackIncrement ?? step} unit={unit}
          update={value => setTuning({ ...tuning, increment: value?.amount ? value : null })}/></label>
        : <button type="button" className="tr-detail" onClick={() => setTuning({ ...tuning, action: to.action === "unilateral" ? "bilateral" : "unilateral" })}>
          {t("Empty weight")}<span>{to.action === "unilateral" ? t("each side") : t("in total")} <Icon name="swap" size={16}/></span></button>}
      <small>{t("Leverage is estimated. Check the label and try a lighter set first.")}</small>
      {model.sourceUrl && <a href={model.sourceUrl} target="_blank" rel="noopener noreferrer">{t("Manufacturer details")}</a>}
    </div>}</InlineReveal>
    {compare && setNumber && <button type="button" className="tr-primary" disabled={!result || result.limited}
      onClick={() => save(result?.load)}>{t("Apply converted weight")}</button>}
    {compare && setNumber && <small className="tr-machine-caption">{t("Set {n} only", { n: setNumber })}</small>}
    <button type="button" className={compare && setNumber ? "tr-machine-save" : "tr-primary"} onClick={() => save()}>
      {compare ? t("Use machine without changing weight") : t("Save machine")}</button>
    {!compare && <button type="button" className="tr-machine-save" onClick={() => { setSource(target); list(); }}>{t("Compare machines")}</button>}
  </section>;
}

function MachineNumber({ load, fallback, unit, update }: { load?: TypedLoad | null; fallback: TypedLoad;
  unit: TypedLoad["unit"]; update: (load: TypedLoad | null) => void }) {
  const amount = (v: TypedLoad) => String(Math.round(convert(v.amount, v.unit, unit) * 100) / 100);
  const [text, setText] = useState(load ? amount(load) : "");
  return <input inputMode="decimal" value={text} placeholder={amount(fallback)} onChange={e => {
    const next = e.target.value.replace(",", ".");
    if (!/^\d{0,3}(\.\d{0,2})?$/.test(next)) return;
    setText(next);
    update(next && Number.isFinite(+next) ? { amount: +next, unit } : null);
  }}/>;
}
