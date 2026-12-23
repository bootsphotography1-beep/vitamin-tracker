import { useT } from "../../i18n";
import {
  clockLabel,
  formatBpm,
  formatDurationMs,
  shortWeekday,
  type ReadySleepAnalysis,
  type WeekNight,
} from "../../lib/sleepAnalysis";

/** The two quieter panes under the Sleep page's hero. */

export function NightDetails({ a }: { a: ReadySleepAnalysis }) {
  const t = useT();
  const hr = a.heartRate;
  const staged = a.stageMs.rem + a.stageMs.core + a.stageMs.deep > 0;
  const rows: { id: string; name: string; value: string }[] = [
    ...(staged ? [{ id: "sa-rem-cycles", name: t("REM cycles"), value: String(a.remCycles) }] : []),
    { id: "sa-awakenings", name: t("Awakenings"), value: String(a.awakenings) },
  ];
  // While the heart rate is being read its rows hold their place with a dash.
  if (hr || a.heartRateState === "pending") {
    const low = hr?.lowest;
    rows.push(
      { id: "sa-lowest", name: t("Lowest heart rate"), value: low ? t("{bpm} at {time}", { bpm: formatBpm(low.bpm), time: clockLabel(low.ms) }) : "–" },
      { id: "sa-asleep-avg", name: t("Average while asleep"), value: hr?.asleepAvg != null ? formatBpm(hr.asleepAvg) : "–" },
      { id: "sa-resting", name: t("Resting (Apple Health)"), value: hr?.restingBpm != null ? formatBpm(hr.restingBpm) : "–" },
    );
  }
  return (
    <section className="sa-pane sa-quiet sa-details" data-testid="sa-night-details">
      <h2 className="sa-quiet-title">{t("Night details")}</h2>
      <dl className="sa-facts">
        {rows.map((row) => (
          <div key={row.id} data-testid={row.id}>
            <dt>{row.name}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const hours = (ms: number) => (ms / 3_600_000).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function WeekPane({ nights, selected, onPick }: { nights: WeekNight[]; selected: string; onPick: (date: string) => void }) {
  const t = useT();
  const max = Math.max(6 * 3_600_000, ...nights.map((n) => n.asleepMs));
  return (
    <section className="sa-pane sa-quiet sa-week-pane" data-testid="sa-week">
      <h2 className="sa-quiet-title">{t("Last 7 nights")}</h2>
      <div className="sa-week">
        {nights.map((n) => {
          const day = shortWeekday(n.date);
          const label =
            n.state === "ready"
              ? n.avgBpm !== null
                ? t("{day} {date}, asleep {duration}, average sleeping heart rate {bpm}", { day, date: n.date, duration: formatDurationMs(n.asleepMs), bpm: formatBpm(n.avgBpm) })
                : t("{day} {date}, asleep {duration}", { day, date: n.date, duration: formatDurationMs(n.asleepMs) })
              : n.state === "loading"
                ? t("{day} {date}, loading", { day, date: n.date })
                : t("{day} {date}, no sleep recorded", { day, date: n.date });
          return (
            <button
              key={n.date}
              type="button"
              className="sa-week-night"
              aria-pressed={n.date === selected}
              aria-label={label}
              data-testid={`sa-week-night-${n.date}`}
              data-state={n.state}
              onClick={() => onPick(n.date)}
            >
              <span className="sa-week-hours" aria-hidden="true">{n.state === "ready" ? hours(n.asleepMs) : "–"}</span>
              <span className="sa-week-track" aria-hidden="true">
                {n.state === "ready" ? <i className="sa-week-bar" style={{ height: `${(n.asleepMs / max) * 100}%` }} /> : null}
              </span>
              <span className="sa-week-day" aria-hidden="true">{day}</span>
            </button>
          );
        })}
      </div>
      <p className="sa-caption" aria-hidden="true">{t("Hours asleep")}</p>
    </section>
  );
}
