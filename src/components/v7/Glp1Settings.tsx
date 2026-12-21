import { useMemo } from "react";
import "../../styles/glp1-settings.css";
import { MikePillMark } from "./MikePillMark";
import { MoCard, MoPageHead, MoReveal, MoSegmented, MoToggleRow } from "../more/MoreUi";
import { FREQUENCY_TITLES, GLP1_SETTINGS_COPY, glp1SettingsIntro } from "../../lib/glp1Copy";
import type { Glp1Frequency, Glp1Profile } from "../../lib/glp1Profile";
import type { MissedMealScheduleItem } from "../../lib/mealCheckInNotifications";
import { setGlp1Profile, useGlp1Profile } from "../../state/devicePrefs";
import { useReminders } from "../../state/ReminderContext";
import { formatDate, useT } from "../../i18n";

/** The clock as the iPhone Lock Screen sets it: no AM or PM. */
function lockClock(at: Date): string {
  const hour = formatDate(at, { hour: "numeric" }).replace(/\D/g, "");
  return `${hour}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** The next check-in on a small Lock Screen: the planner's own words and time, not a sample. */
function LockScreenPreview({ item }: { item: MissedMealScheduleItem }) {
  const t = useT();
  const at = new Date(item.fireAt);
  return (
    <div className="glp1-lock" data-testid="glp1-lock-preview" role="img" aria-label={t("Notification preview. {title}. {body}", { title: item.title, body: `${item.subtitle} ${item.body}` })}>
      <div aria-hidden="true">
        <p className="glp1-lock-date">{formatDate(at, { weekday: "long", month: "long", day: "numeric" })}</p>
        <p className="glp1-lock-time">{lockClock(at)}</p>
      </div>
      <div className="glp1-lock-note" aria-hidden="true">
        <span className="glp1-lock-app"><MikePillMark size={30} /></span>
        <span className="glp1-lock-copy">
          <strong>{item.title}</strong>
          <span>{item.subtitle}</span>
          <span className="glp1-lock-body">{item.body}</span>
        </span>
      </div>
    </div>
  );
}

/** Profile › GLP-1: change or clear the Yes/No answer and how often. The answer stays on this
 *  device. Every change goes through setGlp1Profile, and the reminder planner picks it up
 *  from the device preferences, so reminders are rescheduled straight away. Choosing Yes asks for
 *  notification permission (iOS asks only once). The Lock Screen preview shows only while details
 *  are on: with them off, there is nothing personal to preview. */
export function Glp1Settings({ onBack }: { onBack: () => void }) {
  const t = useT();
  const frequencyOptions = useMemo(
    () => (["weekly", "daily", "unsure"] as const).map((value: Glp1Frequency) => ({ value, title: FREQUENCY_TITLES[value] })),
    [t],
  );
  const profile = useGlp1Profile();
  const { privacyMode, setPrivacyMode, enableNativeNotifications, nextCheckIn } = useReminders();
  const answered = profile.onGlp1 !== null;
  const onGlp1 = profile.onGlp1 === true;
  const showsDetails = privacyMode === "progress";
  const update = (next: Glp1Profile) => setGlp1Profile(next);

  return (
    <div className="mo-page glp1-page" data-testid="glp1-settings">
      <MoPageHead title={GLP1_SETTINGS_COPY.title} onBack={onBack} inBar />

      <MoReveal show={onGlp1}>
        <div className="glp1-gap">
          <MoCard>
            <MoReveal show={showsDetails && nextCheckIn !== null}>
              {nextCheckIn ? <LockScreenPreview item={nextCheckIn} /> : null}
            </MoReveal>
            <MoToggleRow
              title={GLP1_SETTINGS_COPY.detailsTitle}
              detail={showsDetails ? GLP1_SETTINGS_COPY.detailsOn : GLP1_SETTINGS_COPY.detailsOff}
              on={showsDetails}
              onToggle={() => setPrivacyMode(showsDetails ? "private" : "progress")}
              testId="lock-screen-details-toggle"
            />
          </MoCard>
        </div>
      </MoReveal>

      <MoCard>
        <div className="glp1-answer">
          <span className="mo-row-title">{GLP1_SETTINGS_COPY.answerLabel}</span>
          <MoSegmented
            small
            label={t("GLP-1 medications")}
            options={[{ value: "yes", title: t("Yes") }, { value: "no", title: t("No") }]}
            value={answered ? (onGlp1 ? "yes" : "no") : null}
            onChange={(next) => {
              update({ onGlp1: next === "yes", frequency: next === "yes" ? profile.frequency : null });
              if (next === "yes") void enableNativeNotifications();
            }}
          />
        </div>
        <MoReveal show={onGlp1}>
          <div className="glp1-often">
            <span className="mo-row-title">{GLP1_SETTINGS_COPY.frequencyQuestion}</span>
            <MoSegmented
              label={GLP1_SETTINGS_COPY.frequencyLabel}
              options={frequencyOptions}
              value={profile.frequency}
              onChange={(frequency) => update({ onGlp1: true, frequency })}
            />
          </div>
        </MoReveal>
      </MoCard>

      <p className="mo-footnote glp1-note">{glp1SettingsIntro()}</p>
      <button type="button" className="glp1-clear" disabled={!answered} onClick={() => update({ onGlp1: null, frequency: null })}>
        {GLP1_SETTINGS_COPY.clear}
      </button>
    </div>
  );
}
