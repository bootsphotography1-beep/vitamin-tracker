import { useId, useState, type Dispatch, type SetStateAction } from "react";
import { formatNumber, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { BARBELL_PRESETS, equipmentClass, findMachinePreset, machinesForExercise, type MachineBrandId, machinePresetFor, planExerciseLoading,
  resolveBarbell, type BarbellPresetId, type LoadingPreferences } from "../../lib/train/engines";
import type { Exercise, TypedLoad, WeightUnit } from "../../lib/train/types";
import { convert, formatAmount, unitLabel } from "../../lib/train/units";
import { Icon } from "../ui/Icon";
import { InlineReveal } from "../motion/InlineReveal";
import { MachinePicker } from "./MachinePicker";
import { Sheet } from "./shared";
import "./loadHelper.css";

/** A brand-only choice prefers the lift's loading style, then a matching
 * movement. Fall back to a generic profile instead of an unrelated model. */
export function closestModel(brand: Exclude<MachineBrandId, "custom">, exercise: Exercise) {
  const kind = equipmentClass(exercise);
  const loading = kind === "plate-loaded-machine" ? "plate-loaded" : "selectorized";
  const matches = machinesForExercise(exercise.id, kind === "cable").filter(p => p.brand === brand);
  return matches.find(p => p.loading === loading) ?? matches[0] ?? findMachinePreset(brand + "-" + loading)!;
}

/** Plates keep their second decimal: a 1.25 is never a 1.3. */
const plateText = (plate: number) => formatNumber(plate, { maximumFractionDigits: 2 });

function defaultBar(exercise: Exercise): BarbellPresetId | undefined {
  return exercise.equipment.includes("ez-bar") ? "ez-curl" : exercise.equipment.includes("trap-bar") ? "trap-bar" : undefined;
}
/** Heaviest plate nearest the collar, drawn to rough scale. */
function Plates({ plates, unit, sled }: { plates: readonly number[]; unit: WeightUnit; sled?: boolean }) {
  const top = unit === "kg" ? 25 : 45;
  const shown = plates.slice(0, 8);
  return <svg className="tr-load-art" width="76" height="32" viewBox="0 0 76 32" aria-hidden="true">
    <rect className="tr-load-bar" x="0" y="14.5" width={sled ? 9 : 14} height="3" rx="1.5"/>
    <rect className="tr-load-bar" x={sled ? 9 : 14} y="11" width="3" height="10" rx="1.5"/>
    <rect className="tr-load-bar" x={sled ? 12 : 17} y="13.5" width={sled ? 64 : 59} height="5" rx="2.5"/>
    {shown.map((plate, i) => {
      const height = 12 + 20 * Math.sqrt(Math.min(1, plate / top));
      return <rect key={`${i}-${plate}`} className="tr-load-plate" style={{ animationDelay: `${i * 24}ms` }}
        x={(sled ? 14 : 19) + i * 6.6} y={16 - height / 2} width="5.2" height={height} rx="1.8"/>;
    })}
  </svg>;
}

/** A typed weight that saves as it changes; clearing it goes back to the default. */
function WeightField({ label, value, placeholder, unit, onChange }:
  { label: string; value: TypedLoad | null | undefined; placeholder: string; unit: WeightUnit; onChange: (value: TypedLoad | null) => void }) {
  const [text, setText] = useState(value ? String(Math.round(convert(value.amount, value.unit, unit) * 100) / 100) : "");
  const chars = Math.max(2, (text || placeholder).length);
  return <label className="tr-load-field"><input inputMode="none" data-set-keypad="decimal" autoComplete="off" aria-label={label}
    placeholder={placeholder} value={text} style={{ width: `calc(${chars}ch + 4px)` }} onChange={e => {
      const next = e.target.value.replace(",", ".");
      if (!/^\d{0,3}(\.\d{0,2})?$/.test(next)) return;
      setText(next);
      onChange(next && Number.isFinite(+next) ? { amount: +next, unit } : null);
    }}/><span>{unitLabel(unit)}</span></label>;
}

interface LoadHelperProps {
  exercise: Exercise;
  /** The set being worked on: what was typed, or its grey target. */
  weight: TypedLoad | null;
  unit: WeightUnit;
  /** The next pin or dumbbell up from here. */
  step: number;
  prefs: LoadingPreferences | undefined;
  setNumber?: number;
  onChange: (next: LoadingPreferences, load?: TypedLoad) => void;
}

/** The quiet line under a lift's sets: what goes on the bar, the machine, the pin or each hand.
 * Machines can be chosen before typing the first weight. */
export function LoadHelper(props: LoadHelperProps) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const kind = equipmentClass(props.exercise);
  const machine = kind === "plate-loaded-machine" || kind === "selectorized-machine" || kind === "cable";
  const close = () => setOpen(false);
  return <div className="tr-load-slot">
    <InlineReveal>{loadLine(props, t, id, open, setOpen)}</InlineReveal>
    {machine && <Sheet open={open} close={close} label={t("Choose machine")}>
      {open && <MachinePicker key={props.setNumber} {...props} prefs={props.exercise.id === "t-bar-row"
        ? { unit: props.unit, machineSleeves: 1, ...props.prefs } : props.prefs ?? { unit: props.unit }}
        close={close} onChange={(next, load) => { props.onChange(next, load); close(); }}/>}
    </Sheet>}
  </div>;
}

