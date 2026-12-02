import { useEffect, useState } from "react";
import { haptic } from "../lib/haptics";
import {
  DAILY_CHECKIN_CHANGED_EVENT,
  DAILY_CHECKIN_MOOD_LABELS,
  DAILY_CHECKIN_MOODS,
  findDailyCheckIn,
  isMiddayCheckInWindow,
  localDayKey,
  summarizeDailyCheckIn,
  upsertDailyCheckIn,
  type DailyCheckInEntry,
  type DailyCheckInMood,
} from "../lib/dailyCheckIn";
import { readDailyCheckIns, writeDailyCheckIns } from "../lib/storage";
import { DailyCheckInFace, DailyCheckInSheet, type DailyCheckInDraft } from "./DailyCheckInSheet";
import { MikeFigure } from "./motion/MikeFigure";

/** Which of the three Today states to show. */
export type DailyCheckInBandView = "midday" | "compact" | "summary";

export function dailyCheckInBandView(entry: DailyCheckInEntry | undefined, now: Date): DailyCheckInBandView {
  if (entry) return "summary";
  return isMiddayCheckInWindow(now) ? "midday" : "compact";
}

export interface DailyCheckInBandBodyProps {
  view: DailyCheckInBandView;
  /** Today's saved entry, when the view is "summary". */
  entry?: DailyCheckInEntry;
  /** A quick face was tapped: open the sheet with that face selected. */
  onPickMood(mood: DailyCheckInMood): void;
  /** Open the sheet with nothing selected (compact prompt). */
  onOpen(): void;
  /** Edit today's saved entry. */
  onEdit(): void;
}

/** Presentational body for the three Today states. No storage, no clock. */
export function DailyCheckInBandBody({ view, entry, onPickMood, onOpen, onEdit }: DailyCheckInBandBodyProps) {
  if (view === "summary" && entry) {
    return (
      <div className="mike-checkin-summary" role="group" aria-label="Today's check-in">
        <span className="mike-checkin-summary__face" aria-hidden="true">
          <DailyCheckInFace mood={entry.mood} size={24} />
        </span>
        <p className="mike-checkin-summary__text">
          <span className="mike-checkin-visually-hidden">Today's check-in: </span>
          {summarizeDailyCheckIn(entry)}
        </p>
        <button type="button" className="mike-checkin-summary__edit" onClick={onEdit} aria-label="Edit today's check-in">
          Edit
        </button>
      </div>
    );
  }

  if (view === "compact") {
    return (
      <button type="button" className="mike-checkin-row" onClick={onOpen}>
        <span>How are you feeling today?</span>
        <svg className="mike-checkin-row__chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9 6 L15 12 L9 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    );
  }

  return (
    <section className="mike-checkin-band" aria-labelledby="mike-checkin-midday-title">
      <div className="mike-checkin-band__head">
        <MikeFigure expression="curious" size={60} />
        <div className="mike-checkin-band__copy">
          <p className="mike-checkin-eyebrow">Midday check-in</p>
          <h2 className="mike-checkin-title" id="mike-checkin-midday-title">How are you feeling today?</h2>
        </div>
      </div>
      <ul className="mike-checkin-faces" aria-label="Quick check-in">
        {DAILY_CHECKIN_MOODS.map((mood) => (
          <li key={mood}>
            <button
              type="button"
              className="mike-checkin-face"
              aria-label={`${DAILY_CHECKIN_MOOD_LABELS[mood]}, ${mood} of 5`}
              onClick={() => onPickMood(mood)}
            >
              <span className="mike-checkin-face__disc"><DailyCheckInFace mood={mood} /></span>
              <span className="mike-checkin-face__label" aria-hidden="true">{DAILY_CHECKIN_MOOD_LABELS[mood]}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface SheetState {
  initialMood?: DailyCheckInMood;
  initialTags: string[];
  initialNote: string;
  editing: boolean;
}

/** The Today check-in. Reads and writes today's entry in bloom:v1, keeps one
 *  entry per day, and collapses to a summary once answered. Mount it on Today
 *  (Ticket 4); it needs no props. `now` is only for previews and tests. */
export function DailyCheckInBand({ now: nowOverride }: { now?: Date } = {}) {
  const [clock, setClock] = useState(() => new Date());
  const [entries, setEntries] = useState<DailyCheckInEntry[]>(() => readDailyCheckIns());
  const [sheet, setSheet] = useState<SheetState | null>(null);

  useEffect(() => {
    if (nowOverride) return;
    const timer = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [nowOverride]);

  useEffect(() => {
    const refresh = () => setEntries(readDailyCheckIns());
    window.addEventListener(DAILY_CHECKIN_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(DAILY_CHECKIN_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const now = nowOverride ?? clock;
  const today = localDayKey(now);
  const entry = findDailyCheckIn(entries, today);
  const view = dailyCheckInBandView(entry, now);

  const openSheet = (initialMood?: DailyCheckInMood) =>
    setSheet({ initialMood, initialTags: [], initialNote: "", editing: false });

  const onEdit = () => {
    if (!entry) return;
    setSheet({ initialMood: entry.mood, initialTags: entry.tags, initialNote: entry.note ?? "", editing: true });
  };

  const onSave = (draft: DailyCheckInDraft): string | null => {
    const next = upsertDailyCheckIn(readDailyCheckIns(), { date: today, ...draft }, Date.now());
    const error = writeDailyCheckIns(next);
    if (error) return error;
    setEntries(next);
    setSheet(null);
    return null;
  };

  return (
    <>
      <DailyCheckInBandBody
        view={view}
        entry={entry}
        onPickMood={(mood) => {
          haptic("selection");
          openSheet(mood);
        }}
        onOpen={() => openSheet()}
        onEdit={onEdit}
      />
      {sheet ? (
        <DailyCheckInSheet
          key={`${today}-${sheet.editing ? "edit" : "new"}-${sheet.initialMood ?? "none"}`}
          date={today}
          initialMood={sheet.initialMood}
          initialTags={sheet.initialTags}
          initialNote={sheet.initialNote}
          editing={sheet.editing}
          onSave={onSave}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}
