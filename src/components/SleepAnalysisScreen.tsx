import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useT } from "../i18n";
import {
  addDays,
  analyzeSleepNight,
  nightLabel,
  summarizeWeekNight,
  todayKey,
  weekDates,
  weekWindowEnd,
  type SleepNightData,
} from "../lib/sleepAnalysis";
import { SleepLandscape } from "./SleepLandscape";
import { SleepHero } from "./sleep/SleepHero";
import { NightDetails, WeekPane } from "./sleep/SleepPanels";
import { Icon } from "./ui/Icon";
import "../styles/sleep-analysis.css";

/** The Sleep page, "Layered night" (approved 2026-12-23): stages in glass lanes
 *  with the heart rate beneath and one scrub line, then the night's details and
 *  the last seven nights. The hero also opens the full landscape night. Standalone and presentational: it never makes a native
 *  call itself. The caller supplies the night(s) either as data (`nights`,
 *  keyed by day) or through `loadNight(date)`.
 *
 *  `date` is the local day key "YYYY-MM-DD" of the day the night ENDS on (the
 *  key `readAppleHealthSleepStages(date)` takes); `onChangeNight` receives the
 *  same format. Descriptive only: no medical claims or advice. */

export interface SleepAnalysisScreenProps {
  /** The night's wake-up day, "YYYY-MM-DD" (local). */
  date: string;
  onBack: () => void;
  /** The user picked another night (arrows or a bar in "Last 7 nights"). */
  onChangeNight: (date: string) => void;
  /** "Connect Apple Health" button on the not-connected state. */
  onConnectHealth?: () => void;
  /** Loads one night; called for the selected night, then the 7-night window.
   *  It may report the night early (stages in, heart rate still coming). */
  loadNight?: (date: string, onPartial?: (data: SleepNightData) => void) => Promise<SleepNightData>;
  /** A night already in memory, shown at once while `loadNight` refreshes it. */
  peekNight?: (date: string) => SleepNightData | undefined;
  /** Injected data keyed by day; wins over `loadNight`. Handy for fixtures. */
  nights?: Record<string, SleepNightData>;
  /** The newest night that can be shown (default: today's local day key). */
  today?: string;
  /** Change it to drop loaded nights and load them again (e.g. after connecting). */
  reloadKey?: string | number;
}

const UNAVAILABLE: SleepNightData = {
  connected: true,
  stages: { status: "unavailable", segments: [] },
  heartRate: { status: "unavailable" },
};

/* ── Screen ───────────────────────────────────────────────────────────────── */

