import sprigLight from "@/assets/sprig-light.svg";
import sprigDark from "@/assets/sprig-dark.svg";

export interface AskMikeRow {
  id: string;
  name: string;
  value: string;
  /** Protein in grams; the bar is relative to the largest row. */
  grams: number;
}

export interface AskMikeExampleProps {
  label: string;
  question: string;
  answer: string;
  rows: readonly AskMikeRow[];
}

/**
 * The illustrative Ask Mike exchange: the user's question, then Sprig's answer
 * with one protein bar per food. Purely presentational: all copy arrives via
 * props from the message catalog. The example is illustrative, not user data.
 * Sprig is the app's own avatar art (a face crop of the happy pose), swapped
 * between its light and dark files by the `dark` class on <html>.
 */
export function AskMikeExample({ label, question, answer, rows }: AskMikeExampleProps) {
  const largest = Math.max(...rows.map((row) => row.grams), 0);
  return (
    <div className="ask" role="group" aria-label={label}>
      <p className="ask-question">{question}</p>
      <div className="ask-answer">
        <span className="ask-avatar" aria-hidden="true">
          <img className="ask-art ask-art--light" src={sprigLight} alt="" draggable={false} />
          <img className="ask-art ask-art--dark" src={sprigDark} alt="" draggable={false} />
        </span>
        <p className="ask-answer-text">{answer}</p>
      </div>
      <ul className="ask-rows">
        {rows.map((row) => (
          <li key={row.id} className="ask-row">
            <span className="ask-name">{row.name}</span>
            <span className="ask-track" aria-hidden="true">
              <span
                className="ask-fill"
                style={{ width: `${largest > 0 ? (row.grams / largest) * 100 : 0}%` }}
              />
            </span>
            <span className="ask-value tabular">{row.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default AskMikeExample;
