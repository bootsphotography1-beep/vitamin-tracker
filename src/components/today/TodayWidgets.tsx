/** The compact Today widgets (Pass 2). Each is one glanceable card: a quiet
 *  label, one bold number, and a small picture of progress. Every number comes
 *  from the same diary model as the rest of Today, so a log updates them in
 *  the same render. Unknown is always the em dash.
 *
 *  Copy: sentence case, never all caps, never "deficient". */

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { MACRO_COLORS } from "../../lib/macroColors";
import { getStreakWeekStrip, getTrackingStreaks, type StreakEntry } from "../../lib/trackingStreaks";
import { liveSessions, sessionMinutes, weekStart, compact as compactNumber } from "../../lib/train/stats";
import type { HealthWorkout } from "../../lib/train/healthWorkouts";
import { addDays } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import type { WidgetSize } from "../../lib/todayWidgets";
import type { CaloriesLeftModel, MacroColumnModel, MicronutrientScore } from "../diaryNutrientPreviewModel";
import { glanceFamilyRows } from "../todayGlanceModel";
import { EM_DASH } from "../macroTotalsModel";
import { MicronutrientGauge } from "../MicronutrientGauge";
import { RING_SHAPE } from "../micronutrientGaugeGeometry";
import { RollingNumber } from "../RollingNumber";
import { Icon, type IconName } from "../ui/Icon";
import { MotionSheet } from "../motion/MotionSheet";
import { useTrainingOptional } from "../train/TrainingContext";
import { useT, weekdayNames } from "../../i18n";
import { TodayWorkoutImports } from "./TodayWorkoutImports";

// ---------- the shared card ----------

export function WidgetCard({
  id,
  size,
  icon,
  tone,
  label,
  onOpen,
  openLabel,
  children,
}: {
  id: string;
  size: WidgetSize;
  icon: IconName;
  /** The accent for the label dot and the progress, a CSS colour. */
  tone: string;
  label: string;
  onOpen?: () => void;
  /** What a tap opens, for VoiceOver ("Opens Trends"). */
  openLabel?: string;
  children: ReactNode;
}) {
  const body = (
    <>
      <span className="tw-card-head">
        <span className="tw-card-icon" aria-hidden="true"><Icon name={icon} size={16} /></span>
        <span className="tw-card-label">{label}</span>
        {onOpen ? <span className="tw-card-chev" aria-hidden="true"><Icon name="chevronRight" size={16} /></span> : null}
      </span>
      {children}
    </>
  );
  const style = { "--tw-tone": tone } as CSSProperties;
  return onOpen ? (
    <button
      type="button"
      className="tw-card"
      data-size={size}
      data-widget-card={id}
      data-testid={`widget-card-${id}`}
      style={style}
      aria-description={openLabel}
      onClick={() => {
        haptic("light");
        onOpen();
      }}
    >
      {body}
    </button>
  ) : (
    <div className="tw-card" data-size={size} data-widget-card={id} data-testid={`widget-card-${id}`} style={style}>
      {body}
    </div>
  );
}

function BigNumber({ value, unit, testId }: { value: string; unit?: string; testId?: string }) {
  return (
    <span className="tw-big">
      {value === EM_DASH ? <span className="tw-big-num">{EM_DASH}</span> : <RollingNumber value={value} className="tw-big-num" data-testid={testId} />}
      {unit ? <span className="tw-big-unit">{unit}</span> : null}
    </span>
  );
}

function Bar({ fill, color, testId }: { fill: number; color?: string; testId?: string }) {
  const f = Math.max(0, Math.min(1, Number.isFinite(fill) ? fill : 0));
  return (
    <span className="tw-bar" aria-hidden="true">
      <span className="tw-bar-fill" data-testid={testId} style={{ transform: `scaleX(${f})`, background: color }} />
    </span>
  );
}

// ---------- calories ----------

function leadingNumber(text: string): string {
  const match = /^\d[\d,]*(?:\.\d+)?/.exec(text.trim());
  return match ? match[0] : EM_DASH;
}

