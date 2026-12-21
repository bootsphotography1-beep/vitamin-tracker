import { useEffect, useId, useRef, useState } from "react";
import type { NutrientId } from "../../data/nutrients";
import { formatTime12h } from "../../lib/localTime";
import { ALL_NUDGE_NUTRIENTS, AGE_SEX_REQUIRED_NUTRIENTS, hasDriAgeAndSex } from "../../lib/lowNutrients";
import {
  isClockInQuietHours,
  NUDGE_LABELS,
  nudgeCopy,
  sendTimeOptions,
  type NudgeFrequency,
} from "../../lib/nutrientNudges";
import { useAppState } from "../../state/AppStateContext";
import { isNativeNotificationsAvailable } from "../../lib/nativeNotifications";
import { useNutrientNudges } from "../../state/NutrientNudgeContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { gapTone } from "./gapsModel";
import { BellOffIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, NudgePreview } from "./NudgeParts";

export const SETTINGS_COPY = {
  title: "Notifications",
  intro: "Gentle notes about nutrients that have been low for a few days.",
  master: "Nutrient nudges",
  masterSub: "Worked out on your iPhone.",
  deniedTitle: "Notifications are off for Mike",
  deniedBody: "To get nudges, allow notifications for Mike in iOS Settings. Everything else in Mike keeps working.",
  openSettings: "Open Settings",
  howOften: "How often",
  when: "When",
  sendAround: "Send around",
  quietHours: "Quiet hours",
  quietFoot: "Quiet hours apply to every Mike notification.",
  nutrients: "Nutrients",
  nutrientsSub: "Mike only nudges about what you pick. A nutrient with no food data never counts as low.",
  ageSexFoot: "Iron, calcium and potassium need your age and sex for a fair target. Add them in More › Daily targets.",
  lockScreen: "Lock Screen",
  showNames: "Show nutrient names",
  showNamesSub: "When off, nudges say “You have a gentle nutrient note.”",
  preview: "Preview",
  privacy: "Nothing about your nudges is sent to Mike’s servers or to analytics.",
  backedOff: "The last 3 nudges went unopened, so Mike slowed to a weekly summary. Pick how often to change it back.",
  sendInQuiet: "Your send time is inside quiet hours, so nudges skip those days. Move one of them to start again.",
} as const;

const DAILY_OPTION = { value: "daily", title: "Daily", sub: "Up to 1 a day, only when something is low" } as const;

export const FREQUENCY_OPTIONS: ReadonlyArray<{ value: NudgeFrequency; title: string; sub: string }> = [
  { value: "few-weekly", title: "A few times a week", sub: "Up to 3 nudges, never two days in a row" },
  DAILY_OPTION,
  { value: "weekly", title: "Weekly summary", sub: "One note on Sunday evening" },
];

function quietOptions(): string[] {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += 30) out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  return out;
}

