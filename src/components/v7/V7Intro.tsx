import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../ui/Icon";
import { transitionOnboarding } from "../firstmeal/transitionOnboarding";
import { useReducedMotion } from "../motion/useReducedMotion";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { trackEvent, trackOnboardingStep } from "../../lib/analytics";
import { useOverlayScreen } from "../../lib/useScreenAnalytics";
import "../../styles/v7/v7.css";
import "../../styles/v7/intro.css";
import { BUDDIES, buddyById } from "./buddies";
import { BuddyCard } from "./BuddyCard";
import { BuddyAvatar } from "./BuddyAvatar";
import { ChoiceList, Glp1Choice } from "./Glp1Choice";
import { MikePillMark } from "./MikePillMark";
import { setBuddyPrefs, setGlp1Profile, useBuddyPrefs, type BuddyId } from "../../state/buddyStore";
import type { Glp1Frequency } from "../../lib/glp1Profile";
import { msg, useT } from "../../i18n";

/** The first two onboarding steps: choose a buddy, then the GLP-1 question. Everything stays on this device. */
export function V7Intro({ onDone }: { onDone?: () => void }) {
  const t = useT();
  const prefs = useBuddyPrefs();
  const reduced = useReducedMotion();
  const [step, setStep] = useState<"buddy" | "glp1">("buddy");
  const [dir, setDir] = useState<"forward" | "back">("forward");
  const [tapped, setPick] = useState<BuddyId | null>(prefs.buddy);
  // A buddy picked for them before any tap (the first-run splash lands on Sprig and preselects him) counts as their pick,
  // in the same render the store reports it.
  const pick = tapped ?? prefs.buddy;
  const buddy = buddyById(pick);
  const lastTrackedStep = useRef<string | null>(null);
  const finishedRef = useRef(false);

  const analyticsStep = step === "buddy" ? "buddy" : "intro_reminders";

  // Track only neutral step names/indices (never selections or answers), StrictMode-deduped.
  useOverlayScreen(`onboarding_${analyticsStep}`);
  useEffect(() => {
    if (lastTrackedStep.current === analyticsStep) return;
    lastTrackedStep.current = analyticsStep;
    trackOnboardingStep(analyticsStep, { step_index: step === "buddy" ? 1 : 2 });
  }, [analyticsStep, step]);

  const back = () => transitionOnboarding("back", () => {
    dragged.current = false;
    setDir("back");
    setStep("buddy");
  }, "intro");
  const stage = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ id: number; x: number; y: number; at: number; width: number; locked: boolean } | null>(null);
  const dragged = useRef(false);
  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if (step !== "glp1" || !event.isPrimary || event.button !== 0) return;
    swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, width: event.currentTarget.clientWidth || window.innerWidth, locked: false };
  };
  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipe.current;
    const host = stage.current;
    if (!start || start.id !== event.pointerId || !host) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.locked) {
      if (Math.hypot(dx, dy) < 8) return;
      if (dx <= 0 || Math.abs(dy) >= dx * 0.5) {
        swipe.current = null;
        return;
      }
      start.locked = dragged.current = true;
      if (!reduced) host.dataset.swipe = "dragging";
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (reduced) return;
    const { width } = start;
    const distance = Math.max(0, dx);
    host.style.transform = `translate3d(${Math.min(width, distance)}px, 0, 0)`;
    host.style.opacity = String(1 - 0.3 * Math.min(1, distance / (width * 0.35)));
  };
  const endSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipe.current;
    if (!start || start.id !== event.pointerId) return;
    swipe.current = null;
    const { width } = start;
    const dx = event.clientX - start.x;
    if (event.type === "pointerup" && start.locked && dx > 8 &&
        (dx > width * 0.35 || dx / Math.max(1, event.timeStamp - start.at) > 0.6)) {
      back();
      return;
    }
    const host = stage.current;
    if (!host) return;
    delete host.dataset.swipe;
    host.style.removeProperty("transform");
    host.style.removeProperty("opacity");
  };

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    trackEvent("onboarding_step_completed", { step: "intro_reminders", skipped: false });
    transitionOnboarding("forward", () => {
      setBuddyPrefs({ introDone: true });
      onDone?.();
    }, "intro");
  };

  return (
    <div
      className="v7 v7-intro"
      data-step={step}
      data-dir={dir}
      data-motion={reduced ? "still" : "animated"}
      role="dialog"
      aria-modal="true"
      aria-label={step === "buddy" ? t("Choose your buddy") : t("GLP-1 medications")}
    >
      <div className="v7-intro-top" data-onb-header>
        {step === "glp1" ? (
          <button type="button" className="v7-back" aria-label={t("Back")} data-testid="v7-intro-back" onClick={back}>
            <Icon name="chevronLeft" size={20} />
          </button>
        ) : null}
        {buddy ? (
          <span key="buddy-chip" className="v7-buddy-chip">
            <BuddyAvatar buddy={buddy.id} size={36} />
            <span className="v7-buddy-chip-name">{buddy.name}</span>
          </span>
        ) : (
          <span key="mike-mark" className="v7-mike-mark">
            <span className="v7-mike-mark-tile"><MikePillMark size={22} /></span>
            <span className="v7-mike-mark-name">Mike</span>
          </span>
        )}
        <OnboardingProgress chapter={1} fill={step === "buddy" ? 1 / 3 : 2 / 3} className="v7-intro-progress" />
      </div>
      <div
        className="v7-intro-scroll"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={endSwipe}
        onPointerCancel={endSwipe}
        onLostPointerCapture={endSwipe}
        onClickCapture={(event) => {
          if (dragged.current && event.detail > 0) {
            dragged.current = false;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
      <div key={step} className="v7-intro-step" ref={stage}>
        {step === "buddy" ? (
          <>
            <h1 className="v7-title v7-intro-title">{t("Choose your buddy")}</h1>
            <div className="v7-intro-cards" data-first role="radiogroup" aria-label={t("Buddy")}>
              {BUDDIES.map((b) => (
                <BuddyCard
                  key={b.id}
                  buddy={b}
                  selected={pick === b.id}
                  onSelect={() => {
                    setPick(b.id);
                    setBuddyPrefs({ buddy: b.id });
                  }}
                />
              ))}
            </div>
          </>
        ) : (
          <Glp1Step name={buddy?.name ?? "Mike"} buddyId={pick} />
        )}
      </div>
      </div>
      <div className="v7-intro-foot">
        <button
          type="button"
          className="v7-primary"
          data-onb-cta
          disabled={step === "buddy" && !pick}
          onClick={step === "buddy" ? () => {
            trackEvent("onboarding_step_completed", { step: "buddy", skipped: false });
            transitionOnboarding("forward", () => {
              setDir("forward");
              setStep("glp1");
            }, "intro");
          } : finish}
        >
          {t("Continue")}
        </button>
      </div>
    </div>
  );
}

const SCHEDULES: ReadonlyArray<{ value: Glp1Frequency; title: string }> = [
  { value: "weekly", title: msg("Weekly") },
  { value: "daily", title: msg("Daily") },
  { value: "unsure", title: msg("Not sure") },
];

function Glp1Step({ name, buddyId }: { name: string; buddyId: BuddyId | null }) {
  const t = useT();
  const prefs = useBuddyPrefs();
  const def = buddyById(buddyId);
  const schedules = useMemo(() => SCHEDULES.map((s) => ({ ...s, title: t(s.title) })), [t]);
  return (
    <>
      <h1 className="v7-title v7-intro-title">{t("Are you on any GLP-1 medications?")}</h1>
      <p className="v7-subline v7-intro-sub">
        {t("This helps {name} tailor your reminders. Share only what you are comfortable with, and change it anytime.", { name })}
      </p>
      <div className="v7-intro-cards">
        <Glp1Choice
          value={prefs.glp1}
          onChange={(next) => setGlp1Profile({ onGlp1: next === "yes", frequency: next === "yes" ? prefs.glp1Schedule : null })}
        />
        <div className="v7-followup" data-open={prefs.glp1 === "yes"} aria-hidden={prefs.glp1 !== "yes"}>
          <div>
            <div className="v7-followup-inner">
              <p className="v7-followup-q">{t("How often do you take it?")}</p>
              <ChoiceList compact label={t("How often")} options={schedules} value={prefs.glp1Schedule} onChange={(v) => setGlp1Profile({ onGlp1: true, frequency: v })} />
            </div>
          </div>
        </div>
      </div>
      {def ? (
        <div className="v7-intro-buddy">
          <img className="v7-art-light" data-onb-buddy src={def.light} alt="" width={120} height={120} />
          <img className="v7-art-dark" data-onb-buddy src={def.dark} alt="" width={120} height={120} />
        </div>
      ) : null}
    </>
  );
}
