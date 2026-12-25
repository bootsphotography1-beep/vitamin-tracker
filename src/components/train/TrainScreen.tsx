import { formatDate, useT } from "../../i18n";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { liveSessions } from "../../lib/train/stats";
import { Icon } from "../ui/Icon";
import { coachEnabled } from "../../lib/mikeFeatures";
import { SlideStackView } from "../motion/SlideStackView";
import { useReducedMotion } from "../motion/useReducedMotion";
import { useTraining } from "./TrainingContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import type { TrainPage } from "../../state/AppStateContext";
import { Coach } from "./shared";
import { TrainNavContext, routeKey, useTrainNav, type TrainNav, type TrainRoute } from "./nav";
import { PAGES } from "./pages";
import { HubDock } from "./HubDock";
import { WearableConnect } from "./WearableConnect";
import { CanvasSlot } from "../canvas/slot";
import { HistoryCard, StartCard, WeekCard } from "./TrainHome";
import { ImportPrompt } from "./WorkoutImport";
import "./hub.css";
import "./polish.css";

/** The pages under and at the one a widget asked for. `start` is the hub itself. */
const arrival = (page: TrainPage | null): TrainRoute[] => page && page !== "start" ? [{ name: "home" }, { name: page }] : [{ name: "home" }];

/** Train tab: the hub plus its pushed pages (plans, stats, past lifts, exercise, settings). `page` is where a home-screen
 *  widget asked to land, and `visit` goes up with each tap, so the same page opens afresh. */
export function TrainScreen({ page: asked = null, visit = 0 }: { page?: TrainPage | null; visit?: number }) {
  const [stack, setStack] = useState<TrainRoute[]>(() => arrival(asked));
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

  // A widget tapped while Train was already showing.
  const landed = useRef(visit);
  useLayoutEffect(() => {
    if (landed.current === visit) return;
    landed.current = visit;
    if (!asked) return;
    offsets.current = [];
    lastTop.current = 0;
    setStack(arrival(asked));
    const scroller = scrollerOf(anchor.current);
    if (scroller) scroller.scrollTop = 0;
  }, [asked, visit]);
  // The Start card is on the first screen on most phones. Where it is not, scroll just far enough. After the tab's own scroll
  // is put back, which happens in a layout effect of the app.
  const revealed = useRef<number>();
  useEffect(() => {
    if (asked !== "start" || route.name !== "home" || revealed.current === visit) return;
    revealed.current = visit;
    const scroller = scrollerOf(anchor.current);
    const card = anchor.current?.querySelector<HTMLElement>('[data-testid="train-start-card"]');
    if (scroller && card) revealCard(card, scroller);
  }, [asked, visit, route.name]);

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
        <Page key={visit}/>
      </SlideStackView>
    </div>
  </TrainNavContext.Provider>;
}

/** Not scrollIntoView: that can move the fixed shell too. */
function revealCard(card: HTMLElement, scroller: HTMLElement): void {
  const box = card.getBoundingClientRect(), view = scroller.getBoundingClientRect(), style = getComputedStyle(scroller);
  const below = box.bottom - (view.bottom - (parseFloat(style.scrollPaddingBottom) || 0));
  const room = box.top - (view.top + (parseFloat(style.scrollPaddingTop) || 0));
  if (below > 0) scroller.scrollTop += Math.max(0, Math.min(below, room));
}

/** The nearest scrolling ancestor (the app's main scroller), or the document. */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if (o === "auto" || o === "scroll") return n;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

function Hub() {
  const t = useT();
  const { data, health, premium, today, show } = useTraining();
  const { push } = useTrainNav();
  // Only pitch Mike Pro while upgrades are on sale (`paywall_enabled`); the avatar still opens Coach.
  const sell = Boolean(usePremiumOptional()?.paywallEnabled);
  const live = liveSessions(health?.sessions ?? data.sessions);
  return <div className="tr tr-home tr-hub" key="train">
    <header className="tr-between">
      <div><small>{formatDate(new Date(today + "T12:00"), { weekday: "long", month: "short", day: "numeric" })}</small><h1 className="mike-page-title" tabIndex={-1}>{t("Train")}</h1></div>
      <button className="tr-avatar" aria-label={t("Coach")} onClick={() => show("chat", "recommendations")}><Coach size={46}/></button>
    </header>
    <CanvasSlot screen="train" data={{}}>
      <StartCard/>
      <HistoryCard/>
      <WeekCard/>
    </CanvasSlot>
    {coachEnabled() && !premium && sell && <button className="tr-line tr-card" onClick={() => show("chat", "recommendations")}>
      <Coach size={40}/>
      <span>{t("Meet Coach")}<small>{t("Plan your next lift with Mike Pro")}</small></span><Icon name="chevronRight"/>
    </button>}
    {data.draft && <HubDock draft={data.draft}/>}
    {!live.length && <small className="tr-safety">{t("Lift within your limits. Stop if a movement hurts.")}</small>}
    <WearableConnect/>
    <div className="tr-links"><button onClick={() => push({ name: "settings" })}>{t("Train settings")}</button></div>
    <ImportPrompt/>
  </div>;
}
