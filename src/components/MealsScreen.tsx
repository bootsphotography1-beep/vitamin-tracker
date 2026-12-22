/** More > Meals: rename, reorder, add, hide or remove the person's meals (Figma "Extra meals", Dec 12 2026).
 *
 *  Hide (default meals) and Remove (added meals) act at once; the shared Undo toast is the safety net. Nothing here ever
 *  deletes a meal or its foods: both are an archive (see lib/diaryMeals.ts). Reorder works by drag (the grip) and, for
 *  keyboard and VoiceOver, by the "Move up" / "Move down" buttons that sit on the grip and show when focused. */

import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { t, useT } from "../i18n";
import {
  LAST_VISIBLE_HELPER,
  MAX_MEAL_NAME_LENGTH,
  MAX_VISIBLE_MEALS,
  MEAL_LIMIT_HELPER,
  MEAL_NAME_ERRORS,
  addMeal,
  archiveMeal,
  getMealConfig,
  isDefaultMealId,
  mealIconSpec,
  mealName,
  mealStatus,
  mealTag,
  moveMeal,
  moveMealBy,
  newMealId,
  nextMealName,
  renameMeal,
  restoreMeal,
  saveMealConfig,
  validateMealName,
  type MealId,
} from "../lib/diaryMeals";
import { trackEvent } from "../lib/analytics";
import { haptic } from "../lib/haptics";
import { displayMealName } from "../lib/mealDisplay";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { MoPageHead } from "./more/MoreUi";
import { Icon } from "./ui/Icon";
import { MotionSheet } from "./motion/MotionSheet";
import { useUndoToast } from "./motion/UndoToast";
import "../styles/meals-manager.css";

/** Where the name sheet is: renaming a meal, or naming a new one that is only added on Save. */
type NameTarget = { kind: "rename"; id: MealId } | { kind: "add"; id: MealId };

const countLabel = (n: number) => t("{n, plural, one {# meal} other {# meals}}", { n });
export { countLabel as mealCountLabel };

