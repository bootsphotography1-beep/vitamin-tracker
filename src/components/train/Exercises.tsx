import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { msg, t, useT } from "../../i18n";
import { useTraining } from "./TrainingContext";
import { addCustomExercise, allExercises, byId, customExercise, equipment } from "../../lib/train/workout";
import type { Equipment, Exercise, MuscleGroup } from "../../lib/train/types";
import "./picker.css";
import { addDays } from "../../lib/dates";
import { Icon } from "../ui/Icon";
import { nextSheetPhase } from "../motion/sheetPresence";
import { haptic } from "../../lib/haptics";
import { ExerciseThumb } from "./ExerciseThumb";

function prettify(s: string) {
  return s.replaceAll("-", " ").replace(/^\w/, c => c.toUpperCase());
}

/** Menu presence: the menu stays mounted through its exit and unmounts on the menu's
 * own transitionend, with a fallback for engines that run no transitions. The poses
 * are short CSS transitions in picker.css (never keyframe animations), so a close
 * reversed mid-flight — reopened, or the other trigger tapped — turns around from
 * where the menu is instead of jumping back to a starting pose. */
const MENU_EXIT_FALLBACK_MS = 170;
function useMenuPresence(open: boolean) {
  const [phase, dispatch] = useReducer(nextSheetPhase, open ? "pre" : "unmounted");
  const menuRef = useRef<HTMLDivElement>(null);

  // Follow `open` in the same commit (layout effect: before paint).
  useLayoutEffect(() => {
    dispatch(open ? "open" : "close");
  }, [open]);

  // pre → open: flush the starting pose, then take the resting pose before the first paint.
  useLayoutEffect(() => {
    if (phase !== "pre") return;
    const el = menuRef.current;
    if (el) void el.getBoundingClientRect();
    dispatch("entered");
  }, [phase]);

  // closing → unmounted on the menu's own transitionend, with a fallback.
  useEffect(() => {
    if (phase !== "closing") return;
    const el = menuRef.current;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dispatch("exited");
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target !== el) return;
      if (event.propertyName === "opacity" || event.propertyName === "transform") finish();
    };
    el?.addEventListener("transitionend", onEnd);
    const timer = window.setTimeout(finish, MENU_EXIT_FALLBACK_MS);
    return () => {
      done = true;
      el?.removeEventListener("transitionend", onEnd);
      window.clearTimeout(timer);
    };
  }, [phase]);

  return { mounted: phase !== "unmounted", phase, menuRef };
}

/** Animated dropdown menu (never a native <select> pop). Short trigger-anchored
 * transitions in and out; Escape and outside presses dismiss the menu without
 * closing the sheet around it, a press on another filter trigger is left to that
 * trigger, arrow keys move through the items, and focus returns to the trigger when
 * the menu closes. `allLabel` adds an "All …" first option (picker filters); omit it
 * for a required single choice. */