export function CaloriesWidget({ size, calories, onOpen }: { size: WidgetSize; calories: CaloriesLeftModel; onOpen: () => void }) {
  const t = useT();
  const loggedOnly = Boolean(calories.trackOnly);
  const eaten = calories.eatenAmount ?? leadingNumber(calories.eatenText);
  const target = calories.targetAmount != null ? calories.targetAmount || EM_DASH : leadingNumber(calories.targetText);
  // In track-only mode the model's left text is the kcal eaten.
  const value = calories.leftText;
  const unit = loggedOnly ? t("kcal logged") : calories.isOver ? t("kcal over") : t("kcal left");
  return (
    <WidgetCard id="calories" size={size} icon="energy" tone="var(--v7-ink)" label={t("Calories")} onOpen={onOpen} openLabel={t("Opens Trends")}>
      <BigNumber value={value} unit={unit} testId="widget-kcal-left" />
      <span className="tw-foot">
        {loggedOnly ? null : <Bar fill={calories.fill} color={calories.isOver ? "var(--v7-red)" : "var(--v7-ink)"} testId="widget-kcal-fill" />}
        <span className="tw-caption">
          {loggedOnly ? t("No calorie target") : size === "small" ? t("{eaten} eaten", { eaten }) : t("{eaten} of {target} kcal eaten", { eaten, target })}
        </span>
      </span>
    </WidgetCard>
  );
}

// ---------- macros ----------

export function MacrosWidget({ size, macros, onOpen }: { size: WidgetSize; macros: MacroColumnModel[]; onOpen: () => void }) {
  const t = useT();
  return (
    <WidgetCard id="macros" size={size} icon="target" tone={MACRO_COLORS.protein} label={t("Macros")} onOpen={onOpen} openLabel={t("Opens Trends")}>
      <ul className="tw-macros" aria-label={t("Macros today")}>
        {macros.map((macro) => {
          const withTarget = macro.personalized && macro.targetGrams != null;
          const grams = macro.grams == null ? EM_DASH : String(macro.grams);
          return (
            <li
              key={macro.id}
              className="tw-macro"
              data-macro={macro.id}
              aria-label={macro.grams == null ? t("{label}, no amount yet", { label: macro.label }) : withTarget ? t("{label} {grams} of {target} grams", { label: macro.label, grams: macro.grams, target: macro.targetGrams }) : t("{label} {grams} grams", { label: macro.label, grams: macro.grams })}
            >
              <span className="tw-macro-row" aria-hidden="true">
                <span className="tw-macro-label">{size === "small" ? macro.label.slice(0, 1) : macro.label}</span>
                <span className="tw-macro-num">
                  <b>{grams}</b>
                  {withTarget && size === "medium" ? <span> / {macro.targetGrams} g</span> : <span> g</span>}
                </span>
              </span>
              <Bar fill={withTarget ? macro.fill : macro.grams ? 1 : 0} color={MACRO_COLORS[macro.id]} testId={`widget-macro-fill-${macro.id}`} />
            </li>
          );
        })}
      </ul>
    </WidgetCard>
  );
}

// ---------- micros (vitamins, minerals, electrolytes) ----------

const FAMILY_TONE: Record<string, string> = {
  vitamins: "var(--v7-vitamin-fill)",
  minerals: "var(--v7-mineral)",
  electrolytes: "var(--v7-electrolyte)",
};

