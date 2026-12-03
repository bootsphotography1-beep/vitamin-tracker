import { useId } from "react";
import type { NoteLoggedItem, NoteLogRef } from "../lib/mikeNotes";
import { labelMeal } from "../state/AppStateContext";
import { FieldIcon } from "./ui/FieldIcon";
import "../styles/mike-notes.css";

export interface NoteLoggedDropdownProps {
  log: NoteLogRef;
  /** The items still present in the diary (the note never claims more). */
  items: readonly NoteLoggedItem[];
  open: boolean;
  /** True only for the one that was just logged: it slides open on mount. */
  appear?: boolean;
  onToggle: () => void;
  onEditPortions: (item: NoteLoggedItem) => void;
  onUndo: () => void;
}

function kcalText(value: number | null): string | null {
  return value == null ? null : `${Math.round(value).toLocaleString()} kcal`;
}

/** "Logged to Breakfast · 344 kcal" block under the line that logged food.
 *  Accent-soft fill, no border; the body slides open (height 0 → auto). */
export function NoteLoggedDropdown({
  log,
  items,
  open,
  appear = false,
  onToggle,
  onEditPortions,
  onUndo,
}: NoteLoggedDropdownProps) {
  const bodyId = useId();
  const total = log.totalKcal ?? (
    items.length > 0 && items.every((item) => item.kcal != null)
      ? items.reduce((sum, item) => sum + (item.kcal ?? 0), 0)
      : null
  );
  const totalText = kcalText(total);
  const meal = labelMeal(log.meal);

  return (
    <div className={`mike-note-logged-wrap${appear ? " is-appearing" : ""}`} data-testid="note-logged">
      <div className={`mike-note-logged${open ? " is-open" : ""}`} data-open={open ? "true" : "false"}>
        <button
          type="button"
          className="mike-note-logged-head"
          aria-expanded={open}
          aria-controls={bodyId}
          data-testid="note-logged-toggle"
          onClick={onToggle}
        >
          <span className="mike-note-logged-check"><FieldIcon name="check" size={16} /></span>
          <span className="mike-note-logged-title">Logged to {meal}</span>
          {totalText ? <span className="mike-note-logged-kcal">{totalText}</span> : null}
          <svg
            className="mike-note-logged-chevron"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        <div id={bodyId} className="mike-note-logged-body" aria-hidden={open ? undefined : true}>
          <div className="mike-note-logged-body-inner">
            <ul className="mike-note-logged-items">
              {items.map((item) => (
                <li key={item.entryId}>
                  <button
                    type="button"
                    className="mike-note-logged-item"
                    tabIndex={open ? 0 : -1}
                    aria-label={`Edit portion of ${item.name}`}
                    data-testid="note-logged-item"
                    onClick={() => onEditPortions(item)}
                  >
                    <span className="mike-note-logged-name">{item.name}</span>
                    <span className="mike-note-logged-portion">
                      {item.portion}
                      {item.kcal != null ? ` · ${Math.round(item.kcal)} kcal` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mike-note-logged-actions">
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                data-testid="note-logged-edit"
                onClick={() => items[0] && onEditPortions(items[0])}
              >
                Edit portions
              </button>
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                data-testid="note-logged-undo"
                onClick={onUndo}
              >
                Undo
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
