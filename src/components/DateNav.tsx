import { useAppState } from "../state/AppStateContext";
import { addDays, formatShort, isFuture, relativeLabel } from "../lib/dates";
import { ThemedIcon } from "./ui/ThemedIcon";
import { FieldIcon } from "./ui/FieldIcon";

/** Shared prev/next day navigation (design: "Selected diary date"). */
export function DateNav({ compact = false }: { compact?: boolean }) {
  const { state, dispatch } = useAppState();
  const date = state.selectedDate;
  return (
    <div className="date-row">
      <button type="button" className="date-arrow" aria-label="Previous day" onClick={() => dispatch({ type: "setDate", date: addDays(date, -1) })}>
        <ThemedIcon
          light="/design-assets/v4/e509f.svg"
          dark="/design-assets/v4/d7c92.svg"
          width={22}
          height={22}
          style={{ transform: "rotate(180deg)" }}
        />
      </button>
      <div className="date-button">
        <p className={`date-title${compact ? " date-title-compact" : ""}`}>
          <FieldIcon name="calendar" size={17} />
          {relativeLabel(date)} · {formatShort(date)}
        </p>
        {state.demo && <p className="date-sub">Sample diary</p>}
      </div>
      <button
        type="button"
        className="date-arrow"
        aria-label="Next day"
        disabled={isFuture(date)}
        onClick={() => dispatch({ type: "setDate", date: addDays(date, 1) })}
      >
        <ThemedIcon
          light="/design-assets/v4/eff3b.svg"
          dark="/design-assets/v4/1b921.svg"
          width={22}
          height={22}
        />
      </button>
    </div>
  );
}
