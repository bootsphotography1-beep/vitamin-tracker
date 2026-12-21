import { useMemo } from "react";
import "../../styles/v7/v7.css";
import "../../styles/v7/intro.css";
import { Icon } from "../ui/Icon";
import { ChoiceList, Glp1Choice, type ChoiceOption } from "./Glp1Choice";
import { FREQUENCY_TITLES, GLP1_SETTINGS_COPY, glp1SettingsIntro } from "../../lib/glp1Copy";
import type { Glp1Frequency, Glp1Profile } from "../../lib/glp1Profile";
import { setGlp1Profile, useBuddyPrefs, useGlp1Profile } from "../../state/buddyStore";
import { useReminders } from "../../state/ReminderContext";
import { useT } from "../../i18n";

/** More › GLP-1: change or clear the Yes/No answer and how often. The answer stays on this
 *  device. Every change goes through setGlp1Profile, and the reminder planner picks it up
 *  from the buddy store, so reminders are rescheduled straight away. Choosing Yes asks for
 *  notification permission (iOS asks only once). */
export function Glp1Settings({ onBack }: { onBack: () => void }) {
  const t = useT();
  const frequencyOptions = useMemo<ReadonlyArray<ChoiceOption<Glp1Frequency>>>(
    () => (["weekly", "daily", "unsure"] as const).map((value) => ({ value, title: FREQUENCY_TITLES[value] })),
    [t],
  );
  const profile = useGlp1Profile();
  const buddy = useBuddyPrefs().buddy;
  const { privacyMode, setPrivacyMode, enableNativeNotifications } = useReminders();
  const choice = profile.onGlp1 === null ? null : profile.onGlp1 ? "yes" : "no";
  const showsDetails = privacyMode === "progress";
  const update = (next: Glp1Profile) => setGlp1Profile(next);

  return (
    <div className="v7 v7-buddy-picker" data-testid="glp1-settings">
      <div className="v7-connect-head" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <button type="button" className="v7-back" aria-label={t("Back")} onClick={onBack}>
          <Icon name="chevronLeft" size={20} />
        </button>
        <h1 className="v7-title" style={{ fontSize: 30 }} tabIndex={-1}>{GLP1_SETTINGS_COPY.title}</h1>
      </div>
      <p className="v7-subline">{glp1SettingsIntro(buddy)}</p>

      <p className="v7-followup-q" style={{ marginTop: 16 }}>{GLP1_SETTINGS_COPY.question}</p>
      <div className="v7-intro-cards" style={{ marginTop: 8 }}>
        <Glp1Choice
          value={choice}
          onChange={(next) => {
            update({ onGlp1: next === "yes", frequency: next === "yes" ? profile.frequency : null });
            if (next === "yes") void enableNativeNotifications();
          }}
        />
      </div>

      {profile.onGlp1 === true ? (
        <>
          <div style={{ marginTop: 16 }}>
            <p className="v7-followup-q">{GLP1_SETTINGS_COPY.frequencyQuestion}</p>
            <div style={{ marginTop: 8 }}>
              <ChoiceList
                compact
                label={GLP1_SETTINGS_COPY.frequencyLabel}
                options={frequencyOptions}
                value={profile.frequency}
                onChange={(frequency) => update({ onGlp1: true, frequency })}
              />
            </div>
          </div>

          <button
            type="button"
            className="settings-row"
            role="switch"
            aria-checked={showsDetails}
            data-testid="lock-screen-details-toggle"
            style={{ marginTop: 16, width: "100%" }}
            onClick={() => setPrivacyMode(showsDetails ? "private" : "progress")}
          >
            <span className="settings-row-copy">
              <strong>{GLP1_SETTINGS_COPY.detailsTitle}</strong>
              <span>{GLP1_SETTINGS_COPY.detailsDetail}</span>
            </span>
            <span className="settings-row-state" data-on={showsDetails ? "true" : undefined} aria-hidden="true">
              {showsDetails ? t("On") : t("Off")}
            </span>
          </button>
        </>
      ) : null}

      <div style={{ marginTop: 20 }}>
        <button
          type="button"
          className="v7-link-btn"
          disabled={profile.onGlp1 === null}
          onClick={() => update({ onGlp1: null, frequency: null })}
        >
          {GLP1_SETTINGS_COPY.clear}
        </button>
      </div>
    </div>
  );
}
