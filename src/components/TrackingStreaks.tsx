import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useAppState, type AppState, type LogReward } from "../state/AppStateContext";
import { changedCounters, getTrackingStreaks, nextStreakBoundary } from "../lib/trackingStreaks";
import "../styles/mike-streaks.css";

const NO_PULSE = { days: false, meals: false };

/** Read the save signal defensively.
 *
 *  The signal lives on AppState (`logReward`), owned by the animation
 *  worker. It is read through the shared type but accessed structurally, so
 *  a missing field is simply "no reward" and the counters keep working
 *  whatever the state happens to carry. */
function readLogReward(state: AppState): LogReward | null {
  const raw = (state as { logReward?: LogReward | null }).logReward;
  if (!raw || typeof raw.id !== "string" || !Array.isArray(raw.entryIds)) return null;
  return raw;
}

/** The local zone signature: it changes when the device moves to another
 *  zone or crosses a DST boundary. */
function zoneSignature(): string {
  let zone = "";
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    zone = "";
  }
  return `${zone}|${new Date().getTimezoneOffset()}`;
}

/** Mike's two live counters on the Diary home (design: 87:1680).
 *
 *  Both are a pure projection of the saved diary — no separate streak
 *  database, no draft, no planned meal and no sample data. The clock is
 *  injected into the algorithm, so the numbers follow the device's local
 *  calendar, and the counters always describe TODAY even when an older
 *  diary day is being browsed. */
