import { useId } from "react";
import { haptic } from "../lib/haptics";
import { lineCalories, type PhotoMealLine } from "../lib/geminiVision";
import { Icon } from "./ui/Icon";

const STEP_GRAMS = 10;

export interface PhotoMealReviewProps {
  lines: PhotoMealLine[];
  mealLabel: string;
  photoUrl: string | null;
  onChange: (lines: PhotoMealLine[]) => void;
  onLog: (lines: PhotoMealLine[]) => void;
  /** Leave the review and pick foods by hand. */
  onPickManually: () => void;
  /** Optional line under the title, e.g. "You're offline". */
  note?: string;
  /** Subtitle override (default: "Photo estimate · check the grams"). */
  subtitle?: string;
}

/** "Here's what I see": one row per food Gemini found on the plate. Every row
 *  is a USDA food with editable grams; nothing logs until the person taps Log. */
export function PhotoMealReview({ lines, mealLabel, photoUrl, onChange, onLog, onPickManually, note, subtitle }: PhotoMealReviewProps) {
  const idPrefix = useId();
  const included = lines.filter((line) => line.include && line.food);
  const total = included.reduce((sum, line) => sum + (lineCalories(line) ?? 0), 0);

  const update = (index: number, patch: Partial<PhotoMealLine>) => {
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  return (
    <section className="photo-review" aria-labelledby={`${idPrefix}-title`} data-testid="photo-meal-review">
      <header className="photo-review-head">
        {photoUrl ? <img className="photo-review-thumb" src={photoUrl} alt="" /> : null}
        <div>
          <h3 id={`${idPrefix}-title`} className="photo-review-title">Here’s what I see</h3>
          <p className="photo-review-sub">{subtitle ?? "Photo estimate · check the grams"}</p>
          {note ? <p className="photo-review-sub" role="status">{note}</p> : null}
        </div>
      </header>

      <ul className="photo-review-list">
        {lines.map((line, index) => {
          const kcal = lineCalories(line);
          const rowId = `${idPrefix}-row-${index}`;
          return (
            <li key={`${line.seen}-${index}`} className={`photo-review-row${line.food ? "" : " is-unmatched"}`}>
              <label className="photo-review-check" htmlFor={rowId}>
                <input
                  id={rowId}
                  type="checkbox"
                  checked={line.include && line.food != null}
                  disabled={!line.food}
                  onChange={(event) => {
                    haptic("selection");
                    update(index, { include: event.target.checked });
                  }}
                />
                <span className="photo-review-name">
                  {line.food ? line.food.name : `No match for “${line.seen}”`}
                  {line.confidence < 0.4 && line.food ? <span className="photo-review-unsure">Not sure</span> : null}
                </span>
              </label>
              {line.food ? (
                <div className="photo-review-amount">
                  <button
                    type="button"
                    className="photo-review-step"
                    aria-label={`Less ${line.food.name}`}
                    onClick={() => update(index, { grams: Math.max(STEP_GRAMS, line.grams - STEP_GRAMS) })}
                  >
                    <Icon name="minus" size={16} />
                  </button>
                  <input
                    className="photo-review-grams"
                    inputMode="numeric"
                    aria-label={`${line.food.name} grams`}
                    value={line.grams}
                    onChange={(event) => {
                      const grams = Number(event.target.value.replace(/[^\d]/g, ""));
                      update(index, { grams: Number.isFinite(grams) ? Math.min(3000, grams) : 0 });
                    }}
                  />
                  <span className="photo-review-unit">g</span>
                  <button
                    type="button"
                    className="photo-review-step"
                    aria-label={`More ${line.food.name}`}
                    onClick={() => update(index, { grams: Math.min(3000, line.grams + STEP_GRAMS) })}
                  >
                    <Icon name="plus" size={16} />
                  </button>
                  <span className="photo-review-kcal">{kcal == null ? "—" : `${Math.round(kcal)} kcal`}</span>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <footer className="photo-review-foot">
        <button
          type="button"
          className="btn btn-primary photo-review-log"
          disabled={included.length === 0}
          onClick={() => {
            haptic("success");
            onLog(included);
          }}
        >
          {included.length === 0
            ? "Choose at least one food"
            : `Log ${included.length} ${included.length === 1 ? "item" : "items"} to ${mealLabel} · ${Math.round(total)} kcal`}
        </button>
        <button type="button" className="text-link photo-review-manual" onClick={onPickManually}>
          Not right? Pick foods myself
        </button>
      </footer>
    </section>
  );
}
