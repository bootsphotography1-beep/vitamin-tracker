import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { rewardMatches, useAppState, type LogReward } from "../state/AppStateContext";
import { todayKey } from "../lib/dates";
import { changedCounters, getStreakWeekStrip, getTrackingStreaks, nextStreakBoundary } from "../lib/trackingStreaks";
import {
  STREAKS_VISIBLE_KEY,
  STREAK_POPUPS_KEY,
  STREAK_PREFS_EVENT,
  isStreakPopupsEnabled,
  isStreaksVisible,
  setStreakPopupsEnabled,
} from "../lib/streakPreferences";
import { StreakCommitmentModal } from "./StreakCommitmentModal";
import { RoutePreviewContext } from "./motion/RouteBlend";

const PULSE_MS = 260;
/** How long the rising reward pill stays on screen. */
const REWARD_PILL_MS = 1500;
const seenRewards = new WeakSet<LogReward>();

const AUTO_COMMIT_KEY = "mike:streak-committed-date:v1";
let memoryCommittedDate: string | null = null;

function readCommittedDate(): string | null {
  try {
    const v = localStorage.getItem(AUTO_COMMIT_KEY);
    if (v !== null) return v;
  } catch {
    // fall through
  }
  try {
    const v = sessionStorage.getItem(AUTO_COMMIT_KEY);
    if (v !== null) return v;
  } catch {
    // fall through
  }
  return memoryCommittedDate;
}