export function TrackingStreaks() {
  const { state } = useAppState();
  const entries = state.diary;
  const reward = readLogReward(state);

  const [now, setNow] = useState(() => new Date());
  const [pulse, setPulse] = useState(NO_PULSE);
  const [helpOpen, setHelpOpen] = useState(false);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  // The reward ids already handled in this session. A reward that was ALREADY
  // set when this view mounted must not pulse: reopening the Diary is not a
  // new save. A repeated id is the same event, so it never pulses twice.
  const seenRewardIdsRef = useRef<Set<string>>(new Set(reward ? [reward.id] : []));
  const restoreFocusRef = useRef(false);

  const streaks = useMemo(() => getTrackingStreaks(entries, now), [entries, now]);

  /* ---- the clock ---------------------------------------------------- */
  // The view needs the next local boundary (a slot cutoff or midnight), not
  // a poll: one timer wakes the counters exactly when a value can change.
  const boundaryTimerRef = useRef<number | null>(null);
  const scheduleBoundaryRef = useRef<() => void>(() => {});

  useEffect(() => {
    const schedule = () => {
      if (boundaryTimerRef.current != null) window.clearTimeout(boundaryTimerRef.current);
      const current = new Date();
      const boundary = nextStreakBoundary(current);
      const delay = Math.max(0, boundary.getTime() - current.getTime()) + 250;
      boundaryTimerRef.current = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, delay);
    };
    scheduleBoundaryRef.current = schedule;
    schedule();
    return () => {
      if (boundaryTimerRef.current != null) window.clearTimeout(boundaryTimerRef.current);
      boundaryTimerRef.current = null;
    };
  }, []);

  // Foreground, focus and resume: the app can have been suspended for hours,
  // so the counters are read again from the clock, not from a cached value.
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("resume", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("resume", refresh);
    };
  }, []);

  // A timezone change (or a DST change) moves the local day under the
  // counters. The zone signature is checked on a slow tick; when it changes
  // the clock is read again and the boundary timer is re-armed for the new
  // local day.
  useEffect(() => {
    let signature = zoneSignature();
    const timer = window.setInterval(() => {
      const next = zoneSignature();
      if (next === signature) return;
      signature = next;
      setNow(new Date());
      scheduleBoundaryRef.current();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  /* ---- the changed-counter pulse ------------------------------------ */
  // Driven ONLY by a newly seen save signal. A focus, a time boundary,
  // reopening the Diary or loading history never pulses a counter, and a
  // counter that did not GROW is never pulsed.
  useEffect(() => {
    if (!reward) return;
    if (seenRewardIdsRef.current.has(reward.id)) return;
    // The comparison must be against the state that ALREADY contains the
    // save. If the signal arrives a render before its entries do, wait for
    // them instead of reading a stale diary.
    const ids = reward.entryIds;
    const saved = ids.length === 0 || ids.every((id) => entries.some((entry) => entry.id === id));
    if (!saved) return;
    seenRewardIdsRef.current.add(reward.id);
    const changed = changedCounters(entries, ids, now);
    if (!changed.days && !changed.meals) return;
    setPulse({ days: changed.days, meals: changed.meals });
  }, [reward, entries, now]);

  useEffect(() => {
    if (!pulse.days && !pulse.meals) return;
    const timer = window.setTimeout(() => setPulse(NO_PULSE), 900);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  /* ---- the help sheet ------------------------------------------------ */
  const openHelp = useCallback(() => {
    restoreFocusRef.current = true;
    setHelpOpen(true);
  }, []);

  const closeHelp = useCallback(() => {
    setHelpOpen(false);
  }, []);

  // Focus moves into the sheet when it opens and back to the trigger when
  // it closes. preventScroll keeps the sheet from being scrolled by its own
  // focus.
  useEffect(() => {
    if (helpOpen) {
      dialogRef.current?.focus({ preventScroll: true });
      return;
    }
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [helpOpen]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeHelp();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="mike-streaks" data-testid="tracking-streaks">
      <dl className="mike-streaks-card">
        <div className="mike-streak">
          <dt className="mike-streak-label">Days in a row</dt>
          <dd
            className={`mike-streak-value${pulse.days ? " mike-streak-pulse" : ""}`}
            data-testid="streak-days"
          >
            {streaks.days}
          </dd>
        </div>
        <div className="mike-streak">
          <dt className="mike-streak-label">Meals in a row</dt>
          <dd
            className={`mike-streak-value${pulse.meals ? " mike-streak-pulse" : ""}`}
            data-testid="streak-meals"
          >
            {streaks.meals}
          </dd>
        </div>
      </dl>

      <button
        type="button"
        className="mike-streaks-help-link"
        ref={triggerRef}
        onClick={openHelp}
        aria-haspopup="dialog"
        data-testid="streaks-help-open"
      >
        How streaks work
      </button>

      {/* The sheet is PORTALED to the document body. The diary panel carries
          a filled transform animation, which makes it a containing block and
          a stacking context: a sheet rendered in place would be trapped
          inside the scroll viewport and under the floating dock. */}
      {helpOpen
        ? createPortal(
            <div className="mike-streaks-help-layer" data-testid="streaks-help-layer">
              <div
                className="mike-streaks-help"
                role="dialog"
                aria-modal="true"
                aria-labelledby="mike-streaks-help-title"
                tabIndex={-1}
                ref={dialogRef}
                onKeyDown={onDialogKeyDown}
              >
                <h2 className="mike-streaks-help-title" id="mike-streaks-help-title">
                  How streaks work
                </h2>
                <h3 className="mike-streaks-help-heading">Days in a row</h3>
                <p className="mike-streaks-help-body">
                  Log any food in a meal or snack on consecutive days. Your streak stays active until a full day
                  passes without a log.
                </p>
                <h3 className="mike-streaks-help-heading">Meals in a row</h3>
                <p className="mike-streaks-help-body">
                  Log successive Breakfast, Lunch and Dinner slots. A meal counts once, even if you add several
                  foods. Snacks count toward days.
                </p>
                <p className="mike-streaks-help-note">Upcoming meals do not interrupt a streak.</p>
                <button
                  type="button"
                  className="mike-button mike-button-full mike-streaks-help-done"
                  onClick={closeHelp}
                  data-testid="streaks-help-done"
                >
                  Got it
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