export function MicrosWidget({ size, score, hasEntries, onOpen }: { size: WidgetSize; score: MicronutrientScore; hasEntries: boolean; onOpen: () => void }) {
  const t = useT();
  const rows = glanceFamilyRows(score);
  const met = rows.reduce((sum, row) => sum + row.met, 0);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  return (
    <WidgetCard id="micros" size={size} icon="leaf" tone="var(--v7-vitamin-fill)" label={t("Micros")} onOpen={onOpen} openLabel={t("Opens every micronutrient in Trends")}>
      <BigNumber value={hasEntries ? String(met) : EM_DASH} unit={t("of {total} met", { total })} testId="widget-micros-met" />
      <ul className="tw-families" aria-label={t("Targets met")}>
        {rows.map((row) => (
          <li key={row.key} data-group={row.key} aria-label={t("{label}, {met} of {total} targets met", { label: row.label, met: row.met, total: row.total })} style={{ "--tw-dot": FAMILY_TONE[row.key] } as CSSProperties}>
            <span className="tw-family-row" aria-hidden="true">
              <span>{row.label}</span>
              <span className="tw-family-count"><b>{row.met}</b>/{row.total}</span>
            </span>
            <Bar fill={row.total > 0 ? row.met / row.total : 0} color={FAMILY_TONE[row.key]} />
          </li>
        ))}
      </ul>
    </WidgetCard>
  );
}

// ---------- score ----------

export function ScoreWidget({ size, score, hasEntries, onOpen }: { size: WidgetSize; score: MicronutrientScore; hasEntries: boolean; onOpen: () => void }) {
  const t = useT();
  const text = score.score == null || !Number.isFinite(score.score) ? EM_DASH : String(Math.round(score.score));
  return (
    <WidgetCard id="score" size={size} icon="spark" tone="var(--v7-green)" label={t("Score")} onOpen={onOpen} openLabel={t("Opens every micronutrient in Trends")}>
      <span className="tw-score">
        <span className="tw-score-ring" aria-hidden="true"><MicronutrientGauge segments={score.segments} shape={RING_SHAPE} /></span>
        <span className="tw-score-centre">
          <span className="tw-score-num" data-testid="widget-score-number">{text}</span>
          <span className="tw-score-of">{t("of 100")}</span>
        </span>
      </span>
      <span className="tw-caption">{hasEntries ? t("{covered} of {total} covered", { covered: score.covered, total: score.total }) : t("Log food to see it")}</span>
    </WidgetCard>
  );
}

// ---------- streak ----------