/** More › Notifications (07; 06 when iOS has notifications off for Mike). */
export function NotificationSettings({ onBack }: { onBack: () => void }) {
  const nudges = useNutrientNudges();
  const { state } = useAppState();
  const { profile } = useNutritionProfile();
  const { settings, updateSettings, access, effectiveEnabled, quietHours, setQuietHours } = nudges;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [quietOpen, setQuietOpen] = useState(false);
  const sendId = useId();
  const denied = access === "denied";
  const native = isNativeNotificationsAvailable();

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
    const next = on ? settings.nutrients.filter((n) => n !== id) : ALL_NUDGE_NUTRIENTS.filter((n) => n === id || settings.nutrients.includes(n));
    updateSettings({ nutrients: next });
  };

  const sendInQuiet = isClockInQuietHours(settings.sendTime, quietHours);
  const previewCopy = nudges.plan.request && nudges.plan.note?.kind !== "log"
    ? { title: nudges.plan.request.title, body: nudges.plan.request.body }
    : nudgeCopy("single", ["fiber"], { diet: state.preferences.diet, exclusions: state.preferences.exclusions }, settings.showNutrientNames);
  const ageSexMissing = !hasDriAgeAndSex(profile);
  const dim = effectiveEnabled ? "" : " nn-disabled";

  return (
    <div className="v7 nn nn-page" data-testid="notification-settings">
      <button type="button" className="v7-back" aria-label="Back" onClick={onBack}>
        <ChevronLeftIcon />
      </button>
      <h1 ref={headingRef} tabIndex={-1} className="nn-title">{SETTINGS_COPY.title}</h1>
      <p className="nn-sub">{SETTINGS_COPY.intro}</p>

      {denied ? (
        <div className="nn-card nn-denied-wrap" data-testid="nudge-denied">
          <div className="nn-denied">
            <span className="nn-denied-icon" aria-hidden="true"><BellOffIcon /></span>
            <div className="nn-denied-text">
              <p className="nn-denied-title">{SETTINGS_COPY.deniedTitle}</p>
              <p className="nn-denied-body">{native ? SETTINGS_COPY.deniedBody : "Allow notifications for Mike in your browser’s site settings."}</p>
              {native && <button type="button" className="nn-primary nn-primary--compact" data-testid="nudge-open-settings" onClick={() => void nudges.openSystemSettings()}>
                {SETTINGS_COPY.openSettings}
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
            <span className="nn-row-title">{SETTINGS_COPY.master}</span>
            <span className="nn-row-sub">{native ? SETTINGS_COPY.masterSub : access === "unsupported"
              ? "Notifications aren’t available in this browser." : "While Mike is open in your browser."}</span>
          </span>
          <span className="nn-switch" data-on={effectiveEnabled ? "true" : undefined} aria-hidden="true" />
        </button>
      </div>

      <div className={`nn-group${dim}`} aria-disabled={!effectiveEnabled || undefined}>
        <p className="nn-label" id={`${sendId}-often`}>{SETTINGS_COPY.howOften}</p>
        {nudges.dailyCadenceRequired ? (
          <div className="nn-card">
            <div className="nn-row" data-testid="nudge-daily-cadence">
              <span className="nn-row-text">
                <span className="nn-row-title">{DAILY_OPTION.title}</span>
                <span className="nn-row-sub">{DAILY_OPTION.sub}</span>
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
                    <span className="nn-row-title">{option.title}</span>
                    <span className="nn-row-sub">{option.sub}</span>
                  </span>
                  <span className="nn-radio-dot" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}
        {nudges.backedOff ? <p className="nn-note" data-testid="nudge-backoff">{SETTINGS_COPY.backedOff}</p> : null}
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{SETTINGS_COPY.when}</p>
        <div className="nn-card">
          <div className="nn-row nn-row--select nn-row--compact">
            <span className="nn-row-text"><span className="nn-row-title">{SETTINGS_COPY.sendAround}</span></span>
            <span className="nn-row-value"><span>{formatTime12h(settings.sendTime)}</span><ChevronRightIcon /></span>
            <select
              id={sendId}
              className="nn-time-select"
              aria-label={SETTINGS_COPY.sendAround}
              data-testid="nudge-send-time"
              value={settings.sendTime}
              onChange={(e) => updateSettings({ sendTime: e.target.value })}
            >
              {sendTimeOptions().map((time) => (
                <option key={time} value={time} disabled={isClockInQuietHours(time, quietHours) && time !== settings.sendTime}>
                  {formatTime12h(time)}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="nn-row nn-row--compact" aria-expanded={quietOpen} data-testid="nudge-quiet-hours" onClick={() => setQuietOpen((o) => !o)}>
            <span className="nn-row-text"><span className="nn-row-title">{SETTINGS_COPY.quietHours}</span></span>
            <span className="nn-row-value">
              <span>{formatTime12h(quietHours.quietFrom)} – {formatTime12h(quietHours.quietUntil)}</span>
              <ChevronRightIcon />
            </span>
          </button>
          {quietOpen ? (
            <div className="nn-quiet-editor">
              <label>
                From
                <select value={quietHours.quietFrom} data-testid="nudge-quiet-from" onChange={(e) => setQuietHours({ ...quietHours, quietFrom: e.target.value })}>
                  {quietOptions().map((t) => <option key={t} value={t}>{formatTime12h(t)}</option>)}
                </select>
              </label>
              <label>
                Until
                <select value={quietHours.quietUntil} data-testid="nudge-quiet-until" onChange={(e) => setQuietHours({ ...quietHours, quietUntil: e.target.value })}>
                  {quietOptions().map((t) => <option key={t} value={t}>{formatTime12h(t)}</option>)}
                </select>
              </label>
            </div>
          ) : null}
        </div>
        <p className="nn-foot nn-group-foot">{SETTINGS_COPY.quietFoot}</p>
        {sendInQuiet ? <p className="nn-warn" role="status">{SETTINGS_COPY.sendInQuiet}</p> : null}
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{SETTINGS_COPY.nutrients}</p>
        <p className="nn-sub">{SETTINGS_COPY.nutrientsSub}</p>
        <div className="nn-chips" role="group" aria-label={SETTINGS_COPY.nutrients}>
          {ALL_NUDGE_NUTRIENTS.map((id) => {
            const on = settings.nutrients.includes(id);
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
                {NUDGE_LABELS[id]}
                <CheckIcon />
              </button>
            );
          })}
        </div>
        {ageSexMissing && settings.nutrients.some((id) => AGE_SEX_REQUIRED_NUTRIENTS.has(id)) ? (
          <p className="nn-foot nn-group-foot">{SETTINGS_COPY.ageSexFoot}</p>
        ) : null}
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{SETTINGS_COPY.lockScreen}</p>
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
              <span className="nn-row-title">{SETTINGS_COPY.showNames}</span>
              <span className="nn-row-sub">{SETTINGS_COPY.showNamesSub}</span>
            </span>
            <span className="nn-switch" data-on={settings.showNutrientNames ? "true" : undefined} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={`nn-group${dim}`}>
        <p className="nn-label">{SETTINGS_COPY.preview}</p>
        <NudgePreview
          title={previewCopy.title}
          body={previewCopy.body}
          time={formatTime12h(settings.sendTime)}
          testId="nudge-settings-preview"
        />
      </div>

      <p className="nn-foot" style={{ marginTop: 22 }}>{SETTINGS_COPY.privacy}</p>
    </div>
  );
}
