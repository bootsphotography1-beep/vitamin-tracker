import { formatDate, useT, weekdayNames } from "../../i18n";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays } from "../../lib/dates";
import { plans, startDraft, startHintedDraft } from "../../lib/train/workout";
import { countedSets, liveSessions, sessionDurationLabel, weekStart, weekStats } from "../../lib/train/stats";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { haptic } from "../../lib/haptics";
import { Icon } from "../ui/Icon";
import { coachEnabled } from "../../lib/mikeFeatures";
import { SlideStackView } from "../motion/SlideStackView";
import { useReducedMotion } from "../motion/useReducedMotion";
import { useTraining } from "./TrainingContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import { Coach } from "./shared";
import { TrainNavContext, routeKey, useTrainNav, type TrainNav, type TrainRoute } from "./nav";
import { PAGES } from "./pages";
import { HubDock } from "./HubDock";
import { HealthWorkouts } from "./HealthWorkouts";
import { WearableConnect } from "./WearableConnect";
import { MuscleMapCard } from "./MuscleMap";
import "./hub.css";
import "./polish.css";

/** Train tab: the hub plus its pushed pages (plans, stats, past lifts, exercise, settings). */
export function TrainScreen() {
  const [stack, setStack] = useState<TrainRoute[]>([{ name: "home" }]);
  const push = useCallback((route: TrainRoute) => setStack(s => [...s, route]), []);
  const back = useCallback(() => setStack(s => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const replace = useCallback((route: TrainRoute) => setStack(s => [...s.slice(0, -1), route]), []);
  const home = useCallback(() => setStack([{ name: "home" }]), []);
  const route = stack[stack.length - 1];
  const nav = useMemo<TrainNav>(() => ({ route, push, back, replace, home }), [route, push, back, replace, home]);
  const Page = route.name === "home" ? Hub : PAGES[route.name];
  const reduced = useReducedMotion();
  const anchor = useRef<HTMLDivElement>(null);

  // Tapping the Train tab while already on it pops back to the hub (iOS
  // behaviour); at the hub it scrolls to the top instead. App dispatches
  // `mike:tab-reselect` with the Train view id ("recommendations").
  useEffect(() => {
    const onReselect = (event: Event) => {
      const view = (event as CustomEvent<{ view?: string }>).detail?.view;
      if (view !== "recommendations") return;
      if (stack.length > 1) {
        home();
      } else {
        scrollerOf(anchor.current)?.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      }
    };
    window.addEventListener("mike:tab-reselect", onReselect);
    return () => window.removeEventListener("mike:tab-reselect", onReselect);
  }, [stack.length, home, reduced]);

  // A pushed page starts at the top; going back returns to where that page was.
  const offsets = useRef<number[]>([]);
  const depth = useRef(stack.length);
  const lastTop = useRef(0); // the current page's scroll, kept up to date by the listener below
  useLayoutEffect(() => {
    const scroller = scrollerOf(anchor.current);
    const before = depth.current;
    depth.current = stack.length;
    if (!scroller || before === stack.length) return;
    if (stack.length > before) {
      offsets.current[before - 1] = lastTop.current;
      scroller.scrollTop = 0;
    } else {
      scroller.scrollTop = offsets.current[stack.length - 1] ?? 0;
    }
  }, [stack.length]);
  useLayoutEffect(() => {
    const scroller = scrollerOf(anchor.current);
    if (!scroller) return;
    const onScroll = () => { lastTop.current = scroller.scrollTop; };
    onScroll();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, []);

  // A workout can finish from a pushed page or a previously scrolled tab.
  const { page } = useTraining();
  const completing = page === "summary" || page === "records";
  useLayoutEffect(() => {
    if (!completing) return;
    if (stack.length > 1) home();
    else {
      const scroller = scrollerOf(anchor.current);
      if (scroller) scroller.scrollTop = 0;
    }
  }, [completing, stack.length, home]);

  return <TrainNavContext.Provider value={nav}>
    <div ref={anchor} style={{ display: "contents" }}>
      <SlideStackView viewKey={routeKey(route)} isChild={stack.length > 1} onBack={back}>
        <Page/>
      </SlideStackView>
    </div>
  </TrainNavContext.Provider>;
}

/** The nearest scrolling ancestor (the app's main scroller), or the document. */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if (o === "auto" || o === "scroll") return n;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

function shortDate(day: string) {
  return formatDate(new Date(day + "T12:00"), { month: "short", day: "numeric" });
}
function weekday(day: string) {
  return formatDate(new Date(day + "T12:00"), { weekday: "short", month: "short", day: "numeric" });
}
/** "Dec 7 – 13" or "Nov 30 – Dec 6". */
export function weekRange(start: string) {
  const end = addDays(start, 6);
  const a = new Date(start + "T12:00"), b = new Date(end + "T12:00");
  return shortDate(start) + " – " + (a.getMonth() === b.getMonth() ? String(b.getDate()) : shortDate(end));
}

function Hub() {
  const t = useT();
  const { data, setData, health, premium, today, show } = useTraining();
  const { push } = useTrainNav();
  const coachOn = coachEnabled();
  // Only pitch Mike Pro while upgrades are on sale (`paywall_enabled`); the avatar still opens Coach.
  const sell = Boolean(usePremiumOptional()?.paywallEnabled);
  const plan = plans.find(p => p.id === data.planId) ?? plans[3];
  const current = plan.days[data.day] ?? plan.days[0];
  const dayName = current.name.replace("Full body ", "Day ");
  const date = new Date(today + "T12:00");
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const month = today.slice(0, 7);
  const live = liveSessions(health?.sessions ?? data.sessions);
  const dates = live.filter(s => s.date.startsWith(month)).map(s => s.date);
  const days = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const thisWeek = weekStart(today);
  const unit = data.settings.unit;
  // Early in a week with nothing logged yet, the card shows last week.
  const stats = useMemo(() => {
    const now = weekStats(data.sessions, thisWeek, unit);
    return now.workouts ? now : weekStats(data.sessions, addDays(thisWeek, -7), unit);
  }, [data.sessions, thisWeek, unit]);
  // Converted volume reads as approximate, like the stats page.
  const mixedUnits = live.some(s => s.date >= stats.start && s.date <= stats.end &&
    s.exercises.some(e => countedSets(e.sets).some(set => set.load && set.load.unit !== unit)));
  const last = live.slice().sort((a, b) => (a.endedAt! < b.endedAt! ? 1 : -1))[0];
  const lastName = last && (last.name ?? data.plans.find(p => p.id === last.customPlanId)?.name ??
    plans.find(p => p.id === last.programId)?.days.find(d => d.id === last.dayId)?.name ?? t("Workout"));
  const max = Math.max(1, ...stats.days);
  // Start workout is always blank: no program, exercises, sets or hints. The person adds exercises as they go.
  const start = () => {
    if (!data.draft) setData(old => old.draft ? old : { ...old, draft: startDraft(unit) });
    haptic("medium");
    show("logger");
  };
  // Today's program day starts from the plans card, with last session's values as hints.
  const startPlan = () => {
    if (!data.draft) {
      const draft = startHintedDraft(unit, data.sessions, plan, data.day);
      setData(old => old.draft ? old : { ...old, draft, planId: plan.id, day: data.day });
    }
    haptic("medium");
    show("logger");
  };
  const loggedToday = last?.date === today;
  const historyCard = <button className="tr-line tr-card" onClick={() => push({ name: "history" })}>
      <span className="tr-tile"><Icon name="history"/></span>
      <span>{health?.byId.size ? t("All workouts") : t("Past lifts")}<small>{last ? t("{name} · {date} · {duration}", { name: lastName, date: weekday(last.date), duration: sessionDurationLabel(last) }) : t("Finish a workout to see it here")}</small></span>
      <Icon name="chevronRight"/>
    </button>;
  const narrowWeekdays = weekdayNames("narrow");
  const mondayFirstWeekdays = [...narrowWeekdays.slice(1), narrowWeekdays[0]];
  return <div className="tr tr-home tr-hub" key="train">
    <header className="tr-between">
      <div><small>{formatDate(date, { weekday: "long", month: "short", day: "numeric" })}</small><h1 className="mike-page-title" tabIndex={-1}>{t("Train")}</h1></div>
      <button className="tr-avatar" aria-label={t("Coach")} onClick={() => show("chat", "recommendations")}><Coach size={46}/></button>
    </header>
    <button className="tr-card tr-calendar" aria-label={health?.byId.size ? t("All workouts") : t("Past lifts")} onClick={() => push({ name: "history" })}>
      <span className="tr-between">{formatDate(date, { month: "long" })}<small>{t("{count, plural, one {# workout} other {# workouts}}", { count: dates.length })}</small></span>
      <span className="tr-days">
        {mondayFirstWeekdays.map((s, i) => <small key={i}>{s}</small>)}
        {Array.from({ length: Math.ceil((days + offset) / 7) * 7 }, (_, i) => {
          const d = new Date(first.getFullYear(), first.getMonth(), i + 1 - offset);
          const dayKey = month + "-" + String(d.getDate()).padStart(2, "0");
          const inside = d.getMonth() === first.getMonth();
          return <span key={dayKey + i} data-done={inside && dates.includes(dayKey)} data-today={inside && today === dayKey} data-muted={!inside || dayKey > today}>{d.getDate()}</span>;
        })}
      </span>
    </button>
    <button className="tr-primary" onClick={start}><Icon name="train"/>{data.draft ? t("Resume workout") : t("Start workout")}</button>
    {loggedToday && historyCard}
    <button className="tr-card tr-line" onClick={() => { haptic("light"); show("workoutEntry"); }}>
      <span className="tr-tile"><Icon name="edit"/></span><span>{t("Type a workout")}<small>{t("Log exercises, sets and reps after training")}</small></span><Icon name="chevronRight"/>
    </button>
    <HealthWorkouts/>
    <div className="tr-line tr-card tr-plan-today">
      <button type="button" className="tr-plan-open" onClick={() => { haptic("selection"); push({ name: "plans" }); }}>
        <span className="tr-tile"><Icon name="library"/></span>
        <span>{t("Plans & programs")}<small>{data.plans.length
          ? t("{count} custom · {plan} · {day} today", { count: data.plans.length, plan: plan.name, day: dayName })
          : t("{plan} · {day} today", { plan: plan.name, day: dayName })}</small></span>
        <Icon name="chevronRight"/>
      </button>
      {!data.draft && <button type="button" className="tr-today-start" onClick={startPlan}>{t("Start {day}", { day: dayName })}</button>}
    </div>
    <button className="tr-card tr-hub-stats" onClick={() => push({ name: "stats", week: stats.start })} aria-label={t("Weekly stats, {range}", { range: weekRange(stats.start) })}>
      <span className="tr-between"><span><b>{t("Weekly stats")}</b> <small>· {weekRange(stats.start)}</small></span><Icon name="chevronRight"/></span>
      <span className="tr-hub-row">
        <span><strong>{mixedUnits ? "≈" : ""}{formatAmount(stats.volume)} {unitLabel(unit)}</strong><small>{t("Volume")}</small></span>
        <span><strong>{stats.workouts}</strong><small>{t("Lifts")}</small></span>
        <span><strong className="tr-accent">{stats.prs.length}</strong><small>{t("PRs")}</small></span>
        <span className="tr-hub-bars" aria-hidden="true">{stats.days.map((v, i) =>
          <i key={i} data-empty={!v} style={{ transform: "scaleY(" + (v ? Math.max(.18, v / max) : .12) + ")", animationDelay: i * 30 + "ms" }}/>)}</span>
      </span>
    </button>
    <MuscleMapCard sessions={data.sessions} today={today}/>
    {!loggedToday && historyCard}
    {!coachOn ? <button className="tr-line tr-card" onClick={() => show("chat", "recommendations")}>
      <Coach size={40}/>
      <span>{t("Coach")}<small>{t("Under construction")}</small></span><Icon name="chevronRight"/>
    </button> : (premium || !sell) ? null : <button className="tr-line tr-card" onClick={() => show("chat", "recommendations")}>
      <Coach size={40}/>
      <span>{t("Meet Coach")}<small>{t("Plan your next lift with Mike Pro")}</small></span><Icon name="chevronRight"/>
    </button>}
    {data.draft && <HubDock draft={data.draft}/>}
    {!live.length && <small className="tr-safety">{t("Lift within your limits. Stop if a movement hurts.")}</small>}
    <WearableConnect/>
    <div className="tr-links"><button onClick={() => push({ name: "settings" })}>{t("Train settings")}</button></div>
  </div>;
}
