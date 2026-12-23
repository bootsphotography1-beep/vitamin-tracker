import { useEffect, useId, useRef, useState } from "react";
import { MoPageHead, MoReveal } from "../more/MoreUi";
import type { NutrientId } from "../../data/nutrients";
import { formatTime12h } from "../../lib/localTime";
import { DAILY_NUDGE_NUTRIENTS, AGE_SEX_REQUIRED_NUTRIENTS, hasDriAgeAndSex } from "../../lib/lowNutrients";
import {
  isClockInQuietHours,
  NUDGE_LABELS,
  FIRST_CHECK_IN,
  sendTimeOptions,
  type NudgeFrequency,
} from "../../lib/nutrientNudges";
import { isNativeNotificationsAvailable } from "../../lib/nativeNotifications";
import { useRemindersOptional } from "../../state/ReminderContext";
import { useNutrientNudges } from "../../state/NutrientNudgeContext";
import { useWaterRemindersOptional } from "../../state/WaterReminderContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { gapTone } from "./gapsModel";
import { BellOffIcon, CheckIcon, ChevronRightIcon, NudgePreview } from "./NudgeParts";
import { haptic } from "../../lib/haptics";
import { msg, useT } from "../../i18n";

export const SETTINGS_COPY = {
  title: msg("Notifications"),
  intro: msg("A late-day check on what’s left toward today’s targets, based on your logged meals."),
  master: msg("Nutrient nudges"),
  masterSub: msg("Worked out on your iPhone."),
  deniedTitle: msg("Notifications are off for Mike"),
  deniedBody: msg("To get nudges, allow notifications for Mike in iOS Settings. Everything else in Mike keeps working."),
  openSettings: msg("Open Settings"),
  howOften: msg("How often"),
  when: msg("When"),
  sendAround: msg("Send around"),
  quietHours: msg("Quiet hours"),
  quietFoot: msg("Quiet hours apply to every Mike notification."),
  nutrients: msg("Nutrients"),
  nutrientsSub: msg("Mike only nudges about what you pick. A nutrient with no food data never counts as low."),
  ageSexFoot: msg("Iron, calcium and potassium need your age and sex for a fair target. Add them in Profile › Daily targets."),
  lockScreen: msg("Lock Screen"),
  showNames: msg("Show names and amounts"),
  showNamesSub: msg("When off, nudges say “You have a gentle nutrient note.”"),
  preview: msg("Preview"),
  privacy: msg("Nothing about your nudges is sent to Mike’s servers or to analytics."),
  backedOff: msg("The last 3 nudges went unopened, so Mike slowed to a weekly check-in. Pick how often to change it back."),
  test: msg("Send a test notification"),
  testSub: msg("Arrives in 5 seconds. Lock your iPhone to see it there."),
  testSent: msg("On its way. Lock your iPhone now."),
  testFailed: msg("That didn’t send. Check Mike’s notifications in iOS Settings."),
  sendInQuiet: msg("Your send time is inside quiet hours, so nudges skip those days. Move one of them to start again."),
  waterMaster: msg("Water reminders"),
  waterMasterSub: msg("A gentle nudge to drink water, roughly every hour."),
  waterPauseOnGoal: msg("Pause when goal is met"),
  waterPauseOnGoalSub: msg("Stop today’s reminders once you’ve reached your water goal."),
  waterRandomized: msg("Reminders arrive at random intervals, never on the hour."),
} as const;

const DAILY_OPTION = { value: "daily", title: msg("Daily"), sub: msg("Up to 1 a day, only when something is low") } as const;

export const FREQUENCY_OPTIONS: ReadonlyArray<{ value: NudgeFrequency; title: string; sub: string }> = [
  { value: "few-weekly", title: msg("A few times a week"), sub: msg("Up to 3 nudges, never two days in a row") },
  DAILY_OPTION,
  { value: "weekly", title: msg("Weekly check-in"), sub: msg("Sunday’s targets at your chosen time") },
];

function quietOptions(): string[] {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += 30) out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  return out;
}