function loadLine({ exercise, weight, unit, step, prefs, onChange }: LoadHelperProps, t: ReturnType<typeof useT>, id: string,
  open: boolean, setOpen: Dispatch<SetStateAction<boolean>>) {
  const kind = equipmentClass(exercise);
  if (kind === "bodyweight" || kind === "band") return null;
  const saved: LoadingPreferences = prefs ?? { unit };
  const rack = saved.unit;
  const name = exercise.id.startsWith("custom-") ? exercise.name : t(exercise.name);
  const chosen = !!saved.machinePresetId;
  const preset = machinePresetFor(saved);
  const pickedMachine = !chosen ? t("Choose machine") : preset.brand === "custom"
    ? saved.customMachine?.brandLabel || t("Custom machine") : preset.brandLabel;
  const toggle = () => { haptic("selection"); setOpen(o => !o); };
  // Count only added plates until the user identifies their machine.
  const settings = { ...saved, stackIncrement: saved.stackIncrement ?? (chosen ? undefined : { amount: step, unit }),
    machineStartingResistance: saved.machineStartingResistance ?? (chosen ? null : { amount: 0, unit: rack }) };
  let result;
  try {
    result = planExerciseLoading(exercise, weight ?? { amount: 0, unit }, settings);
  } catch (error) {
    // A partially typed out-of-range load must not take down the workout.
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (result.kind === "band" || result.kind === "bodyweight" || result.kind === "unsupported") return null;
  if (result.kind !== "barbell" && result.kind !== "plate-loaded-machine") {
    const label = unitLabel(rack);
    if (result.kind === "selectorized-machine" || result.kind === "cable-stack") {
      const { achievedTotal, increment, max } = result.breakdown;
      const amount = plateText(achievedTotal);
      return <button type="button" className="tr-load" data-kind={kind} aria-haspopup="dialog" aria-expanded={open}
        aria-label={t("Machine for {exercise}: {machine}. {plates}", { exercise: name, machine: pickedMachine, plates: weight ? t("Pin at {amount} {unit}", { amount, unit: label }) : "" })}
        onClick={toggle}>
        <svg className="tr-load-art" width="30" height="32" viewBox="0 0 30 32" aria-hidden="true">
          {[2, 8, 14, 20, 26].map((y, i) => <rect key={y} className={i < 3 ? "tr-load-plate" : "tr-load-bar"} x="1" y={y} width="20" height="4.4" rx="1.4"/>)}
          <path className="tr-load-pin" d="M21 16.2h7"/>
        </svg>
        <span className="tr-load-text">{weight ? t("Pin at {amount} {unit}", { amount, unit: label }) : t("Weight stack")}
          {weight && (max == null || achievedTotal + increment <= max) && <small>{t("Next pin {amount} {unit}", { amount: plateText(achievedTotal + increment), unit: label })}</small>}
        </span>
        <span className="tr-load-pick">{pickedMachine}<Icon name="chevronDown" size={16}/></span>
      </button>;
    }
    if (!weight) return null;
    const pair = result.kind === "dumbbell-pair" ? result.breakdown : null;
    const amount = plateText(result.kind === "dumbbell-pair" ? result.breakdown.perHand : result.breakdown.achieved);
    return <div className="tr-load tr-load-still" data-kind={kind}>
      <svg className="tr-load-art" width="38" height="32" viewBox="0 0 38 32" aria-hidden="true">
        <rect className="tr-load-bar" x="9" y="14" width="20" height="4" rx="2"/>
        <rect className="tr-load-plate" x="4" y="7" width="7" height="18" rx="2.2"/><rect className="tr-load-plate" x="27" y="7" width="7" height="18" rx="2.2"/>
      </svg>
      <span className="tr-load-text">{pair ? t("{amount} {unit} in each hand", { amount, unit: label })
        : kind === "kettlebell" ? t("One {amount} {unit} kettlebell", { amount, unit: label }) : t("One {amount} {unit} dumbbell", { amount, unit: label })}</span>
      {pair && <small>{t("{amount} {unit} in total", { amount: plateText(pair.pairTotal), unit: label })}</small>}
    </div>;
  }

  // An open picker stays while the weight is being retyped.
  const machine = result.kind === "plate-loaded-machine";
  if (!weight && !open && !machine) return null;
  const bar = resolveBarbell({ ...saved, barbellPresetId: saved.barbellPresetId ?? defaultBar(exercise) }, { smith: kind === "smith" });
  const plan = result.breakdown;
  const plates = "perSide" in plan ? plan.perSide : plan.addedPerSleeve;
  const single = "sleeves" in plan && plan.sleeves === 1;
  const text = !weight ? (machine ? t("Plate-loaded") : t("Add a weight to see the plates"))
    : !plan.feasible ? (machine ? t("Lighter than the empty machine") : t("Lighter than the bar"))
    : !plates.length ? (machine ? t("No plates needed") : t("Just the bar"))
    : single ? t("{amount} {unit}", { amount: plates.map(plateText).join(" + "), unit: unitLabel(rack) })
    : t("{plates} per side", { plates: plates.map(plateText).join(" + ") });
  const off = weight && plan.feasible && (machine ? Math.abs(plan.delta) >= .005 : !plan.exact)
    ? t("Closest is {amount} {unit}", { amount: plateText(plan.achievedTotal), unit: unitLabel(rack) }) : null;
  const picked = machine
    ? pickedMachine
    : t("{amount} {unit} bar", { amount: plateText(bar.bar.amount), unit: unitLabel(bar.bar.unit) });

  if (exercise.id === "landmine-press") return weight && <div className="tr-load tr-load-still" data-kind={kind}>
    <Plates plates={plates} unit={rack}/><span className="tr-load-text">{text}{off && <small>{off}</small>}</span>
  </div>;

  return <div className="tr-load-wrap" data-kind={kind} data-testid="load-helper">
    <button type="button" className="tr-load" aria-expanded={open} aria-controls={machine ? undefined : id} aria-haspopup={machine ? "dialog" : undefined} onClick={toggle}
      aria-label={machine ? t("Machine for {exercise}: {machine}. {plates}", { exercise: name, machine: picked, plates: text })
        : t("Bar for {exercise}: {bar}. {plates}", { exercise: name, bar: picked, plates: text })}>
      <Plates plates={plates} unit={rack} sled={machine}/>
      <span className="tr-load-text">{text}{off && <small>{off}</small>}</span>
      <span className="tr-load-pick">{picked}<Icon name="chevronDown" size={16}/></span>
    </button>
    {!machine && <div className="tr-collapse" id={id} data-open={open} {...(!open ? { inert: "" } : {})}><div>
      <BarPicker current={bar.presetId} prefs={saved} unit={rack} onChange={next => { onChange(next); if (next.barbellPresetId !== "custom") setOpen(false); }}/>
    </div></div>}
  </div>;
}

function BarPicker({ current, prefs, unit, onChange }:
  { current: BarbellPresetId; prefs: LoadingPreferences; unit: WeightUnit; onChange: (next: LoadingPreferences) => void }) {
  const t = useT();
  const label = { "olympic-45lb": t("Olympic bar"), "olympic-20kg": t("Olympic bar"), "olympic-35lb": t("Women’s Olympic bar"), "olympic-15kg": t("Women’s Olympic bar"),
    "ez-curl": t("EZ bar"), "trap-bar": t("Trap bar") };
  const pick = (id: BarbellPresetId) => { haptic("selection");
    onChange({ ...prefs, barbellPresetId: id, customBar: id === "custom" ? prefs.customBar ?? { amount: unit === "kg" ? 20 : 45, unit } : prefs.customBar }); };
  // Clearing the typed weight falls back to a standard bar without leaving "Another bar".
  const custom = prefs.barbellPresetId === "custom";
  const options = BARBELL_PRESETS.filter(p => p.estimated || p.bar.unit === unit || p.id === current);
  return <div className="tr-load-options" role="radiogroup" aria-label={t("Bar")}>
    {options.map(p => {
      const bar = p.bar;
      return <button key={p.id} type="button" role="radio" aria-checked={!custom && current === p.id} onClick={() => pick(p.id)}>
        <span>{label[p.id]}</span><small>{p.estimated ? t("About {amount} {unit}", { amount: formatAmount(bar.amount), unit: unitLabel(bar.unit) })
          : t("{amount} {unit}", { amount: formatAmount(bar.amount), unit: unitLabel(bar.unit) })}</small><Icon name="check" size={16}/>
      </button>;
    })}
    <button type="button" role="radio" aria-checked={custom} onClick={() => pick("custom")}>
      <span>{t("Another bar")}</span><Icon name="check" size={16}/></button>
    <InlineReveal>{custom && <div className="tr-load-line"><span>{t("Bar weight")}</span>
      <WeightField label={t("Bar weight")} value={prefs.customBar} placeholder={unit === "kg" ? "20" : "45"} unit={unit}
        onChange={customBar => onChange({ ...prefs, barbellPresetId: "custom", customBar })}/></div>}</InlineReveal>
  </div>;
}