export function SleepAnalysisScreen({ date, onBack, onChangeNight, onConnectHealth, loadNight, peekNight, nights, today, reloadKey }: SleepAnalysisScreenProps) {
  const t = useT();
  const titleId = useId();
  const latest = today ?? todayKey();
  const [fullNight, setFullNight] = useState(false);
  const [loaded, setLoaded] = useState<Record<string, SleepNightData>>({});
  const requested = useRef<Set<string>>(new Set());
  const alive = useRef(true);
  // An inline loader must not restart loading on every render.
  const loaderRef = useRef(loadNight);
  loaderRef.current = loadNight;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    requested.current = new Set();
    setLoaded({});
  }, [reloadKey]);

  const windowEnd = weekWindowEnd(date, latest);
  const windowDates = useMemo(() => weekDates(windowEnd), [windowEnd]);

  const dataFor = (d: string): SleepNightData | undefined => nights?.[d] ?? loaded[d] ?? peekNight?.(d);
  const current = dataFor(date);
  const shown = Boolean(current);

  useEffect(() => {
    const load = loaderRef.current;
    if (!load) return;
    // The night on screen first; the rest of its week once it has something to show.
    for (const d of shown ? [date, ...windowDates] : [date]) {
      if (nights?.[d] || requested.current.has(d)) continue;
      requested.current.add(d);
      const issued = requested.current;
      const put = (result: SleepNightData) => {
        if (alive.current && requested.current === issued) setLoaded((prev) => ({ ...prev, [d]: result }));
      };
      void load(d, put)
        .catch((): SleepNightData => UNAVAILABLE)
        .then(put);
    }
  }, [date, windowDates, shown, nights, reloadKey, Boolean(loadNight)]);

  const analysis = useMemo(() => (current ? analyzeSleepNight(current) : null), [current]);
  const weekNights = windowDates.map((d) => summarizeWeekNight(d, dataFor(d)));
  // What appears after "Loading sleep…" fades in; a night already in memory is simply there.
  const waited = useRef(false);
  if (!analysis) waited.current = true;
  // Another night crosses over; the page's first night, already in memory, is simply there.
  const firstDate = useRef(date);
  const changed = useRef(false);
  if (date !== firstDate.current) changed.current = true;

  const canNext = addDays(date, 1) <= latest;
  const go = (delta: number) => {
    const next = addDays(date, delta);
    if (next <= latest) onChangeNight(next);
  };

  return (
    <section className={`sa-screen${waited.current ? " is-arriving" : ""}${changed.current ? " is-changed" : ""}`} data-testid="sleep-analysis-screen" aria-labelledby={titleId}>
      <div className="sa-sheet">
        {/* A still wash of the stage colours, for the glass to sit on. */}
        <div className="sa-field" aria-hidden="true">
          <i className="is-deep" />
          <i className="is-core" />
          <i className="is-rem" />
          <i className="is-awake" />
          <i className="is-rem2" />
        </div>
        <header className="sa-header">
          <button type="button" className="sa-back" onClick={onBack} aria-label={t("Back")} data-testid="sa-back">
            <Icon name="chevronLeft" size={24} />
          </button>
          <h1 className="sa-title" id={titleId}>{t("Sleep")}</h1>
        </header>

        <div className="sa-selector" data-testid="sa-selector">
          <button type="button" className="sa-arrow" onClick={() => go(-1)} aria-label={t("Previous night")} data-testid="sa-prev">
            <Icon name="chevronLeft" size={20} />
          </button>
          <span className="sa-selector-label" aria-live="polite" data-testid="sa-night-label">{nightLabel(date, latest)}</span>
          <button type="button" className="sa-arrow" onClick={() => go(1)} disabled={!canNext} aria-label={t("Next night")} data-testid="sa-next">
            <Icon name="chevronRight" size={20} />
          </button>
        </div>

        {!analysis ? (
          <div className="sa-pane sa-state is-loading" aria-busy="true" data-testid="sa-loading">
            <p className="sa-state-text">{t("Loading sleep…")}</p>
            <span className="sa-ghost" aria-hidden="true"><i /><i /><i /><i /></span>
          </div>
        ) : analysis.kind === "not_connected" ? (
          <div className="sa-pane sa-state" data-testid="sa-not-connected">
            <h2 className="sa-state-title">{t("See how you sleep")}</h2>
            <p className="sa-state-text">{t("Your sleep stages and the heart rate that goes with them come from Apple Health.")}</p>
            <button type="button" className="sa-cta" onClick={() => onConnectHealth?.()} data-testid="sa-connect">
              {t("Connect Apple Health")}
            </button>
          </div>
        ) : analysis.kind === "unavailable" ? (
          <div className="sa-pane sa-state" data-testid="sa-unavailable">
            <p className="sa-state-text">{t("Sleep stages aren’t available from Apple Health right now.")}</p>
          </div>
        ) : analysis.kind === "no_sleep" ? (
          <div className="sa-pane sa-state" data-testid="sa-no-sleep">
            <p className="sa-state-text">{t("No sleep recorded for this night.")}</p>
          </div>
        ) : (
          <>
            <SleepHero key={`hero-${date}`} a={analysis} onFullNight={() => setFullNight(true)} />
            <NightDetails key={`details-${date}`} a={analysis} />
          </>
        )}

        {analysis && analysis.kind !== "not_connected" ? <WeekPane nights={weekNights} selected={date} onPick={onChangeNight} /> : null}
      </div>

      {fullNight && analysis && analysis.kind === "ready" ? (
        <SleepLandscape analysis={analysis} date={date} onClose={() => setFullNight(false)} />
      ) : null}
    </section>
  );
}

/** The Sleep page as Today pushes it: the same full-screen layer, 56px header
 *  and slide-in as Log weight. Render it on <body> (the Today pager uses CSS
 *  containment, which would otherwise pin a fixed layer to the page). Escape
 *  goes back; the app behind it is inert while it is open. */
export function SleepAnalysisPage(props: SleepAnalysisScreenProps) {
  const { onBack } = props;
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The PushedPage parent would also hear Escape; this page owns it and
      // asks its parent (onBack) to pop so state stays in sync.
      event.preventDefault();
      event.stopPropagation();
      onBack();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onBack]);

  useEffect(() => {
    const app = document.getElementById("root");
    if (!app) return undefined;
    const hadInert = app.hasAttribute("inert");
    const hadHidden = app.getAttribute("aria-hidden");
    app.setAttribute("inert", "");
    app.setAttribute("aria-hidden", "true");
    return () => {
      if (!hadInert) app.removeAttribute("inert");
      if (hadHidden == null) app.removeAttribute("aria-hidden");
      else app.setAttribute("aria-hidden", hadHidden);
    };
  }, []);

  return (
    <div className="sa-page" data-testid="sleep-analysis-page">
      <SleepAnalysisScreen {...props} />
    </div>
  );
}