function writeCommittedDate(value: string): void {
  let ok = false;
  try {
    localStorage.setItem(AUTO_COMMIT_KEY, value);
    ok = true;
  } catch {
    // fall through
  }
  if (!ok) {
    try {
      sessionStorage.setItem(AUTO_COMMIT_KEY, value);
      ok = true;
    } catch {
      // fall through
    }
  }
  // Robust memory fallback even when a storage getter succeeds but a setter
  // throws: keep the in-memory copy in sync on every write.
  memoryCommittedDate = value;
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
export function TrackingStreaks({
  compact = false,
}: {
  compact?: boolean;
} = {}) {
  const { state, dispatch } = useAppState();
  const preview = useContext(RoutePreviewContext);
  const [streaksVisible, setStreaksVisibleState] = useState(isStreaksVisible);
  const [popupsEnabled, setPopupsEnabledState] = useState(isStreakPopupsEnabled);

  useEffect(() => {
    const sync = () => {
      setStreaksVisibleState(isStreaksVisible());
      setPopupsEnabledState(isStreakPopupsEnabled());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STREAKS_VISIBLE_KEY || event.key === STREAK_POPUPS_KEY) sync();
    };
    window.addEventListener(STREAK_PREFS_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(STREAK_PREFS_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const entries = state.diary;
  const reward = state.logReward;

  const [now, setNow] = useState(() => new Date());
  const [pulse, setPulse] = useState<{ id: string; days: boolean; meals: boolean } | null>(null);
  const [rewardPill, setRewardPill] = useState<{ id: string; days: boolean; meals: boolean } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const lastRewardId = useRef<string | null>(null);
  // Quick Log unmounts the Diary. When a save returns directly to it, the
  // fresh signal is already present on mount and belongs to that save.
  const [initialReward] = useState(() => {
    if (!reward) return null;
    const savedAt = entries.find((entry) => entry.id === reward.entryIds[0])?.addedAt;
    const isFresh = reward.kind === "regular" && savedAt !== undefined
      && Date.now() - savedAt < 1000 && rewardMatches(reward, state.lastLog?.ids ?? []);
    return isFresh ? null : reward;
  });
  const restoreFocusRef = useRef(false);

  const streaks = useMemo(() => getTrackingStreaks(entries, now), [entries, now]);
  const weekStrip = useMemo(() => getStreakWeekStrip(entries, now), [entries, now]);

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
    if (preview || !reward || reward === initialReward || reward.kind !== "regular") return;
    if (lastRewardId.current === reward.id || seenRewards.has(reward)) return;
    const ids = reward.entryIds;
    if (!ids.every((id) => entries.some((entry) => entry.id === id))) return;
    lastRewardId.current = reward.id;
    seenRewards.add(reward);
    const current = new Date();
    setNow(current);
    const changed = changedCounters(entries, ids, current);
    if (changed.days || changed.meals) {
      setPulse({ id: reward.id, ...changed });
      // The rising pill belongs to THIS save only: it is armed in the same
      // place as the counter pulse, so a reopened diary or an old log can
      // never raise it.
      setRewardPill({ id: reward.id, ...changed });
      // Auto-open the Streak Commitment sheet at most once per local day,
      // only when a fresh real save grew the day streak and we are not in a
      // route preview.
      if (changed.days && !preview && streaksVisible && popupsEnabled) {
        const today = todayKey();
        if (readCommittedDate() !== today) {
          writeCommittedDate(today);
          setCommitOpen(true);
        }
      }
    }
  }, [preview, reward, initialReward, entries, streaksVisible, popupsEnabled]);

  const disablePopups = useCallback(() => {
    setStreakPopupsEnabled(false);
    setPopupsEnabledState(false);
    setCommitOpen(false);
    dispatch({
      type: "toast",
      toast: { kind: "info", message: "Streak pop-ups off. Turn them back on in Settings." },
    });
  }, [dispatch]);

  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(null), PULSE_MS);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  useEffect(() => {
    if (!rewardPill) return;
    const timer = window.setTimeout(() => setRewardPill(null), REWARD_PILL_MS);
    return () => window.clearTimeout(timer);
  }, [rewardPill]);

  const activePulse = pulse?.id === reward?.id ? pulse : null;
  const activeRewardPill = rewardPill?.id === reward?.id ? rewardPill : null;
  const rewardPillLabel = activeRewardPill
    ? [activeRewardPill.days ? "+1 day" : null, activeRewardPill.meals ? "+1 meal" : null]
        .filter(Boolean)
        .join(" · ")
    : "";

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

  const activeFlame = streaks.days > 0 || streaks.meals > 0;
  const viewingOtherDay = state.selectedDate !== todayKey();

  if (!streaksVisible) {
    return null;
  }

  if (compact) {
    return (
      <>
        <button
          type="button"
          className={`mike-header-stat-btn mike-header-streak${activeFlame ? " is-active" : ""}`}
          data-testid="tracking-streaks"
          aria-label={`${streaks.days} ${streaks.days === 1 ? "day" : "days"} streak. View streak progress`}
          onClick={() => setCommitOpen(true)}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12.6 2.2c.5 3.1-1.3 5.1-2.8 6.7-1.4 1.5-2.8 3.1-2.8 5.6 0 3.2 2.4 5.7 5.5 5.7 3.3 0 5.9-2.6 5.9-6.1 0-2.9-1.5-5.1-2.9-6.8-.2 1.5-1.1 2.4-2 2.9.6-2.4.5-5.3-.9-8Z"
              fill={activeFlame ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {activeFlame ? (
              <path
                d="M12.5 12c-1 1.1-1.7 2-1.7 3.2a1.85 1.85 0 0 0 3.7 0c0-1.1-.7-2.1-2-3.2Z"
                fill="#FEF08A"
              />
            ) : null}
          </svg>
          <span
            key={activePulse?.days ? activePulse.id : "days"}
            className={`mike-header-stat-num${activePulse?.days ? " mike-streak-pulse" : ""}`}
            data-testid="streak-days"
          >
            {streaks.days}
          </span>
        </button>
        <StreakCommitmentModal
          open={commitOpen}
          days={streaks.days}
          meals={streaks.meals}
          strip={weekStrip}
          onClose={() => setCommitOpen(false)}
          onDisablePopups={disablePopups}
        />
      </>
    );
  }

  return (
    <section
      className={`mike-streaks${activeFlame ? " is-active" : ""}`}
      aria-label="Current streaks across all days"
      data-testid="tracking-streaks"
    >
      <div className="mike-diary-streak-row">
        <div className="mike-streaks-hero" role="group" aria-label="Current streaks">
          {activeRewardPill ? <span key={activeRewardPill.id} className="mike-streaks-card-gloss" aria-hidden="true" /> : null}
          <div className={`mike-streak-flame${activeFlame ? " is-lit" : ""}`} aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path
                d="M12.3 2.6c.4 2.7-1.2 4.5-2.5 5.9-1.2 1.3-2.3 2.6-2.3 4.8 0 2.9 2.2 5.3 5 5.3 3 0 5.4-2.4 5.4-5.6 0-2.6-1.4-4.7-2.6-6.2-.2 1.4-1 2.2-1.8 2.6.5-2.1.4-4.7-1.2-6.8Z"
                fill={activeFlame ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              {activeFlame ? (
                <path
                  d="M12.3 11.4c-.9 1.1-1.6 1.9-1.6 3.1a1.8 1.8 0 0 0 3.6 0c0-1.1-.7-2.1-2-3.1Z"
                  fill="#FFF4CC"
                />
              ) : null}
            </svg>
          </div>
          <dl className="mike-streaks-card">
            <div className="mike-streak">
              <dt className="mike-streak-label">{streaks.days === 1 ? "Day in a row" : "Days in a row"}</dt>
              <dd
                key={activePulse?.days ? activePulse.id : "days"}
                className={`mike-streak-value${activePulse?.days ? " mike-streak-pulse" : ""}`}
                data-testid="streak-days"
              >
                {streaks.days}
              </dd>
            </div>
            <div className="mike-streak">
              <dt className="mike-streak-label">{streaks.meals === 1 ? "Meal in a row" : "Meals in a row"}</dt>
              <dd
                key={activePulse?.meals ? activePulse.id : "meals"}
                className={`mike-streak-value${activePulse?.meals ? " mike-streak-pulse" : ""}`}
                data-testid="streak-meals"
              >
                {streaks.meals}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className="mike-streaks-hero-trigger"
            aria-label="View streak progress"
            onClick={() => setCommitOpen(true)}
          >
            <span className="sr-only">View streak progress</span>
          </button>
        </div>
      </div>

      {activeFlame ? (
        <div className="mike-streaks-caption-row">
          <p className={`mike-streaks-caption${activeRewardPill ? " is-covered" : ""}`}>
            {viewingOtherDay
              ? "Your current streak across all days"
              : `Log your next meal to make it ${streaks.meals + 1} in a row`}
          </p>
          {activeRewardPill ? (
            <div
              className="mike-streak-reward"
              key={activeRewardPill.id}
              data-testid="streak-reward-pill"
              aria-hidden="true"
            >
              <span className="mike-streak-reward-label">{rewardPillLabel}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        className="mike-streaks-help-link"
        ref={triggerRef}
        onClick={openHelp}
        data-testid="streaks-help-open"
      >
        How streaks work
      </button>

      {/* The dialog belongs above the scroll viewport and the floating dock. */}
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

      <StreakCommitmentModal
        open={commitOpen}
        days={streaks.days}
        meals={streaks.meals}
        strip={weekStrip}
        onClose={() => setCommitOpen(false)}
        onDisablePopups={disablePopups}
      />
    </section>
  );
}
