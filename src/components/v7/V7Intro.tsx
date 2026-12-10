import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../ui/Icon";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import "../../styles/v7/v7.css";
import "../../styles/v7/intro.css";
import { BUDDIES, buddyById } from "./buddies";
import { BuddyCard } from "./BuddyCard";
import { BuddyAvatar } from "./BuddyAvatar";
import { ChoiceList, Glp1Choice } from "./Glp1Choice";
import { MikePillMark } from "./MikePillMark";
import { setBuddyPrefs, setGlp1Profile, useBuddyPrefs, type BuddyId } from "../../state/buddyStore";
import type { Glp1Frequency } from "../../lib/glp1Profile";

/** The first two onboarding steps: choose a buddy, then the GLP-1 question. Everything stays on this device. */
export function V7Intro({ onDone }: { onDone?: () => void }) {
  const prefs = useBuddyPrefs();
  const [step, setStep] = useState<"buddy" | "glp1">("buddy");
  const [pick, setPick] = useState<BuddyId | null>(prefs.buddy);
  const buddy = buddyById(pick);

  const back = () => setStep("buddy");
  // Swipe back (static, no follow animation): a clear right swipe from anywhere on the GLP-1 step goes back. Vertical scroll wins.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: ReactPointerEvent) => { swipe.current = { x: e.clientX, y: e.clientY }; };
  const onUp = (e: ReactPointerEvent) => {
    const s0 = swipe.current; swipe.current = null;
    if (!s0 || step !== "glp1") return;
    const dx = e.clientX - s0.x, dy = e.clientY - s0.y;
    if (dx > 90 && Math.abs(dy) < Math.abs(dx) * 0.5) back();
  };

  const finish = () => {
    setBuddyPrefs({ introDone: true });
    onDone?.();
  };

  return (
    <div className="v7 v7-intro" role="dialog" aria-modal="true" aria-label={step === "buddy" ? "Choose your buddy" : "GLP-1 medications"}>
      <div className="v7-intro-top">
        {step === "glp1" ? (
          <button type="button" className="v7-back" aria-label="Back" data-testid="v7-intro-back" onClick={back}>
            <Icon name="chevronLeft" size={20} />
          </button>
        ) : null}
        {buddy ? (
          <span className="v7-buddy-chip">
            <BuddyAvatar buddy={buddy.id} size={36} />
            <span className="v7-buddy-chip-name">{buddy.name}</span>
          </span>
        ) : (
          <span className="v7-mike-mark">
            <span className="v7-mike-mark-tile"><MikePillMark size={22} /></span>
            <span className="v7-mike-mark-name">Mike</span>
          </span>
        )}
        <OnboardingProgress chapter={1} fill={step === "buddy" ? 1 / 3 : 2 / 3} className="v7-intro-progress" />
      </div>
      <div className="v7-intro-scroll" onPointerDown={onDown} onPointerUp={onUp}>
        {step === "buddy" ? (
          <>
            <h1 className="v7-title v7-intro-title">Choose your buddy</h1>
            <p className="v7-subline v7-intro-sub">They keep you company along the way. You can switch anytime in settings.</p>
            <div className="v7-intro-cards" data-first role="radiogroup" aria-label="Buddy">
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
      <div className="v7-intro-foot">
        <button
          type="button"
          className="v7-primary"
          disabled={step === "buddy" && !pick}
          onClick={() => (step === "buddy" ? setStep("glp1") : finish())}
        >
          Continue
        </button>
      </div>
    </div>
  );
}

const SCHEDULES: ReadonlyArray<{ value: Glp1Frequency; title: string }> = [
  { value: "weekly", title: "Weekly" },
  { value: "daily", title: "Daily" },
  { value: "unsure", title: "Not sure" },
];

function Glp1Step({ name, buddyId }: { name: string; buddyId: BuddyId | null }) {
  const prefs = useBuddyPrefs();
  const def = buddyById(buddyId);
  return (
    <>
      <h1 className="v7-title v7-intro-title">Are you on any GLP-1 medications?</h1>
      <p className="v7-subline v7-intro-sub">
        This helps {name} tailor your reminders. Share only what you are comfortable with, and change it anytime.
      </p>
      <div className="v7-intro-cards">
        <Glp1Choice
          value={prefs.glp1}
          onChange={(next) => setGlp1Profile({ onGlp1: next === "yes", frequency: next === "yes" ? prefs.glp1Schedule : null })}
        />
        <div className="v7-followup" data-open={prefs.glp1 === "yes"} aria-hidden={prefs.glp1 !== "yes"}>
          <div>
            <div className="v7-followup-inner">
              <p className="v7-followup-q">How often do you take it?</p>
              <ChoiceList compact label="How often" options={SCHEDULES} value={prefs.glp1Schedule} onChange={(v) => setGlp1Profile({ onGlp1: true, frequency: v })} />
            </div>
          </div>
        </div>
      </div>
      <p className="v7-hint" style={{ marginTop: 14 }}>Choosing Yes adds a short follow-up.</p>
      {def ? (
        <div className="v7-intro-buddy">
          <span className="v7-bubble">No pressure. Skip anything you like.</span>
          <img className="v7-art-light" src={def.light} alt="" width={120} height={120} />
          <img className="v7-art-dark" src={def.dark} alt="" width={120} height={120} />
        </div>
      ) : null}
    </>
  );
}