export function StreakWidget({ size, entries }: { size: WidgetSize; entries: StreakEntry[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const now = useMemo(() => new Date(), [entries]);
  const streaks = useMemo(() => getTrackingStreaks(entries, now), [entries, now]);
  const strip = useMemo(() => getStreakWeekStrip(entries, now), [entries, now]);
  const days = streaks.days;
  return (
    <>
      <WidgetCard id="streak" size={size} icon="flame" tone="var(--v7-vitamin-fill)" label={t("Streak")} onOpen={() => setOpen(true)} openLabel={t("Opens your streak")}>
        <BigNumber value={String(days)} unit={t("{days, plural, one {day} other {days}}", { days })} testId="widget-streak-days" />
        <span className="tw-foot">
          <span className="tw-dots" aria-hidden="true">
            {strip.map((day) => (
              <i key={day.dateKey} data-logged={day.logged ? "true" : undefined} data-today={day.isToday ? "true" : undefined} />
            ))}
          </span>
          <span className="tw-caption">{t("{count, plural, one {# meal in a row} other {# meals in a row}}", { count: streaks.meals })}</span>
        </span>
      </WidgetCard>
      <MotionSheet open={open} onClose={() => setOpen(false)} aria-label={t("Streak")} data-testid="widget-streak-sheet" className="v7" stagger>
        <div className="tw-sheet-head">
          <h2 className="tw-sheet-title">{t("Streak")}</h2>
          <button type="button" className="tw-sheet-close" aria-label={t("Close")} onClick={() => setOpen(false)}><Icon name="close" size={16} /></button>
        </div>
        <div className="tw-sheet-stats">
          <div><b>{days}</b><span>{t("{days, plural, one {day in a row} other {days in a row}}", { days })}</span></div>
          <div><b>{streaks.meals}</b><span>{t("{count, plural, one {meal in a row} other {meals in a row}}", { count: streaks.meals })}</span></div>
        </div>
        <ol className="tw-week" aria-label={t("This week")}>
          {strip.map((day) => (
            <li key={day.dateKey} data-logged={day.logged ? "true" : undefined} data-today={day.isToday ? "true" : undefined} aria-label={day.logged ? t("{weekday}, logged", { weekday: day.weekday }) : t("{weekday}, not logged", { weekday: day.weekday })}>
              <span className="tw-week-dot" aria-hidden="true">{day.logged ? <Icon name="check" size={16} /> : null}</span>
              <span aria-hidden="true">{day.weekday}</span>
            </li>
          ))}
        </ol>
        <p className="tw-sheet-note">{t("A day counts when it has food logged. Breakfast, lunch and dinner in order make the meal chain.")}</p>
      </MotionSheet>
    </>
  );
}

// ---------- workout ----------

/** This week's training, from Train's own store (Monday to Sunday). */
export function useWeekTraining(today: string) {
  const training = useTrainingOptional();
  const sessions = training?.health?.sessions ?? training?.data.sessions;
  const draft = training?.data.draft;
  return useMemo(() => {
    const live = liveSessions(sessions ?? []);
    const start = weekStart(today);
    const end = addDays(start, 6);
    const week = live.filter((s) => s.date >= start && s.date <= end);
    const days = Array.from({ length: 7 }, (_, i) => {
      const key = addDays(start, i);
      return { key, done: week.some((s) => s.date === key), isToday: key === today };
    });
    return {
      available: training != null,
      workouts: week.length,
      minutes: week.reduce((sum, s) => sum + sessionMinutes(s), 0),
      doneToday: week.some((s) => s.date === today),
      inProgress: Boolean(draft),
      days,
    };
  }, [sessions, draft, today, training]);
}

export function WorkoutWidget({ size, today, date = today, showImports = true, onOpen }: { size: WidgetSize; today: string; date?: string; showImports?: boolean; onOpen: () => void }) {
  const t = useT();
  const weekdays = weekdayNames("narrow");
  const week = useWeekTraining(today);
  const training = useTrainingOptional();
  const healthRows = useMemo(
    (): HealthWorkout[] => {
      const byId = training?.health?.byId;
      // A lift logged in Mike has no Health row until Apple Health matches it,
      // and never gets one without a Health connection. It still belongs here.
      const own = liveSessions(training?.health?.sessions ?? training?.data.sessions ?? [])
        .filter((session) => !byId?.has(session.id))
        .map((session) => ({ session, source: "Mike" }));
      return [...(byId?.values() ?? []), ...own].sort((a, b) => a.session.startedAt.localeCompare(b.session.startedAt));
    },
    [training?.health, training?.data.sessions],
  );
  const hasImports = showImports && healthRows.some((row) => row.session.date === date);
  const status = week.inProgress ? t("Workout in progress") : week.doneToday ? t("Trained today") : t("Nothing logged today");
  return (
    <div className="today-workout" data-has-imports={hasImports ? "true" : "false"}>
      <WidgetCard id="workout" size={size} icon="train" tone="var(--v7-mineral)" label={t("Workout")} onOpen={onOpen} openLabel={t("Opens Train")}>
        <BigNumber value={String(week.workouts)} unit={t("{count, plural, one {workout this week} other {workouts this week}}", { count: week.workouts })} testId="widget-workouts-week" />
        <span className="tw-foot">
          <span className="tw-week-bars" aria-hidden="true">
            {week.days.map((day, i) => (
              <span key={day.key} data-done={day.done ? "true" : undefined} data-today={day.isToday ? "true" : undefined}>
                <i />
                {size === "medium" ? <small>{weekdays[(i + 1) % 7]}</small> : null}
              </span>
            ))}
          </span>
          <span className="tw-caption">
            {size === "medium" && week.minutes > 0 ? t("{status} · {minutes} min", { status, minutes: compactNumber(week.minutes) }) : status}
          </span>
        </span>
      </WidgetCard>
      {showImports ? <TodayWorkoutImports date={date} rows={healthRows} onOpen={onOpen} /> : null}
    </div>
  );
}
