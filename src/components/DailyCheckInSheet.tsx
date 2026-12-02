import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../lib/haptics";
import {
  DAILY_CHECKIN_MOOD_LABELS,
  DAILY_CHECKIN_MOODS,
  DAILY_CHECKIN_NOTE_MAX,
  DAILY_CHECKIN_TAGS,
  type DailyCheckInMood,
  type DailyCheckInTag,
} from "../lib/dailyCheckIn";

/** Stroke mouths for Awful…Good. "Great" is a filled smile, drawn separately. */
const MOUTHS: Record<Exclude<DailyCheckInMood, 5>, string> = {
  1: "M12 29 Q20 21 28 29",
  2: "M14 28 Q20 24 26 28",
  3: "M14 27 H26",
  4: "M13 25 Q20 32 27 25",
};

/** Monochrome smiley. Colour comes from `currentColor`, so the caller sets the
 *  ink tone (muted when idle, full ink when selected). Decorative: the button
 *  that wraps it carries the accessible name. */
export function DailyCheckInFace({ mood, size = 36 }: { mood: DailyCheckInMood; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="14" cy="16" r="2" fill="currentColor" />
      <circle cx="26" cy="16" r="2" fill="currentColor" />
      {mood === 5 ? (
        <path d="M11 24 Q20 36 29 24 Z" fill="currentColor" />
      ) : (
        <path d={MOUTHS[mood]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      )}
    </svg>
  );
}

export interface DailyCheckInDraft {
  mood: DailyCheckInMood;
  tags: string[];
  note?: string;
}

export interface DailyCheckInSheetProps {
  /** Local date key the check-in belongs to (shown under the title). */
  date: string;
  /** Pre-selected face when the sheet came from a face on the band. Omitted = none selected. */
  initialMood?: DailyCheckInMood;
  initialTags?: readonly string[];
  initialNote?: string;
  /** True when this sheet edits an existing same-day entry. */
  editing?: boolean;
  /** Persist the draft. Returns an error message to show, or null on success. */
  onSave(draft: DailyCheckInDraft): string | null;
  onClose(): void;
}

function formatSheetDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

/** Bottom sheet for the daily check-in: five faces (none pre-selected unless
 *  opened from a face), optional tags and note, and a Save CTA. */
export function DailyCheckInSheet({
  date,
  initialMood,
  initialTags = [],
  initialNote = "",
  editing = false,
  onSave,
  onClose,
}: DailyCheckInSheetProps) {
  const titleId = useId();
  const dateId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [mood, setMood] = useState<DailyCheckInMood | null>(initialMood ?? null);
  const [tags, setTags] = useState<string[]>([...initialTags]);
  const [note, setNote] = useState(initialNote);
  const [error, setError] = useState<string | null>(null);

  // Move focus onto the dialog on open (screen readers announce its title),
  // and hand it back to whatever opened the sheet when it closes.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  const toggleTag = (tag: DailyCheckInTag | string) => {
    haptic("selection");
    setTags((current) => (current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag]));
  };

  const pickMood = (next: DailyCheckInMood) => {
    haptic("selection");
    setMood(next);
  };

  const save = () => {
    if (mood == null) return;
    const trimmed = note.trim();
    const result = onSave({ mood, tags, note: trimmed || undefined });
    if (result) {
      setError(result);
      return;
    }
    haptic("success");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  const sheet = (
    <div className="mike-checkin-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={sheetRef}
        className="mike-checkin-sheet"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={dateId}
        onKeyDown={onKeyDown}
      >
        <div className="mike-checkin-sheet__grabber" aria-hidden="true" />
        <h2 className="mike-checkin-sheet__title" id={titleId}>
          {editing ? "Edit today's check-in" : "How are you feeling?"}
        </h2>
        <p className="mike-checkin-sheet__date" id={dateId}>{formatSheetDate(date)}</p>

        <ul className="mike-checkin-sheet__faces" aria-label="Mood">
          {DAILY_CHECKIN_MOODS.map((value) => {
            const selected = mood === value;
            const label = DAILY_CHECKIN_MOOD_LABELS[value];
            return (
              <li key={value}>
                <button
                  type="button"
                  className="mike-checkin-sheet__face"
                  aria-pressed={selected}
                  aria-label={`${label}, ${value} of 5`}
                  onClick={() => pickMood(value)}
                >
                  <span className="mike-checkin-sheet__disc"><DailyCheckInFace mood={value} /></span>
                  <span className="mike-checkin-sheet__label" aria-hidden="true">{label}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <p className="mike-checkin-sheet__section-label">Add context (optional)</p>
        <ul className="mike-checkin-tags" aria-label="Context tags">
          {DAILY_CHECKIN_TAGS.map((tag) => (
            <li key={tag}>
              <button
                type="button"
                className="mike-checkin-tag"
                aria-pressed={tags.includes(tag)}
                onClick={() => toggleTag(tag)}
              >
                {tag}
              </button>
            </li>
          ))}
        </ul>

        <label className="mike-checkin-note">
          <span className="mike-checkin-sheet__section-label" style={{ margin: 0 }}>Note (optional)</span>
          <input
            className="mike-checkin-note__input"
            type="text"
            maxLength={DAILY_CHECKIN_NOTE_MAX}
            placeholder="Anything else about today"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>

        {error ? <p className="mike-checkin-sheet__error" role="alert">{error}</p> : null}

        <button type="button" className="mike-checkin-save" disabled={mood == null} onClick={save}>
          Save check-in
        </button>
      </div>
    </div>
  );

  // Portal to document.body inside the live app shell so WebKit's scroll-viewport
  // stacking context never lets .phone-bottom overlap the sheet, while keeping
  // inline rendering for SSR and standalone component tests.
  const portalTarget = typeof document !== "undefined" && document.querySelector(".phone-shell") ? document.body : null;
  return portalTarget ? createPortal(sheet, portalTarget) : sheet;
}
