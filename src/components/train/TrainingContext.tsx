import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useAppState } from "../../state/AppStateContext";
import { usePremium } from "../../state/PremiumContext";
import { COACH_STORAGE_KEY } from "../../lib/coach/types";
import { rewardProgress, type RewardProgress } from "../../lib/coach/reward";
import { addDays, localDateKey, todayKey } from "../../lib/dates";
import { readTraining, type Training } from "../../lib/train/workout";
import { setRestEnd } from "../../lib/nativeNotifications";
import { getCoachIntroHistory, getRevenueCatPlugin } from "../../lib/revenueCat";
import { coachEnabled, quickLogEnabled } from "../../lib/mikeFeatures";
import { TrainOverlays } from "./TrainOverlays";
import { useWorkoutHeartRate } from "./useHeartRate";
import "./train.css";

type Page = "mealEntry" | "workoutEntry" | "logger" | "intro" | "offer" | "chat" | "quick" | "reward" | "summary" | "records" | null;
type Sheet = "progress" | null;
interface Offer { usedIntro: boolean; periods: { start: number; end: number }[] }
interface Value {
  heartRateMessage: string;
  saveSession: (session: Training["sessions"][number]) => boolean;
  data: Training; setData: Dispatch<SetStateAction<Training>>; today: string;
  premium: boolean; subscribed: boolean; coaching: boolean; reward: RewardProgress; trialAvailable: boolean;
  page: Page; show: (p: Page) => void; sheet: Sheet; present: (s: Sheet) => void;
}
const Context = createContext<Value | null>(null);
export const useTrainingOptional = () => useContext(Context);
export function useTraining() {
  const value = useTrainingOptional();
  if (!value) throw new Error("Missing Train provider");
  return value;
}

export function TrainingProvider({ children, suspended }: { children: ReactNode; suspended: boolean }) {
  const { state } = useAppState();
  const { isPremium, hasActiveSubscription, subscriptionReady } = usePremium();
  const [data, setData] = useState(readTraining);
  const [failed, setFailed] = useState(false);
  const [page, show] = useState<Page>(null);
  const [sheet, present] = useState<Sheet>(null);
  const [now, tick] = useState(Date.now);
  const [offer, setOffer] = useState<Offer>();
  const today = todayKey();
  const coachOn = coachEnabled();
  const quickLogOn = quickLogEnabled();
  const anyCoachPremiumOn = coachOn || quickLogOn;
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      tick(Date.now());
      if (!anyCoachPremiumOn) { setOffer({ usedIntro: false, periods: [] }); return; }
      // Verified StoreKit intro history from the MikeRevenueCat plugin (iOS only).
      if (!getRevenueCatPlugin()?.coachOffer) { setOffer({ usedIntro: false, periods: [] }); return; }
      void getCoachIntroHistory().then(info => { if (alive && info) setOffer(info); /* null: wait for verified status */ });
    };
    refresh();
    const timer = window.setInterval(() => tick(Date.now()), 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [hasActiveSubscription, anyCoachPremiumOn]);
  const reward = useMemo(() => {
    const periods = offer?.periods ?? [];
    const trialDays = Array.from({length:14}, (_,i) => addDays(today,-i)).filter(day =>
      periods.some(p => day >= localDateKey(new Date(p.start)) && day <= localDateKey(new Date(p.end - 1))));
    return rewardProgress({
      today, workouts: data.sessions.filter(s => s.endedAt && !s.deletedAt).map(s => s.date),
      foodDays: state.diary.filter(e => !e.id.startsWith("demo-") && e.grams > 0).map(e => e.date),
      earnedOn: data.earnedOn, trialDays, subscriber: hasActiveSubscription || !subscriptionReady || !offer,
      trial: periods.some(p => now >= p.start && now < p.end)
    });
  }, [data.sessions, data.earnedOn, state.diary, today, hasActiveSubscription, subscriptionReady, offer, now]);
  // Coach is `mike_pro` only: an active subscription, a grandfathered founding member, or an earned reward week.
  const premium = isPremium || reward.active;
  const coaching = coachOn && premium && data.settings.enabled;
  useEffect(() => {
    if (anyCoachPremiumOn && reward.unlock) setData(old => ({...old, earnedOn: today, rewardPending: true}));
  }, [anyCoachPremiumOn, reward.unlock, today]);
  useEffect(() => {
    if (!anyCoachPremiumOn || suspended || page || sheet || state.quickLog.open || state.portion || !data.rewardPending || hasActiveSubscription) return;
    if (reward.active) show("reward");
    setData(old => ({...old, rewardPending: false}));
  }, [anyCoachPremiumOn, suspended, page, sheet, state.quickLog.open, state.portion, data.rewardPending, reward.active, hasActiveSubscription]);
  useLayoutEffect(() => {
    try { localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(data)); setFailed(false); }
    catch { setFailed(true); }
  }, [data]);
  useEffect(() => {
    const reset = () => { show(null); present(null); setData(readTraining()); };
    window.addEventListener("mike:training-erased", reset);
    return () => window.removeEventListener("mike:training-erased", reset);
  }, []);
  // Only acknowledge an imported workout after local persistence succeeds.
  function saveSession(session: Training["sessions"][number]) {
    if (data.sessions.some(s => s.id === session.id)) return true;
    const next = { ...data, sessions: [...data.sessions, { ...session, untimed: true }] };
    try { localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(next)); }
    catch { setFailed(true); return false; }
    setData(next);
    return true;
  }
  const draft = suspended ? undefined : data.draft;
  const heartRateMessage = useWorkoutHeartRate(draft && data.settings.heartRate, draft, setData);
  const endAt = data.draft?.timer?.endAt;
  useEffect(() => { void setRestEnd(endAt ?? 0, data.settings.restTimerSound); }, [endAt, data.settings.restTimerSound]);
  return <Context.Provider value={{ data, setData, heartRateMessage, saveSession, today, premium, subscribed: hasActiveSubscription, coaching, reward, trialAvailable: !offer?.usedIntro, page, show, sheet, present }}>
    {children}
    {!suspended && <TrainOverlays />}
    {failed && <div role="alert" className="tr-storage">Device storage is full. Your latest changes haven’t been saved.</div>}
  </Context.Provider>;
}