export function MealsScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const meals = useDiaryMeals();
  const { config, visible, archived } = meals;
  const { showUndoToast } = useUndoToast();
  const [target, setTarget] = useState<NameTarget | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const helperId = useId();
  const reportedOpen = useRef(false);

  useEffect(() => {
    if (reportedOpen.current) return;
    reportedOpen.current = true;
    trackEvent("meals_settings_opened");
  }, []);

  // Open at the top, not at the More page's scroll position.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const viewport = document.querySelector<HTMLElement>(".scroll-viewport");
      if (viewport && typeof viewport.scrollTo === "function") viewport.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const now = () => new Date().toISOString();
  const atLimit = visible.length >= MAX_VISIBLE_MEALS;
  const onlyOne = visible.length <= 1;

  const openSheet = (next: NameTarget) => {
    setTarget(next);
    setSheetOpen(true);
  };

  const move = (id: MealId, delta: -1 | 1) => {
    const result = moveMealBy(getMealConfig(), id, delta, now());
    if (!result.ok) return;
    saveMealConfig(result.config);
    haptic("selection");
    trackEvent("meals_reordered");
  };

  const dropAt = (id: MealId, toIndex: number) => {
    const result = moveMeal(getMealConfig(), id, toIndex, now());
    if (!result.ok) return;
    saveMealConfig(result.config);
    haptic("light");
    trackEvent("meals_reordered");
  };

  const archive = (id: MealId) => {
    const isDefault = isDefaultMealId(id);
    const result = archiveMeal(getMealConfig(), id, now());
    if (!result.ok) return;
    const saved = saveMealConfig(result.config);
    haptic("light");
    trackEvent("meal_removed", { meal_count: saved.meals.filter((m) => m.archivedAt == null).length });
    showUndoToast({
      message: isDefault ? t("Meal hidden") : t("Meal removed"),
      variant: "wide",
      onUndo: () => {
        const back = restoreMeal(getMealConfig(), id, now(), { inPlace: true });
        if (back.ok) saveMealConfig(back.config);
      },
    });
  };

  const restore = (id: MealId) => {
    const result = restoreMeal(getMealConfig(), id, now());
    if (!result.ok) return;
    saveMealConfig(result.config);
    haptic("light");
  };

  const startAdd = () => {
    if (atLimit) return;
    haptic("light");
    openSheet({ kind: "add", id: newMealId() });
  };

  const save = (raw: string): boolean => {
    if (!target) return false;
    const current = getMealConfig();
    if (target.kind === "add") {
      const added = addMeal(current, now(), target.id);
      if (!added.ok) return false;
      const checked = validateMealName(current, null, raw);
      if (!checked.ok) return false;
      let next = added.config;
      if (checked.name !== nextMealName(current)) {
        const renamed = renameMeal(next, target.id, checked.name, now());
        if (!renamed.ok) return false;
        next = renamed.config;
      }
      const saved = saveMealConfig(next);
      trackEvent("meal_added", { meal_count: saved.meals.filter((m) => m.archivedAt == null).length });
      haptic("light");
      return true;
    }
    if (mealName(current, target.id) !== raw.trim()) {
      const result = renameMeal(current, target.id, raw, now());
      if (!result.ok) return false;
      saveMealConfig(result.config);
      trackEvent("meal_renamed", { is_default: isDefaultMealId(target.id) });
      haptic("light");
    }
    return true;
  };

  const closeSheet = () => setSheetOpen(false);

  // The row of a meal that is being added shows while its name sheet is open (Figma 05), but is only saved on Save.
  const draftId = target?.kind === "add" && sheetOpen ? target.id : null;

  return (
    <div className="mo-page meals-page" data-testid="meals-screen">
      <MoPageHead title={t("Meals")} onBack={() => { haptic("light"); onBack(); }} intro={t("Drag to reorder. Changes apply to every day.")} />

      <ul className="meals-card" aria-label={t("Your meals")} data-testid="meals-list">
        {visible.map((meal, index) => (
          <MealRow
            key={meal.id}
            id={meal.id}
            name={mealName(config, meal.id)}
            index={index}
            count={visible.length}
            isDefault={isDefaultMealId(meal.id)}
            hideDisabled={onlyOne}
            describedBy={onlyOne ? helperId : undefined}
            onMove={move}
            onDrop={dropAt}
            onRename={() => openSheet({ kind: "rename", id: meal.id })}
            onArchive={() => archive(meal.id)}
          />
        ))}
        {draftId ? (
          <li className="meals-row" data-new="true" data-testid="meals-draft-row">
            <MealTile id={draftId} />
            <span className="meals-name">{displayMealName(nextMealName(config))}</span>
          </li>
        ) : null}
      </ul>
      {onlyOne ? <p id={helperId} className="meals-helper" data-testid="meals-last-visible">{t(LAST_VISIBLE_HELPER)}</p> : null}

      <button type="button" className="meals-add" onClick={startAdd} disabled={atLimit} aria-describedby={atLimit ? `${helperId}-limit` : undefined}>
        <Icon name="plus" size={20} />
        <span>{t("Add meal")}</span>
      </button>
      {atLimit ? <p id={`${helperId}-limit`} className="meals-helper meals-helper--center" data-testid="meals-limit">{t(MEAL_LIMIT_HELPER)}</p> : null}

      {archived.length > 0 ? (
        <section className="meals-archived" aria-labelledby={`${helperId}-archived`}>
          <h2 id={`${helperId}-archived`} className="meals-section-title">{t("Hidden and removed meals")}</h2>
          <ul className="meals-card meals-card--quiet" data-testid="meals-archived-list">
            {archived.map((meal) => {
              const name = mealName(config, meal.id);
              const tag = mealTag(mealStatus(config, meal.id));
              return (
                <li className="meals-row meals-row--archived" key={meal.id}>
                  <MealTile id={meal.id} />
                  <span className="meals-name">{displayMealName(name)}</span>
                  {tag ? <span className="meals-tag">{tag}</span> : null}
                  <button
                    type="button"
                    className="meals-pill meals-pill--restore"
                    disabled={atLimit}
                    aria-label={t("Restore, {name}", { name: displayMealName(name) })}
                    onClick={() => restore(meal.id)}
                  >
                    {t("Restore")}
                  </button>
                </li>
              );
            })}
          </ul>
          {atLimit ? <p className="meals-helper" data-testid="meals-restore-paused">{t("Restore is paused at 10 meals.")}</p> : null}
        </section>
      ) : null}

      <NameSheet
        open={sheetOpen}
        title={target?.kind === "add" ? t("New meal") : t("Rename meal")}
        initial={target ? (target.kind === "add" ? nextMealName(config) : mealName(config, target.id)) : ""}
        validate={(raw) => (target ? validateMealName(config, target.kind === "add" ? null : target.id, raw) : { ok: false, error: "empty" })}
        onSave={save}
        onClose={closeSheet}
        onExited={() => setTarget(null)}
      />
    </div>
  );
}

function MealTile({ id }: { id: MealId }) {
  const spec = mealIconSpec(id);
  return (
    <span className="meal-icon meals-tile" data-slot={spec.slot} aria-hidden="true">
      <Icon name={spec.icon} size={20} />
    </span>
  );
}

interface MealRowProps {
  id: MealId;
  name: string;
  index: number;
  count: number;
  isDefault: boolean;
  hideDisabled: boolean;
  describedBy: string | undefined;
  onMove: (id: MealId, delta: -1 | 1) => void;
  onDrop: (id: MealId, toIndex: number) => void;
  onRename: () => void;
  onArchive: () => void;
}