function FilterMenu({ label, allLabel, value, options, open, onToggle, onDismiss, onPick, display = prettify }:
  { label: string; allLabel?: string; value: string; options: string[]; open: boolean;
    onToggle: () => void; onDismiss: () => void; onPick: (v: string) => void; display?: (v: string) => string }) {
  const { mounted, phase, menuRef } = useMenuPresence(open);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const state = phase === "pre" ? "pre" : phase === "open" ? "open" : "closed";

  const items = () => menuRef.current
    ? [...menuRef.current.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    : [];

  // Opening moves focus to the checked item (or the first), the way a menu button does.
  useEffect(() => {
    if (phase !== "open") return;
    const list = items();
    (list.find(b => b.getAttribute("aria-checked") === "true") ?? list[0])?.focus({ preventScroll: true });
  }, [phase]);

  // Closing while focus is still inside the menu hands it back to the trigger.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && menuRef.current?.contains(active)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    }
    wasOpen.current = open;
  }, [open]);

  // A press outside the menu dismisses it — never the sheet around it — and a press
  // on any filter trigger is left to that trigger's own click.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".tr-filter-btn")) return;
      onDismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, onDismiss]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // The open menu owns Escape; the sheet underneath stays put.
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Tab") { onDismiss(); return; }
    const list = items();
    if (!list.length) return;
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? (index + 1) % list.length
        : (index <= 0 ? list.length - 1 : index - 1);
      list[next]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      list[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      list[list.length - 1]?.focus();
    }
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { onToggle(); return; }
      const list = items();
      (event.key === "ArrowDown" ? list[0] : list[list.length - 1])?.focus();
    }
  };

  return <div className="tr-filter-wrap">
    <button type="button" ref={triggerRef} className="tr-filter-btn" aria-haspopup="menu" aria-expanded={open} aria-label={label}
      onClick={onToggle} onKeyDown={onTriggerKeyDown}><span className="tr-filter-value">{value ? display(value) : allLabel}</span><Icon name="chevronDown" size={16}/></button>
    {mounted && <div className="tr-menu" ref={menuRef} role={open ? "menu" : undefined} aria-label={label} aria-hidden={!open || undefined}
      data-state={state} onKeyDown={onMenuKeyDown}>
      {allLabel !== undefined && <button type="button" role="menuitemradio" aria-checked={!value} tabIndex={-1}
        onClick={() => { haptic("selection"); onPick(""); triggerRef.current?.focus({ preventScroll: true }); }}>{allLabel}{!value && <Icon name="check" size={16}/>}</button>}
      {options.map(o => <button key={o} type="button" role="menuitemradio" aria-checked={value === o} tabIndex={-1}
        onClick={() => { haptic("selection"); onPick(o); triggerRef.current?.focus({ preventScroll: true }); }}>{display(o)}{value === o && <Icon name="check" size={16}/>}</button>)}
    </div>}
  </div>;
}

const POPULAR_IDS = ["leg-press", "machine-chest-press", "dumbbell-rdl", "barbell-bench-press"];

/* Friendly labels for the custom-exercise form (single-choice dropdowns). */
const MUSCLE_OPTIONS: { value: MuscleGroup; label: string }[] = [
  { value: "chest", label: msg("Chest") }, { value: "upper-back", label: msg("Upper back") },
  { value: "lats", label: msg("Lats") }, { value: "shoulders", label: msg("Shoulders") },
  { value: "rear-delts", label: msg("Rear delts") }, { value: "biceps", label: msg("Biceps") },
  { value: "triceps", label: msg("Triceps") }, { value: "forearms", label: msg("Forearms") },
  { value: "quads", label: msg("Quads") }, { value: "hamstrings", label: msg("Hamstrings") },
  { value: "glutes", label: msg("Glutes") }, { value: "calves", label: msg("Calves") },
  { value: "adductors", label: msg("Adductors") }, { value: "core", label: msg("Core") },
];
const EQUIPMENT_OPTIONS: { value: Equipment; label: string }[] = [
  { value: "barbell", label: msg("Barbell") }, { value: "dumbbell", label: msg("Dumbbell") },
  { value: "kettlebell", label: msg("Kettlebell") }, { value: "cable", label: msg("Cable") },
  { value: "machine", label: msg("Machine") }, { value: "smith-machine", label: msg("Smith machine") },
  { value: "ez-bar", label: msg("EZ bar") }, { value: "trap-bar", label: msg("Trap bar") },
  { value: "bench", label: msg("Bench") }, { value: "pull-up-bar", label: msg("Pull-up bar") },
  { value: "band", label: msg("Band") }, { value: "bodyweight", label: msg("Bodyweight") },
];
/** Row-subtitle equipment labels keep the prettify casing the rows have always shown. */
const ROW_EQUIPMENT_LABELS: Record<string, string> = {
  barbell: msg("Barbell"), dumbbell: msg("Dumbbell"), kettlebell: msg("Kettlebell"), cable: msg("Cable"),
  machine: msg("Machine"), "smith-machine": msg("Smith machine"), "ez-bar": msg("Ez bar"),
  "trap-bar": msg("Trap bar"), bench: msg("Bench"), "pull-up-bar": msg("Pull up bar"),
  band: msg("Band"), bodyweight: msg("Bodyweight"),
};
const muscleLabel = (m: string) => {
  const label = MUSCLE_OPTIONS.find(o => o.value === m)?.label;
  return label === undefined ? prettify(m) : t(label);
};
const equipmentLabel = (g: string) => {
  const label = EQUIPMENT_OPTIONS.find(o => o.value === g)?.label;
  return label === undefined ? prettify(g) : t(label);
};
const rowEquipmentLabel = (g: string) => {
  const label = ROW_EQUIPMENT_LABELS[g];
  return label === undefined ? prettify(g) : t(label);
};

