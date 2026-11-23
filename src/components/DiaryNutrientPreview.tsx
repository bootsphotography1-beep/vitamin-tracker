import type { DiaryNutrientPreviewModel, DiaryPreviewReading } from "./diaryNutrientPreviewModel";
import "../styles/mike-daily-flow.css";

/** The Diary's Crisp Clinical Daylight nutrient console
 *  (Hevy × MacroFactor macro clarity + Cronometer micronutrient coverage). */
export interface DiaryNutrientPreviewProps {
  model: DiaryNutrientPreviewModel;
  hasEntries: boolean;
  referenceLabel: string;
  /** Open the full nutrient list for the selected day. */
  onSeeAll: () => void;
}

function ReadingCell({ reading }: { reading: DiaryPreviewReading }) {
  return (
    <div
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
          style={{ width: `${Math.max(reading.fill * 100, reading.fill > 0 ? 4 : 0)}%` }}
        />
      </span>
    </div>
  );
}

export function DiaryNutrientPreview({ model, hasEntries, referenceLabel, onSeeAll }: DiaryNutrientPreviewProps) {
  const allReadings = [...model.readings, ...model.extendedReadings];
  const hasMacroBar = model.macroSegments.some((seg) => seg.sharePercent > 0);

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
        <p className="mike-daily-card-kcal">
          {model.energyText.replace(/ kcal$/, "")} <span>kcal</span>
        </p>
        <p className="mike-daily-card-macros sr-only">{model.macroLine}</p>
      </div>

      {/* MacroFactor-inspired proportional 3-macro bar + tabular columns */}
      <div className="mike-macro-console">
        <div className="mike-macro-bar" role="presentation">
          {hasMacroBar ? (
            model.macroSegments.map((seg) =>
              seg.sharePercent > 0 ? (
                <span
                  key={seg.id}
                  className={`mike-macro-bar-seg is-${seg.slug}`}
                  style={{ width: `${seg.sharePercent}%` }}
                />
              ) : null,
            )
          ) : (
            <span className="mike-macro-bar-empty" />
          )}
        </div>
        <div className="mike-macro-cols">
          {model.macroSegments.map((seg) => (
            <div key={seg.id} className="mike-macro-col" data-macro={seg.id}>
              <span className="mike-macro-col-label">
                <span className={`mike-macro-dot is-${seg.slug}`} aria-hidden="true" />
                {seg.label}
              </span>
              <span className="mike-macro-col-value">{seg.gramsText}</span>
            </div>
          ))}
        </div>
      </div>

      <hr className="mike-daily-divider" />

      {/* Cronometer-depth 6-micronutrient coverage strip */}
      <div className="mike-daily-card-readings mike-daily-card-readings--micro">
        {allReadings.map((reading) => (
          <ReadingCell key={reading.id} reading={reading} />
        ))}
      </div>

      <div className="mike-daily-card-foot">
        <p className="mike-daily-reference">{referenceLabel}</p>
        {!hasEntries || model.hasMissingAmounts ? (
          <p className="mike-daily-reference">
            {hasEntries ? "A dash means no foods reported an amount." : "Nothing logged for this day yet."}
          </p>
        ) : null}
      </div>
    </section>
  );
}