/** Profile › Notifications (07; 06 when iOS has notifications off for Mike). */
export function NotificationSettings({ onBack }: { onBack: () => void }) {
  const t = useT();
  const nudges = useNutrientNudges();
  const waterReminders = useWaterRemindersOptional();
  const { profile } = useNutritionProfile();
  const { settings, updateSettings, access, effectiveEnabled, quietHours, setQuietHours } = nudges;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [quietOpen, setQuietOpen] = useState(false);
  const sendId = useId();
  const denied = access === "denied";
  const native = isNativeNotificationsAvailable();
  const reminders = useRemindersOptional();
  const sendTest = reminders?.sendNativeTestNotification;
  const [test, setTest] = useState<"idle" | "sent" | "failed">("idle");
  const onTest = async () => {
    if (!sendTest) return;
    haptic("light");
    setTest((await sendTest()) ? "sent" : "failed");
  };

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const toggleMaster = () => {
    if (effectiveEnabled) {
      nudges.turnOff();
      return;
    }
    if (denied || access === "unsupported") return;
    if (!native) void nudges.turnOn();
    else if (access === "on") updateSettings({ enabled: true });
    else nudges.openExplainer();
  };

  const toggleNutrient = (id: NutrientId) => {
    const on = settings.nutrients.includes(id);
    const next = on ? settings.nutrients.filter((n) => n !== id) : DAILY_NUDGE_NUTRIENTS.filter((n) => n === id || settings.nutrients.includes(n));
    updateSettings({ nutrients: next });
  };

  const sendInQuiet = isClockInQuietHours(settings.sendTime, quietHours);
  const early = settings.sendTime < FIRST_CHECK_IN;
  const ageSexMissing = !hasDriAgeAndSex(profile);
  const dim = effectiveEnabled ? "" : " nn-disabled";

  return (
    <div className="v7 nn nn-page mo-page" data-testid="notification-settings">
      <MoPageHead title={t(SETTINGS_COPY.title)} onBack={onBack} headingRef={headingRef} intro={t(SETTINGS_COPY.intro)} />

      {denied ? (
        <div className="nn-card nn-denied-wrap" data-testid="nudge-denied">
          <div className="nn-denied">
            <span className="nn-denied-icon" aria-hidden="true"><BellOffIcon /></span>
            <div className="nn-denied-text">
              <p className="nn-denied-title">{t(SETTINGS_COPY.deniedTitle)}</p>
              <p className="nn-denied-body">{native ? t(SETTINGS_COPY.deniedBody) : t("Allow notifications for Mike in your browser’s site settings.")}</p>
              {native && <button type="button" className="nn-primary nn-primary--compact" data-testid="nudge-open-settings" onClick={() => void nudges.openSystemSettings()}>
                {t(SETTINGS_COPY.openSettings)}
              </button>}
            </div>
          </div>
        </div>
      ) : null}

      <div className="nn-card nn-card--hero">
        <button
          type="button"
          className="nn-row"
          role="switch"
          aria-checked={effectiveEnabled}
          aria-disabled={denied || access === "unsupported" || undefined}
          data-testid="nudge-master"
          onClick={toggleMaster}
        >
          <span className="nn-row-text">
            <span className="nn-row-title">{t(SETTINGS_COPY.master)}</span>
            <span className="nn-row-sub">{native ? t(SETTINGS_COPY.masterSub) : access === "unsupported"
              ? t("Notifications aren’t available in this browser.") : t("While Mike is open in your browser.")}</span>
          </span>
          <span className="nn-switch" data-on={effectiveEnabled ? "true" : undefined} aria-hidden="true" />
        </button>
      </div>

      <div className={`nn-group${dim}`} aria-disabled={!effectiveEnabled || undefined}>
        <p className="nn-label" id={`${sendId}-often`}>{t(SETTINGS_COPY.howOften)}</p>
        {nudges.dailyCadenceRequired ? (
          <div className="nn-card">
            <div className="nn-row" data-testid="nudge-daily-cadence">
              <span className="nn-row-text">
                <span className="nn-row-title">{t(DAILY_OPTION.title)}</span>
                <span className="nn-row-sub">{t(DAILY_OPTION.sub)}</span>
              </span>
            </div>
          </div>
        ) : (
          <div className="nn-card" role="radiogroup" aria-labelledby={`${sendId}-often`}>
            {FREQUENCY_OPTIONS.map((option) => {
              const checked = settings.frequency === option.value && !nudges.backedOff
                || (nudges.backedOff && option.value === "weekly");
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  className="nn-row"
                  data-testid={`nudge-frequency-${option.value}`}
                  onClick={() => updateSettings({ frequency: option.value })}
                >
                  <span className="nn-row-text">
                    <span className="nn-row-title">{t(option.title)}</span>
                    <span className="nn-row-sub">{t(option.sub)}</span>
                  </span>
                  <span className="nn-radio-dot" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}
        {nudges.backedOff ? <p className="nn-note" data-testid="nudge-backoff">{t(SETTINGS_COPY.backedOff)}</p> : null}
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{t(SETTINGS_COPY.when)}</p>
        <div className="nn-card">
          <div className="nn-row nn-row--select nn-row--compact">
            <span className="nn-row-text"><span className="nn-row-title">{t(SETTINGS_COPY.sendAround)}</span></span>
            <span className="nn-row-value"><span>{formatTime12h(settings.sendTime)}</span><ChevronRightIcon /></span>
            <select
              id={sendId}
              className="nn-time-select"
              aria-label={t(SETTINGS_COPY.sendAround)}
              data-testid="nudge-send-time"
              value={settings.sendTime}
              onChange={(e) => updateSettings({ sendTime: e.target.value })}
            >
              {early && <option disabled value={settings.sendTime}>{formatTime12h(settings.sendTime)}</option>}
              {sendTimeOptions().map((time) => (
                <option key={time} value={time} disabled={isClockInQuietHours(time, quietHours) && time !== settings.sendTime}>
                  {formatTime12h(time)}
                </option>
              ))}
            </select>
          </div>
          {early && <p className="nn-note">{t("Nudges are paused. Choose a time from 4 PM onward.")}</p>}
          <button type="button" className="nn-row nn-row--compact" aria-expanded={quietOpen} data-testid="nudge-quiet-hours" onClick={() => setQuietOpen((o) => !o)}>
            <span className="nn-row-text"><span className="nn-row-title">{t(SETTINGS_COPY.quietHours)}</span></span>
            <span className="nn-row-value">
              <span>{formatTime12h(quietHours.quietFrom)} – {formatTime12h(quietHours.quietUntil)}</span>
              <ChevronRightIcon />
            </span>
          </button>
          <MoReveal show={quietOpen}>
            <div className="nn-quiet-editor">
              <label>
                {t("From")}
                <select value={quietHours.quietFrom} data-testid="nudge-quiet-from" onChange={(e) => setQuietHours({ ...quietHours, quietFrom: e.target.value })}>
                  {quietOptions().map((t) => <option key={t} value={t}>{formatTime12h(t)}</option>)}
                </select>
              </label>
              <label>
                {t("Until")}
                <select value={quietHours.quietUntil} data-testid="nudge-quiet-until" onChange={(e) => setQuietHours({ ...quietHours, quietUntil: e.target.value })}>
                  {quietOptions().map((t) => <option key={t} value={t}>{formatTime12h(t)}</option>)}
                </select>
              </label>
            </div>
          </MoReveal>
        </div>
        <p className="nn-foot nn-group-foot">{t(SETTINGS_COPY.quietFoot)}</p>
        {sendInQuiet ? <p className="nn-warn" role="status">{t(SETTINGS_COPY.sendInQuiet)}</p> : null}
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{t(SETTINGS_COPY.nutrients)}</p>
        <p className="nn-sub">{t(SETTINGS_COPY.nutrientsSub)}</p>
        <div className="nn-chips" role="group" aria-label={t(SETTINGS_COPY.nutrients)}>
          {DAILY_NUDGE_NUTRIENTS.map((id) => {
            const on = settings.nutrients.includes(id);
            const label = NUDGE_LABELS[id];
            return (
              <button
                key={id}
                type="button"
                className="nn-chip"
                aria-pressed={on}
                data-testid={`nudge-chip-${id}`}
                onClick={() => toggleNutrient(id)}
              >
                <span className="nn-dot" data-tone={gapTone(id)} aria-hidden="true" />
                {label ? t(label) : null}
                <CheckIcon />
              </button>
            );
          })}
        </div>
        {ageSexMissing && settings.nutrients.some((id) => AGE_SEX_REQUIRED_NUTRIENTS.has(id)) ? (
          <p className="nn-foot nn-group-foot">{t(SETTINGS_COPY.ageSexFoot)}</p>
        ) : null}
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{t(SETTINGS_COPY.lockScreen)}</p>
        <div className="nn-card nn-card--hero">
          <button
            type="button"
            className="nn-row"
            role="switch"
            aria-checked={settings.showNutrientNames}
            data-testid="nudge-show-names"
            onClick={() => updateSettings({ showNutrientNames: !settings.showNutrientNames })}
          >
            <span className="nn-row-text">
              <span className="nn-row-title">{t(SETTINGS_COPY.showNames)}</span>
              <span className="nn-row-sub">{t(SETTINGS_COPY.showNamesSub)}</span>
            </span>
            <span className="nn-switch" data-on={settings.showNutrientNames ? "true" : undefined} aria-hidden="true" />
          </button>
        </div>
      </div>

      {native && waterReminders ? (
        <div className="nn-group">
          <p className="nn-label">{t(SETTINGS_COPY.waterMaster)}</p>
          <div className="nn-card nn-card--hero">
            <button
              type="button"
              className="nn-row"
              role="switch"
              aria-checked={waterReminders.effectiveEnabled}
              aria-disabled={denied || access === "unsupported" || undefined}
              data-testid="water-reminder-master"
              onClick={async () => {
                if (denied || access === "unsupported") return;
                haptic("light");
                if (access === "not-determined") {
                  const result = await reminders?.enableNativeNotifications();
                  if (result?.status !== "authorized" && result?.status !== "provisional") return;
                }
                waterReminders.updateSettings({ enabled: !waterReminders.effectiveEnabled });
              }}
            >
              <span className="nn-row-text">
                <span className="nn-row-title">{t(SETTINGS_COPY.waterMaster)}</span>
                <span className="nn-row-sub">{t(SETTINGS_COPY.waterMasterSub)}</span>
              </span>
              <span className="nn-switch" data-on={waterReminders.effectiveEnabled ? "true" : undefined} aria-hidden="true" />
            </button>
          </div>
          <MoReveal show={waterReminders.effectiveEnabled}>
            <div className="nn-card">
              <button
                type="button"
                className="nn-row"
                role="switch"
                aria-checked={waterReminders.settings.pauseOnGoalMet}
                data-testid="water-reminder-pause-on-goal"
                onClick={() => {
                  haptic("light");
                  waterReminders.updateSettings({ pauseOnGoalMet: !waterReminders.settings.pauseOnGoalMet });
                }}
              >
                <span className="nn-row-text">
                  <span className="nn-row-title">{t(SETTINGS_COPY.waterPauseOnGoal)}</span>
                  <span className="nn-row-sub">{t(SETTINGS_COPY.waterPauseOnGoalSub)}</span>
                </span>
                <span className="nn-switch" data-on={waterReminders.settings.pauseOnGoalMet ? "true" : undefined} aria-hidden="true" />
              </button>
            </div>
            <p className="nn-foot nn-group-foot">{t(SETTINGS_COPY.waterRandomized)}</p>
          </MoReveal>
        </div>
      ) : null}

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{t(SETTINGS_COPY.preview)}</p>
        <NudgePreview
          {...nudges.preview}
          time={nudges.plan.request ? formatTime12h(settings.sendTime) : t("Example")}
          testId="nudge-settings-preview"
        />
      </div>

      {native && access === "on" && sendTest ? (
        <div className="nn-group">
          <div className="nn-card">
            <button type="button" className="nn-row" data-testid="notification-test" onClick={() => void onTest()}>
              <span className="nn-row-text">
                <span className="nn-row-title">{t(SETTINGS_COPY.test)}</span>
                <span className="nn-row-sub" role="status">
                  {t(test === "sent" ? SETTINGS_COPY.testSent : test === "failed" ? SETTINGS_COPY.testFailed : SETTINGS_COPY.testSub)}
                </span>
              </span>
              <span className="nn-row-value"><ChevronRightIcon /></span>
            </button>
          </div>
        </div>
      ) : null}

      <p className="nn-foot" style={{ marginTop: 22 }}>{t(SETTINGS_COPY.privacy)}</p>
    </div>
  );
}