function MealRow({ id, name, index, count, isDefault, hideDisabled, describedBy, onMove, onDrop, onRename, onArchive }: MealRowProps) {
  const t = useT();
  const rowRef = useRef<HTMLLIElement>(null);
  const drag = useRef<{ startY: number; pointerId: number; height: number; slot: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState<number | null>(null);

  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return; // Move up / down are plain presses, not a drag
    const height = rowRef.current?.offsetHeight || 46;
    drag.current = { startY: event.clientY, pointerId: event.pointerId, height, slot: 0, moved: false };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* no pointer capture (tests): the drag still tracks moves on the handle */
    }
    setOffset(0);
  };
  const dragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    const min = -index * d.height;
    const max = (count - 1 - index) * d.height;
    const next = Math.max(min, Math.min(max, event.clientY - d.startY));
    if (!d.moved) {
      // Pick-up: the first real move of the drag, not the press itself (a tap
      // on the grip that goes nowhere stays silent).
      if (next === 0) return;
      d.moved = true;
      d.slot = Math.round(next / d.height);
      haptic("medium");
      setOffset(next);
      return;
    }
    // One tick per slot crossed, not per frame of the drag.
    const slot = Math.round(next / d.height);
    if (slot !== d.slot) {
      d.slot = slot;
      haptic("selection");
    }
    setOffset(next);
  };
  const end = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    const delta = commit ? Math.round((event.clientY - d.startY) / d.height) : 0;
    setOffset(null);
    if (delta !== 0) onDrop(id, index + delta);
  };

  return (
    <li
      ref={rowRef}
      className="meals-row"
      data-dragging={offset !== null ? "true" : undefined}
      style={offset !== null ? { transform: `translateY(${offset}px)` } : undefined}
      data-testid={`meals-row-${id}`}
    >
      <div
        className="meals-grip"
        role="group"
        aria-label={t("{name}, reorder", { name: displayMealName(name) })}
        onPointerDown={start}
        onPointerMove={dragMove}
        onPointerUp={(event) => end(event, true)}
        onPointerCancel={(event) => end(event, false)}
      >
        <span className="meals-grip-dots" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
        </span>
        <button type="button" className="meals-move" aria-label={t("Move up")} disabled={index === 0} onClick={() => onMove(id, -1)}>
          <Icon name="chevronUp" size={16} />
        </button>
        <button type="button" className="meals-move" aria-label={t("Move down")} disabled={index === count - 1} onClick={() => onMove(id, 1)}>
          <Icon name="chevronDown" size={16} />
        </button>
      </div>
      <MealTile id={id} />
      <span className="meals-name">{displayMealName(name)}</span>
      <button type="button" className="meals-pencil" aria-label={t("Rename {name}", { name: displayMealName(name) })} onClick={onRename}>
        <Icon name="edit" size={16} />
      </button>
      <button
        type="button"
        className="meals-pill"
        disabled={hideDisabled}
        aria-describedby={describedBy}
        aria-label={isDefault ? t("Hide meal, {name}", { name: displayMealName(name) }) : t("Remove meal, {name}", { name: displayMealName(name) })}
        onClick={onArchive}
      >
        {isDefault ? t("Hide meal") : t("Remove meal")}
      </button>
    </li>
  );
}

interface NameSheetProps {
  open: boolean;
  title: string;
  initial: string;
  validate: (raw: string) => { ok: true; name: string } | { ok: false; error: keyof typeof MEAL_NAME_ERRORS };
  /** Returns true when saved (the sheet then closes). */
  onSave: (raw: string) => boolean;
  onClose: () => void;
  onExited: () => void;
}

function NameSheet({ open, title, initial, validate, onSave, onClose, onExited }: NameSheetProps) {
  const titleId = useId();
  return (
    <MotionSheet open={open} onClose={onClose} onExited={onExited} aria-labelledby={titleId} data-testid="meal-name-sheet">
      <NameForm titleId={titleId} title={title} initial={initial} validate={validate} onSave={onSave} onClose={onClose} />
    </MotionSheet>
  );
}

function NameForm({ titleId, title, initial, validate, onSave, onClose }: Omit<NameSheetProps, "open" | "onExited"> & { titleId: string }) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [done, setDone] = useState(false); // saved: the sheet is closing, so the new name must not read as a duplicate of itself
  const checked = validate(value);
  const error = checked.ok || done ? null : MEAL_NAME_ERRORS[checked.error];
  const tooLong = !checked.ok && checked.error === "tooLong";

  // The field opens with the whole name selected, so typing replaces it.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
  }, []);

  const submit = () => {
    if (!checked.ok || done) return;
    if (onSave(value)) {
      setDone(true);
      onClose();
    }
  };

  return (
    <form
      className="meals-sheet"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <h2 id={titleId} className="meals-sheet-title">{title}</h2>
      <input
        ref={inputRef}
        className="meals-input"
        type="text"
        value={value}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="done"
        aria-label={t("Meal name")}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        data-invalid={error ? "true" : undefined}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="meals-sheet-meta">
        <span id={errorId} className="meals-error" role={error ? "alert" : undefined}>{error}</span>
        <span className="meals-counter" data-over={tooLong ? "true" : undefined} aria-hidden="true">
          {value.length}/{MAX_MEAL_NAME_LENGTH}
        </span>
      </div>
      <button type="submit" className="meals-save" disabled={!checked.ok || done}>{t("Save")}</button>
      <button type="button" className="meals-cancel" onClick={onClose}>{t("Cancel")}</button>
    </form>
  );
}
