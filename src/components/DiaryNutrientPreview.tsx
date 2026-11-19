import type { DiaryNutrientPreviewModel } from "./diaryNutrientPreviewModel";
import "../styles/mike-daily-flow.css";

/** The Diary's compact daily-nutrient card
 *  (docs/design/mike-daily-flow/README.md · "Diary, confirmation, and charts").
 *
 *  One card carries the day's energy, the grams the day actually holds for
 *  the three macros, and three small readings — fiber, iron and vitamin C —
 *  each with its own track. "See all" opens the full nutrient list.
 *
 *  The card never invents a number: an amount no logged food reported reads
 *  as a dash over a neutral track, and the below / reached colours are the
 *  ones the full nutrient list already uses. */
export interface DiaryNutrientPreviewProps {
  model: DiaryNutrientPreviewModel;
  /** Open the full nutrient list for the selected day. */
  onSeeAll: () => void;
}

export function DiaryNutrientPreview({ model, onSeeAll }: DiaryNutrientPreviewProps) {
  return (
    <section className="mike-daily-card" aria-label="Daily nutrients" data-testid="diary-nutrient-preview">
      <div className="mike-daily-card-head">
        <h2 className="mike-daily-card-title">Daily nutrients</h2>
        <button
          type="button"
          className="mike-daily-card-see-all"
          aria-label="See all daily nutrients"
          onClick={onSeeAll}
        >
          <span>See all</span>
          <span className="mike-daily-card-chevron" aria-hidden="true">
            ›
          </span>
        </button>
      </div>

      <div className="mike-daily-card-energy">
        <p className="mike-daily-card-kcal">{model.energyText}</p>
        <p className="mike-daily-card-macros">{model.macroLine}</p>
      </div>

      <div className="mike-daily-card-readings">
        {model.readings.map((reading) => (
          <div
            key={reading.id}
            className="mike-daily-reading"
            data-nutrient={reading.id}
            data-status={reading.status}
            data-partial={reading.partial ? "true" : undefined}
            title={reading.partial ? "Partial food data" : undefined}
          >
            <p className="mike-daily-reading-label">{reading.label}</p>
            <p className="mike-daily-reading-amount" title={reading.text}>
              {reading.text}
            </p>
            <span className="mike-daily-reading-track" role="presentation">
              <span
                className={`mike-daily-reading-fill is-${reading.status}`}
                style={{ width: `${reading.fill * 100}%` }}
              />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
