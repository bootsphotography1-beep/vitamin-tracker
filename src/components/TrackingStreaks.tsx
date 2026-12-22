import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useAppState, type LogReward } from "../state/AppStateContext";
import { todayKey } from "../lib/dates";
import { changedCounters, getStreakWeekStrip, getTrackingStreaks, nextStreakBoundary } from "../lib/trackingStreaks";
import { setVisibleInterval } from "../lib/visibleInterval";
import {
  STREAKS_VISIBLE_KEY,
  STREAK_POPUPS_KEY,
  STREAK_PREFS_EVENT,
  isStreakPopupsEnabled,
  isStreaksVisible,
  setStreakPopupsEnabled,
} from "../lib/streakPreferences";
import { StreakCommitmentModal } from "./StreakCommitmentModal";
import { Icon } from "./ui/Icon";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { useExitGhost } from "./motion/exitGhost";
import { useT } from "../i18n";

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
  popupOnly = false,
  suppressAutomaticPopup = false,
}: {
  compact?: boolean;
  /** Today on mobile has no visible streak counter. */
  popupOnly?: boolean;
  /** Desktop Add food is modal; keep its focus return uninterrupted after a log. */
  suppressAutomaticPopup?: boolean;
} = {}) {
  const t = useT();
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

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const helpExitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-streaks-help" });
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
      && Date.now() - savedAt < 1000;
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
  // counters. The zone signature is checked on a slow tick that rests while
  // the page is hidden and runs once on return; when it changes the clock is
  // read again and the boundary timer is re-armed for the new local day.
  useEffect(() => {
    let signature = zoneSignature();
    const stop = setVisibleInterval(() => {
      const next = zoneSignature();
      if (next === signature) return;
      signature = next;
      setNow(new Date());
      scheduleBoundaryRef.current();
    }, 60_000);
    return stop;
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
      // Auto-open the Streak Commitment sheet at most once per local day, only on the
      // fresh real save that STARTS a streak (day streak 0 to 1, including a new streak
      // after a break), never on later days that extend it, and not in a route preview.
      const idSet = new Set(ids);
      const startsStreak = changed.days
        && getTrackingStreaks(entries.filter((entry) => !idSet.has(entry.id)), current).days === 0;
      if (startsStreak && !preview && !suppressAutomaticPopup && streaksVisible && popupsEnabled) {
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
      toast: { kind: "info", message: t("Streak pop-ups off. Turn them back on in Settings.") },
    });
  }, [dispatch, t]);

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
    ? [activeRewardPill.days ? t("+1 day") : null, activeRewardPill.meals ? t("+1 meal") : null]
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

  if (compact || popupOnly) {
    return (
      <>
        {!popupOnly ? <button
          type="button"
          className={`mike-header-stat-btn mike-header-streak${activeFlame ? " is-active" : ""}`}
          data-testid="tracking-streaks"
          aria-label={t("{count, plural, one {# day} other {# days}} streak. View streak progress", { count: streaks.days })}
          onClick={() => setCommitOpen(true)}
        >
          <Icon name="flame" size={20} filled={activeFlame} />
          <span
            key={activePulse?.days ? activePulse.id : "days"}
            className={`mike-header-stat-num${activePulse?.days ? " mike-streak-pulse" : ""}`}
            data-testid="streak-days"
          >
            {streaks.days}
          </span>
        </button> : null}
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
      aria-label={t("Current streaks across all days")}
      data-testid="tracking-streaks"
    >
      <div className="mike-diary-streak-row">
        <div className="mike-streaks-hero" role="group" aria-label={t("Current streaks")}>
          {activeRewardPill ? <span key={activeRewardPill.id} className="mike-streaks-card-gloss" aria-hidden="true" /> : null}
          <div className={`mike-streak-flame${activeFlame ? " is-lit" : ""}`} aria-hidden="true">
            <Icon name="flame" size={24} filled={activeFlame} />
          </div>
          <dl className="mike-streaks-card">
            <div className="mike-streak">
              <dt className="mike-streak-label">{streaks.days === 1 ? t("Day in a row") : t("Days in a row")}</dt>
              <dd
                key={activePulse?.days ? activePulse.id : "days"}
                className={`mike-streak-value${activePulse?.days ? " mike-streak-pulse" : ""}`}
                data-testid="streak-days"
              >
                {streaks.days}
              </dd>
            </div>
            <div className="mike-streak">
              <dt className="mike-streak-label">{streaks.meals === 1 ? t("Meal in a row") : t("Meals in a row")}</dt>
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
            aria-label={t("View streak progress")}
            onClick={() => setCommitOpen(true)}
          >
            <span className="sr-only">{t("View streak progress")}</span>
          </button>
        </div>
      </div>

      {activeFlame ? (
        <div className="mike-streaks-caption-row">
          <p className={`mike-streaks-caption${activeRewardPill ? " is-covered" : ""}`}>
            {viewingOtherDay
              ? t("Your current streak across all days")
              : t("Log your next meal to make it {count} in a row", { count: streaks.meals + 1 })}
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
        {t("How streaks work")}
      </button>

      {/* The dialog belongs above the scroll viewport and the floating dock. */}
      {helpOpen
        ? createPortal(
            <div ref={helpExitRef} className="mike-streaks-help-layer" data-testid="streaks-help-layer">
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
                  {t("How streaks work")}
                </h2>
                <h3 className="mike-streaks-help-heading">{t("Days in a row")}</h3>
                <p className="mike-streaks-help-body">
                  {t("Log any food in a meal or snack on consecutive days. Your streak stays active until a full day passes without a log.")}
                </p>
                <h3 className="mike-streaks-help-heading">{t("Meals in a row")}</h3>
                <p className="mike-streaks-help-body">
                  {t("Log successive Breakfast, Lunch and Dinner slots. A meal counts once, even if you add several foods. Snacks count toward days.")}
                </p>
                <p className="mike-streaks-help-note">{t("Upcoming meals do not interrupt a streak.")}</p>
                <button
                  type="button"
                  className="mike-button mike-button-full mike-streaks-help-done"
                  onClick={closeHelp}
                  data-testid="streaks-help-done"
                >
                  {t("Got it")}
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