/** Case- and diacritic-insensitive text for picker search ("cafe" finds "Café"). */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function ExercisePicker({ original, choose, confirmAdd, pain, onClose, title }:
  { original?: string; title?: string; choose?: (id: string) => void; confirmAdd?: (ids: string[]) => void;
    pain?: boolean; onClose?: () => void }) {
  const t = useT();
  const { data, today, setData } = useTraining();
  const [q, query] = useState("");
  const [gear, filter] = useState("");
  const [muscle, focus] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [menu, setMenu] = useState<"muscle" | "gear" | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customMuscle, setCustomMuscle] = useState<MuscleGroup>("chest");
  const [customGear, setCustomGear] = useState<Equipment>("barbell");
  const [customMenu, setCustomMenu] = useState<"muscle" | "gear" | null>(null);
  const multiple = !!confirmAdd;
  const source = byId.get(original ?? "");
  // Session history and the translated search text do not change as we type.
  const { painful, recentIds } = useMemo(() => {
    const cutoff = addDays(today, -13);
    const painful = new Set<string>();
    const recentIds = new Set<string>();
    const sessions = data.sessions.filter(s => !s.deletedAt)
      .sort((a, b) => (b.endedAt ?? b.date).localeCompare(a.endedAt ?? a.date));
    for (const session of sessions) {
      for (const ex of session.exercises) {
        recentIds.add(ex.exerciseId);
        if (session.date >= cutoff && ex.sets.some(set => set.pain)) painful.add(ex.exerciseId);
      }
    }
    return { painful, recentIds };
  }, [data.sessions, today]);
  const score = (e: Exercise) => source ? (e.pattern === source.pattern ? 40 : 0) + (e.primary.some(m => source.primary.includes(m)) ? 30 : 0) + (e.equipment[0] !== source.equipment[0] ? 10 : 0) : 0;
  const catalog = useMemo(() => allExercises({ customExercises: data.customExercises }), [data.customExercises]);
  const searchText = useMemo(() => new Map(catalog.map(e => [e.id, fold([
    e.name, e.id.startsWith("custom-") ? "" : t(e.name), ...e.primary.map(muscleLabel), ...e.primary,
    ...e.equipment.map(equipmentLabel), ...e.equipment,
  ].join(" "))])), [catalog, t]);
  const tokens = fold(q.trim()).split(/\s+/);
  const list = catalog.filter(e => e !== source && !painful.has(e.id) && !data.settings.excludedExercises.includes(e.id)
    && e.equipment.every(g => data.settings.equipment.includes(g)) && (!gear || e.equipment.some(g => g === gear))
    && (!muscle || e.primary.some(m => m === muscle)) && tokens.every(token => searchText.get(e.id)!.includes(token)))
    .sort((a, b) => score(b) - score(a));
  const subtitle = (e: Exercise) => `${e.primary.map(muscleLabel).join(", ")} · ${e.equipment.map(rowEquipmentLabel).join(", ")}`;
  const displayName = (e: Exercise) => e.id.startsWith("custom-") ? e.name : t(e.name);
  const toggleMenu = (which: "muscle" | "gear") => { haptic("medium"); setMenu(m => m === which ? null : which); };
  const toggleCustomMenu = (which: "muscle" | "gear") => { haptic("medium"); setCustomMenu(m => m === which ? null : which); };

  const available = new Map(list.map(e => [e.id, e]));
  const recent: Exercise[] = [];
  for (const id of recentIds) {
    const exercise = available.get(id);
    if (exercise) recent.push(exercise);
    if (recent.length === 5) break;
  }
  const recentSet = new Set(recent.map(e => e.id));
  const popular = POPULAR_IDS.map(id => recentSet.has(id) ? undefined : available.get(id)).filter((e): e is Exercise => !!e);
  const popularSet = new Set([...recentSet, ...popular.map(e => e.id)]);
  const rest = list.filter(e => !popularSet.has(e.id));

  const togglePick = (id: string) => {
    haptic("selection");
    setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  };

  const openCustom = () => {
    haptic("medium");
    setCustomName(q.trim());
    if (muscle && MUSCLE_OPTIONS.some(o => o.value === muscle)) setCustomMuscle(muscle as MuscleGroup);
    if (gear && EQUIPMENT_OPTIONS.some(o => o.value === gear)) setCustomGear(gear as Equipment);
    setCustomMenu(null);
    setCustomOpen(true);
  };

  const addCustom = () => {
    const e = customExercise({ name: customName, primary: customMuscle, equipment: customGear });
    if (!e) return;
    haptic("success");
    setData(d => addCustomExercise(d, e));
    setCustomOpen(false);
    setCustomName("");
    if (multiple) setPicked(p => p.includes(e.id) ? p : [...p, e.id]);
    else choose?.(e.id);
  };

  const row = (e: Exercise, animIndex = 0) => (
    <button key={e.id} type="button" className="tr-picker-row"
      data-selected={multiple ? picked.includes(e.id) : undefined}
      style={{ animationDelay: Math.min(animIndex * 8, 48) + "ms" }}
      aria-pressed={multiple ? picked.includes(e.id) : undefined} aria-label={displayName(e)}
      onClick={() => multiple ? togglePick(e.id) : choose?.(e.id)}>
      <ExerciseThumb exerciseId={e.id} size={44}/>
      <span className="tr-picker-name">{displayName(e)}
        <small>{e.id.startsWith("custom-") ? t("Custom · {subtitle}", { subtitle: subtitle(e) }) : subtitle(e)}</small></span>
      {multiple
        ? <span className="tr-pick-circle" aria-hidden="true"><Icon name="check" size={16}/></span>
        : <span className="tr-pick-circle tr-pick-plus" aria-hidden="true"><Icon name="plus" size={16}/></span>}
    </button>
  );

  const customRow = (
    <button type="button" className="tr-picker-customrow" aria-label={t("+ Custom exercise")} onClick={openCustom}>
      <span className="tr-picker-custom-plus" aria-hidden="true"><Icon name="plus" size={16}/></span>
      <span className="tr-picker-name">{t("Custom exercise")}<small>{t("Create your own exercise")}</small></span>
    </button>
  );

  if (customOpen) return <div className="tr-picker">
    <div className="tr-picker-head">
      <button type="button" className="tr-picker-x" aria-label={t("Back to exercises")}
        onClick={() => { haptic("selection"); setCustomMenu(null); setCustomOpen(false); }}><Icon name="close" size={20}/></button>
      <h2>{t("Custom exercise")}</h2>
      <span className="tr-picker-spacer" aria-hidden="true"/>
    </div>
    <div className="tr-picker-custom">
      <label className="tr-picker-custom-label" htmlFor="tr-custom-name">{t("Name")}</label>
      <input id="tr-custom-name" className="tr-picker-custom-name" aria-label={t("Name")} placeholder={t("Exercise name")}
        value={customName} onChange={e => setCustomName(e.target.value)} />
      <div className="tr-picker-custom-selects">
        <div className="tr-picker-custom-field">
          <p className="tr-picker-custom-label">{t("Main muscle")}</p>
          <FilterMenu label={t("Main muscle")} value={customMuscle} options={MUSCLE_OPTIONS.map(o => o.value)}
            display={muscleLabel} open={customMenu === "muscle"} onToggle={() => toggleCustomMenu("muscle")}
            onDismiss={() => setCustomMenu(null)}
            onPick={v => { setCustomMuscle(v as MuscleGroup); setCustomMenu(null); }}/>
        </div>
        <div className="tr-picker-custom-field">
          <p className="tr-picker-custom-label">{t("Equipment")}</p>
          <FilterMenu label={t("Equipment")} value={customGear} options={EQUIPMENT_OPTIONS.map(o => o.value)}
            display={equipmentLabel} open={customMenu === "gear"} onToggle={() => toggleCustomMenu("gear")}
            onDismiss={() => setCustomMenu(null)}
            onPick={v => { setCustomGear(v as Equipment); setCustomMenu(null); }}/>
        </div>
      </div>
      <button type="button" className="tr-primary tr-picker-custom-add" disabled={!customName.trim()} onClick={addCustom}>
        {t("Add exercise")}</button>
    </div>
  </div>;

  return <div className="tr-picker">
    <div className="tr-picker-head">
      {onClose && <button type="button" className="tr-picker-x" aria-label={t("Close")} onClick={onClose}><Icon name="close" size={20}/></button>}
      <h2>{title ?? (multiple ? t("Add exercise") : source ? t("Swap exercise") : t("Add exercise"))}</h2>
      <span className="tr-picker-spacer" aria-hidden="true"/>
    </div>
    {pain && <p>{t("Stop this movement. If it hurts, check in with a professional.")}</p>}
    <div className="tr-picker-search">
      <Icon name="search" size={20} className="tr-picker-search-icon"/>
      <input type="search" placeholder={t("Search exercises")} value={q} onChange={e => query(e.target.value)} aria-label={t("Search exercises")}/>
      {q && <button type="button" className="tr-picker-search-clear" aria-label={t("Clear search")}
        onClick={() => { haptic("light"); query(""); }}><Icon name="close" size={16}/></button>}
    </div>
    <div className="tr-picker-filters">
      <FilterMenu label={t("Muscles")} allLabel={t("All muscles")} value={muscle}
        options={[...new Set(catalog.flatMap(e => e.primary))]} open={menu === "muscle"}
        onToggle={() => toggleMenu("muscle")} onDismiss={() => setMenu(null)} onPick={v => { focus(v); setMenu(null); }}/>
      <FilterMenu label={t("Equipment")} allLabel={t("All equipment")} value={gear} options={equipment} open={menu === "gear"}
        onToggle={() => toggleMenu("gear")} onDismiss={() => setMenu(null)} onPick={v => { filter(v); setMenu(null); }}/>
    </div>
    <p className="tr-picker-count">{multiple
      ? t("{count, plural, one {# exercise} other {# exercises}} · {picked} selected", { count: list.length, picked: picked.length })
      : t("{count, plural, one {# exercise} other {# exercises}}", { count: list.length })}</p>
    <div className="tr-picker-list">
      {multiple ? <>
        {recent.length > 0 && <><h3 className="tr-picker-section">{t("Recent")}</h3>{recent.map((e, i) => row(e, i))}</>}
        {popular.length > 0 && <><h3 className="tr-picker-section">{t("Popular")}</h3>{popular.map((e, i) => row(e, i))}</>}
        {rest.length > 0 && <><h3 className="tr-picker-section">{t("All exercises")}</h3>{rest.map((e, i) => row(e, i))}</>}
      </> : list.map((e, i) => row(e, i))}
      {!list.length && <p className="tr-picker-empty">{q.trim()
        ? t("No exercises match “{query}”. Check your filters and Train settings.", { query: q.trim() })
        : t("No exercises match. Check your filters and Train settings.")}</p>}
      {customRow}
    </div>
    {multiple && picked.length > 0 && <div className="tr-picker-foot">
      <button type="button" className="tr-primary" onClick={() => { haptic("light"); confirmAdd(picked); }}>
        {t("Add {count, plural, one {# exercise} other {# exercises}}", { count: picked.length })}</button>
    </div>}
  </div>;
}
