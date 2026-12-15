import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { isTodayLayoutDefault, requestTodayEdit, useTodayLayout, visibleTodaySections, type TodayLayout } from "../lib/todayLayout";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { restoreSuperwallPurchases } from "../lib/superwall";
import { useSyncStatus } from "../state/SyncContext";
import { accountDetail, syncProblem } from "./SyncStatus";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { MikeSelect } from "./ui/MikeSelect";
import { MikeMultiSelect } from "./ui/MikeMultiSelect";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { DailyTargetsScreen } from "./nutrition-setup/DailyTargetsScreen";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import { dailyTargetsSummary } from "./nutrition-setup/dailyTargetsModel";
import { useFirstMeal } from "../state/useFirstMeal";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_MEAL_WRITE_EVENT,
  APPLE_HEALTH_MEAL_WRITE_KEY,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
} from "../lib/appleHealth";
import { ACTIVITY_OPTIONS } from "../lib/nutritionTargets";
import { DataExportPanel } from "./DataExportPanel";
import { NutritionProfileEditor } from "./nutrition-setup/NutritionProfileEditor";
import { consumeGoalsEditorRequest } from "../lib/goalsEditorRequest";
import { AppleHealthPanel } from "./nutrition-setup/AppleHealthPanel";
import { DAY_CUTOFF_EVENT, getDayCutoffHour, normalizeCutoffHour, setDayCutoffHour } from "../lib/dates";
import { formatHeight, formatWeight, loadUnitSystem } from "./nutrition-setup/units";
import { SlideStackView } from "./motion/SlideStackView";
import { SFX_ENABLED_EVENT, cue, isSfxEnabled, setSfxEnabled } from "../lib/sfx";
import {
  STREAKS_VISIBLE_KEY,
  STREAK_POPUPS_KEY,
  STREAK_PREFS_EVENT,
  isStreakPopupsEnabled,
  isStreaksVisible,
  setStreakPopupsEnabled,
  setStreaksVisible,
} from "../lib/streakPreferences";
import { haptic } from "../lib/haptics";
import { consumePendingPreferencesSubpage } from "../lib/gettingStartedModel";
import { agentMcpBaseUrl } from "../lib/agentGrants";
import { isUuid } from "../lib/sync/types";
import { consumeConnectedAgentsRequest } from "../lib/agentsRequest";
import { EarnedItems } from "./mascot/EarnedItems";
import { BuddyPicker } from "./v7/BuddyPicker";
import { Glp1Settings } from "./v7/Glp1Settings";
import { buddyById } from "./v7/buddies";
import { useBuddyPrefs, useGlp1Profile } from "../state/buddyStore";
import { GLP1_SETTINGS_COPY, glp1SettingsDetail } from "../lib/glp1Copy";
import { ConnectedAgentsScreen } from "./ConnectedAgentsScreen";
import { PrivacyPanel } from "./PrivacyPanel";
import { NotificationSettings } from "./nudges/NotificationSettings";
import { MealsScreen, mealCountLabel } from "./MealsScreen";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";
import { useRemindersOptional } from "../state/ReminderContext";
import { effectiveReminderTime, loadOpenHours } from "../lib/dailyReminder";

type DietOption = { id: DietPattern; label: string };

const DIET_OPTIONS: DietOption[] = [
  { id: "none", label: "No preference" },
  { id: "vegetarian", label: "Vegetarian" },
  { id: "vegan", label: "Vegan" },
];

const EXCLUSION_OPTIONS: { id: ExclusionTag; label: string }[] = [
  { id: "dairy", label: "Dairy" },
  { id: "eggs", label: "Eggs" },
  { id: "fish", label: "Fish" },
  { id: "peanuts", label: "Peanuts" },
  { id: "treeNuts", label: "Tree nuts" },
  { id: "gluten", label: "Gluten" },
];

/** More: clean grouped list for goals, Apple Health, food preferences, and account. */
export function PreferencesScreen() {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const sync = useSyncStatus();
  const firstMeal = useFirstMeal();
  const { profile, update, activityOverrideEnabled, appleHealthActivity } = useNutritionProfile();
  const [showReference, setShowReference] = useState(false);
  const [showDaily, setShowDaily] = useState(false);
  const [showProfile, setShowProfile] = useState(consumeGoalsEditorRequest);
  const [showHealth, setShowHealth] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showAgents, setShowAgents] = useState(consumeConnectedAgentsRequest);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showBuddy, setShowBuddy] = useState(false);
  const [showGlp1, setShowGlp1] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showMeals, setShowMeals] = useState(false);
  const mealCount = useDiaryMeals().visible.length;
  const nudges = useNutrientNudgesOptional();
  const buddyName = buddyById(useBuddyPrefs().buddy)?.name ?? "Choose a buddy";
  const glp1Profile = useGlp1Profile();
  const [cutoffHour, setCutoffHour] = useState<number>(() => getDayCutoffHour());
  const consumedSubpageRef = useRef(false);
  // Null outside a PremiumProvider (standalone tests): the Superwall bridge
  // fallback below keeps Restore purchases working without one.
  const premium = usePremiumOptional();
  const [restoringPurchases, setRestoringPurchases] = useState(false);

  const handleRestorePurchases = async () => {
    if (restoringPurchases) return;
    setRestoringPurchases(true);
    try {
      const result = premium ? await premium.restorePurchases() : await restoreSuperwallPurchases();
      if (result.status === "unavailable") {
        dispatch({ type: "toast", toast: { kind: "info", message: "Restore purchases is available in the iOS app" } });
      } else if (result.status === "restored" && result.active) {
        dispatch({ type: "toast", toast: { kind: "success", message: "Purchases restored" } });
      } else if (result.status === "restored") {
        dispatch({ type: "toast", toast: { kind: "info", message: "No active purchases found" } });
      } else {
        dispatch({ type: "toast", toast: { kind: "info", message: "Couldn’t restore purchases. Try again." } });
      }
    } finally {
      setRestoringPurchases(false);
    }
  };

  useEffect(() => {
    const syncCutoff = () => setCutoffHour(getDayCutoffHour());
    window.addEventListener(DAY_CUTOFF_EVENT, syncCutoff);
    return () => window.removeEventListener(DAY_CUTOFF_EVENT, syncCutoff);
  }, []);

  useEffect(() => {
    if (consumedSubpageRef.current) return;
    consumedSubpageRef.current = true;
    const pending = consumePendingPreferencesSubpage();
    if (pending === "profile") setShowProfile(true);
    else if (pending === "notifications") setShowNotifications(true);
    else if (pending === "privacy") setShowPrivacy(true);
  }, []);
  const [healthEnabled, setHealthEnabled] = useState(() => isAppleHealthEnabled());
  const [mealWriteEnabled, setMealWriteEnabled] = useState(() => isAppleHealthMealWriteEnabled());
  const [diet, setDiet] = useState<DietPattern>(state.preferences.diet);
  const [exclusions, setExclusions] = useState<ExclusionTag[]>(state.preferences.exclusions);

  useEffect(() => {
    const refreshHealth = () => {
      setHealthEnabled(isAppleHealthEnabled());
      setMealWriteEnabled(isAppleHealthMealWriteEnabled());
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === APPLE_HEALTH_ENABLED_KEY ||
        event.key === APPLE_HEALTH_MEAL_WRITE_KEY
      ) {
        refreshHealth();
      }
    };
    window.addEventListener(APPLE_HEALTH_ENABLED_EVENT, refreshHealth);
    window.addEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshHealth);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(APPLE_HEALTH_ENABLED_EVENT, refreshHealth);
      window.removeEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshHealth);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const appleHealthDetail = (() => {
    const workoutsOn = Boolean(activityOverrideEnabled && appleHealthActivity);
    if (workoutsOn && mealWriteEnabled) return "Workouts & meals synced";
    if (workoutsOn) return "Workouts synced";
    if (healthEnabled && mealWriteEnabled) return "Energy & meals synced";
    if (healthEnabled) return "Active calories connected";
    if (mealWriteEnabled) return "Meals saved to Apple Health";
    return "Connect Apple Health";
  })();

  const firstMealDraft = firstMeal.draft;
  const firstMealDetail = firstMealDraft && firstMeal.firstMeal?.onboarding.deferred
    ? `Resume draft · ${firstMealDraft.rows.length} food${firstMealDraft.rows.length === 1 ? "" : "s"}`
    : "Replay the intro tour";

  const save = () => {
    dispatch({ type: "setPreferences", preferences: { diet, exclusions } });
    dispatch({ type: "toast", toast: { kind: "success", message: "Preferences saved" } });
  };

  const todayLayout = useTodayLayout();

  const [showItems, setShowItems] = useState(false);
  const subKey = showItems ? "mascotItems" : showDaily
    ? "dailyTargets"
    : showReference
    ? "reference"
    : showProfile
      ? "profile"
      : showHealth
        ? "health"
        : showExport
          ? "export"
          : showBuddy
            ? "buddy"
            : showGlp1
              ? "glp1"
            : showNotifications
              ? "notifications"
            : showMeals
              ? "meals"
            : showAgents
              ? "agents"
            : showPrivacy
              ? "privacy"
              : "root";
  const closeSub = () => {
    if (showItems) { setShowItems(false); return; }
    setShowReference(false);
    setShowDaily(false);
    setShowProfile(false);
    setShowHealth(false);
    setShowExport(false);
    setShowAgents(false);
    setShowPrivacy(false);
    setShowBuddy(false);
    setShowGlp1(false);
    setShowNotifications(false);
    setShowMeals(false);
  };
  // Connected agents exist for a signed-in account with a real identity (not an on-device one) and only
  // where the MCP server is configured for this build. Connecting your own AI over MCP is a Premium
  // feature (owner, 2026-12-09); founding members count as Premium.
  const showAgentsRow = auth.status === "authenticated" && isUuid(auth.user?.id) && agentMcpBaseUrl() !== null &&
    premium?.isPremium === true;

  return (
    <SlideStackView viewKey={subKey} isChild={subKey !== "root"} onBack={closeSub}>
      {showItems ? (
        <EarnedItems onBack={() => setShowItems(false)} />
      ) : showDaily ? (
        <DailyTargetsScreen
          onClose={() => setShowDaily(false)}
          onOpenGoals={() => {
            setShowDaily(false);
            setShowProfile(true);
          }}
        />
      ) : showReference ? (
        <ReferenceSettings
          profile={profile}
          onSave={update}
          onClose={() => setShowReference(false)}
        />
      ) : showProfile ? (
        <NutritionProfileEditor
          onClose={() => setShowProfile(false)}
          onSaved={() =>
            dispatch({ type: "toast", toast: { kind: "success", message: "Goals saved" } })
          }
        />
      ) : showHealth ? (
        <AppleHealthPanel variant="settings" onBack={() => setShowHealth(false)} onEnabledChange={setHealthEnabled} />
      ) : showExport ? (
        <DataExportPanel profile={profile} onUpdateProfile={update} onBack={() => setShowExport(false)} />
      ) : showGlp1 ? (
        <Glp1Settings onBack={() => setShowGlp1(false)} />
      ) : showNotifications && nudges ? (
        <NotificationSettings onBack={() => setShowNotifications(false)} />
      ) : showBuddy ? (
        <BuddyPicker onBack={() => setShowBuddy(false)} onItems={() => setShowItems(true)} />
      ) : showMeals ? (
        <MealsScreen onBack={() => setShowMeals(false)} />
      ) : showAgents ? (
        <ConnectedAgentsScreen onBack={() => setShowAgents(false)} />
      ) : showPrivacy ? (
        <PrivacyPanel onBack={() => setShowPrivacy(false)} />
      ) : (
        <>
          <h1 className="sr-only mike-page-title" tabIndex={-1}>More</h1>

          <section className="mike-more-list-card" aria-label="Goals and health">
            <SettingsRow title="Buddy" detail={buddyName} icon="spark" testId="open-buddy-picker" actionLabel="Choose your buddy" onClick={() => setShowBuddy(true)} />
            <SettingsRow title={GLP1_SETTINGS_COPY.rowTitle} detail={glp1SettingsDetail(glp1Profile)} icon="reminders" testId="open-glp1-settings" actionLabel={GLP1_SETTINGS_COPY.rowAction} onClick={() => setShowGlp1(true)} />
            {nudges ? (
              <SettingsRow
                title="Notifications"
                detail={nudges.effectiveEnabled ? "Nutrient nudges on" : nudges.access === "denied" ? "Off in iOS Settings" : "Nutrient nudges off"}
                icon="reminders"
                testId="open-notification-settings"
                actionLabel="Open notification settings"
                onClick={() => setShowNotifications(true)}
              />
            ) : null}
            <SettingsRow title="My Goals" detail={profileSummary(profile)} icon="target" testId="open-nutrition-profile" actionLabel="Edit goals" onClick={() => setShowProfile(true)} />
            <SettingsRow
              title="Apple Health"
              detail={appleHealthDetail}
              icon="heart"
              testId="open-apple-health"
              actionLabel="Open Apple Health"
              onClick={() => setShowHealth(true)}
            />
            <SettingsRow title="Daily targets" detail={dailyTargetsSummary(profile)} icon="target" testId="open-daily-targets" actionLabel="Edit daily targets" onClick={() => setShowDaily(true)} />
            <SettingsRow title="Nutrient references" detail={activeTableLabel(profile)} icon="book" testId="open-reference-settings" actionLabel="Edit nutrient references" onClick={() => setShowReference(true)} />
            <SettingsRow title="Meals" detail={mealCountLabel(mealCount)} icon="mealGeneric" testId="open-meals" actionLabel="Edit meals" onClick={() => setShowMeals(true)} />
            <SettingsRow
              title="Today Page"
              detail={todayLayoutDetail(todayLayout)}
              icon="today"
              testId="open-today-layout"
              actionLabel="Edit Today page"
              onClick={() => {
                // Today opens straight into its in-place edit mode.
                requestTodayEdit();
                dispatch({ type: "navigate", view: "diary" });
              }}
            />
          </section>

          <section className="mike-more-list-card" aria-label="Account and help">
            <SettingsRow
              title="Account"
              detail={auth.status === "authenticated" ? accountDetail(auth.user?.email, sync) : "Manage account and data"}
              notice={auth.status === "authenticated" ? syncProblem(sync) : null}
              noticeTestId="account-sync-problem"
              icon="user"
              actionLabel="Open account"
              onClick={() => dispatch({ type: "navigate", view: "account" })}
            />
            {showAgentsRow ? (
              <SettingsRow
                title="Connected agents"
                detail="Log food from Claude, ChatGPT and more"
                icon="spark"
                testId="open-connected-agents"
                actionLabel="Open connected agents"
                onClick={() => {
                  haptic("light");
                  setShowAgents(true);
                }}
              />
            ) : null}
            {auth.status !== "authenticated" ? (
              <SettingsRow title="Sign in" detail="Sign in to back up your diary" icon="user" actionLabel="Sign in" onClick={() => dispatch({ type: "navigate", view: "signin", signinMode: "signin" })} />
            ) : null}
            <SettingsRow
              title="Restore purchases"
              detail={restoringPurchases ? "Checking App Store purchases…" : "Restore your Mike Premium subscription"}
              icon="syncing"
              testId="restore-purchases-row"
              actionLabel="Restore purchases"
              onClick={() => void handleRestorePurchases()}
            />
            <SettingsRow
              title="Help"
              detail="Food scale guide and answers"
              icon="help"
              testId="open-help-faq"
              actionLabel="Open Help"
              onClick={() => dispatch({ type: "navigate", view: "help" })}
            />
            <SettingsRow id="first-meal-walkthrough" title="Intro Tour" detail={firstMealDetail} icon="spark" testId="open-first-meal-walkthrough" actionLabel="Open intro tour" onClick={() => firstMeal.replay()} />
            <SoundEffectsRow />
            <DailyReminderRows />
            <StreaksSettingsRows />
            <SettingsRow
              title="Privacy"
              detail="Cloud AI, your data and the privacy policy"
              icon="lock"
              testId="open-privacy"
              actionLabel="Open Privacy"
              onClick={() => setShowPrivacy(true)}
            />
            <SettingsRow
              title="Export & backup data"
              detail="Spreadsheet export or full backup file"
              icon="download"
              testId="open-data-export"
              actionLabel="Open Export and backup data"
              onClick={() => setShowExport(true)}
            />
          </section>

          <section className="card pref-card" aria-label="Day resets at">
            <div className="mike-day-cutoff-row">
              <div className="mike-day-cutoff-copy">
                <label htmlFor="pref-day-cutoff-select" id="pref-day-cutoff-label" className="pref-title">
                  Day resets at
                </label>
                <p className="pref-sub">For late nights and night shifts.</p>
              </div>
              <MikeSelect
                id="pref-day-cutoff-select"
                testId="pref-day-cutoff-select"
                ariaLabelledBy="pref-day-cutoff-label"
                value={String(cutoffHour)}
                options={[
                  { value: "0", label: "Midnight" },
                  { value: "1", label: "1 AM" },
                  { value: "2", label: "2 AM" },
                  { value: "3", label: "3 AM" },
                  { value: "4", label: "4 AM" },
                  { value: "5", label: "5 AM" },
                ]}
                onChange={(next) => {
                  const hour = normalizeCutoffHour(next);
                  setDayCutoffHour(hour);
                  setCutoffHour(hour);
                  haptic("selection");
                }}
              />
            </div>
          </section>

          <p className="mike-more-section-label">Food preferences</p>
          <section className="card pref-card" aria-label="Diet">
            <label htmlFor="pref-diet-select" id="pref-diet-label" className="pref-title">
              Diet
            </label>
            <MikeSelect
              id="pref-diet-select"
              testId="pref-diet-select"
              ariaLabelledBy="pref-diet-label"
              value={diet}
              options={DIET_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
              onChange={(next) => setDiet(next as DietPattern)}
            />
          </section>

          <section className="card pref-card" aria-label="Foods to avoid">
            <label htmlFor="pref-exclusions-select" id="pref-exclusions-label" className="pref-title">
              Foods to avoid
            </label>
            <p className="pref-sub">
              Always check food labels for allergies.
            </p>
            <MikeMultiSelect
              id="pref-exclusions-select"
              testId="pref-exclusions-select"
              ariaLabelledBy="pref-exclusions-label"
              placeholder="None selected"
              values={exclusions}
              options={EXCLUSION_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
              onChange={(next) => setExclusions(next as ExclusionTag[])}
            />
          </section>

          <Button onClick={save}>Save</Button>
        </>
      )}
    </SlideStackView>
  );
}

function SettingsRow({ id, title, detail, notice, noticeTestId, icon, actionLabel, testId, onClick }: {
  id?: string;
  title: string;
  detail: string;
  /** A short problem line under the detail (a failed sync), in the warning colour. */
  notice?: string | null;
  noticeTestId?: string;
  icon: ComponentProps<typeof Icon>["name"];
  actionLabel: string;
  testId?: string;
  onClick: () => void;
}) {
  const detailId = useId();
  const noticeId = useId();
  return (
    <button id={id} type="button" className="settings-row" data-testid={testId} aria-label={`${title}, ${actionLabel}`} aria-describedby={notice ? `${detailId} ${noticeId}` : detailId} onClick={onClick}>
      <span className="settings-row-icon" data-icon={icon}><Icon name={icon} size={20} /></span>
      <span className="settings-row-copy">
        <strong>{title}</strong>
        <span id={detailId}>{detail}</span>
        {notice ? (
          <span id={noticeId} className="settings-row-notice" data-testid={noticeTestId}>
            <Icon name="warning" size={16} />
            {notice}
          </span>
        ) : null}
      </span>
      <Icon name="arrow" />
    </button>
  );
}

/** Mike's sound effects, on or off. The haptics stay either way: they are
 *  their own feedback, and Reduce Motion already governs them. */
function SoundEffectsRow() {
  const [on, setOn] = useState(isSfxEnabled);
  const detailId = useId();

  useEffect(() => {
    const sync = () => setOn(isSfxEnabled());
    window.addEventListener(SFX_ENABLED_EVENT, sync);
    return () => window.removeEventListener(SFX_ENABLED_EVENT, sync);
  }, []);

  const toggle = () => {
    const next = !on;
    if (!setSfxEnabled(next)) return;
    setOn(next);
    if (next) cue("select");
    else haptic("selection");
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="settings-row"
      data-testid="sound-effects-toggle"
      aria-describedby={detailId}
      onClick={toggle}
    >
      <span className="settings-row-icon" data-icon="sound"><Icon name="sound" size={20} /></span>
      <span className="settings-row-copy">
        <strong>Sound effects</strong>
        <span id={detailId}>{on ? "On · taps, chimes and the welcome" : "Off · haptics only"}</span>
      </span>
      <span className="settings-row-state" data-on={on ? "true" : undefined} aria-hidden="true">{on ? "On" : "Off"}</span>
    </button>
  );
}

function formatReminderClock(hour: number, minute: number): string {
  const period = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 || 12;
  const mm = String(minute).padStart(2, "0");
  return `${h12}:${mm} ${period}`;
}

/** Opt-in daily reminder switch and time picker. */
function DailyReminderRows() {
  const reminders = useRemindersOptional();
  const { dispatch } = useAppState();
  const detailId = useId();
  const timeDetailId = useId();

  // Only offered where a reminder can be delivered (native iOS).
  if (!reminders || !reminders.dailyReminderAvailable) return null;

  const { dailyReminder, enableDailyReminder, disableDailyReminder, setDailyReminderTime, now } = reminders;
  const effective = effectiveReminderTime(dailyReminder, loadOpenHours(), now);
  const enabled = dailyReminder.enabled;

  const toggle = async () => {
    if (enabled) {
      disableDailyReminder();
      haptic("selection");
      return;
    }
    const result = await enableDailyReminder({
      hour: dailyReminder.hour,
      minute: dailyReminder.minute,
      source: dailyReminder.source,
    });
    if (result.ok) {
      haptic("selection");
    } else if (result.permission === "denied") {
      dispatch({
        type: "toast",
        toast: { kind: "info", message: "Turn on notifications in iOS Settings to get your daily reminder." },
      });
    }
  };

  const timeOptions = Array.from({ length: 24 }, (_, h) => ({
    value: `${h}:0`,
    label: formatReminderClock(h, 0),
  }));
  const currentValue = `${effective.hour}:${effective.minute}`;
  if (effective.minute !== 0) {
    timeOptions.push({
      value: currentValue,
      label: formatReminderClock(effective.hour, effective.minute),
    });
    timeOptions.sort((a, b) => {
      const [ah, am] = a.value.split(":").map(Number);
      const [bh, bm] = b.value.split(":").map(Number);
      return ah * 60 + am - (bh * 60 + bm);
    });
  }

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        className="settings-row"
        data-testid="daily-reminder-toggle"
        aria-describedby={detailId}
        onClick={() => void toggle()}
      >
        <span className="settings-row-icon" data-icon="reminders"><Icon name="reminders" size={20} /></span>
        <span className="settings-row-copy">
          <strong>Daily reminder</strong>
          <span id={detailId}>
            {enabled ? `On · ${formatReminderClock(effective.hour, effective.minute)}` : "Off · one gentle nudge a day"}
          </span>
        </span>
        <span className="settings-row-state" data-on={enabled ? "true" : undefined} aria-hidden="true">
          {enabled ? "On" : "Off"}
        </span>
      </button>
      {enabled ? (
        <div className="settings-row settings-row--child">
          <span className="settings-row-icon" data-icon="timing"><Icon name="timing" size={20} /></span>
          <span className="settings-row-copy">
            <strong>
              <label htmlFor="pref-daily-reminder-time" id="pref-daily-reminder-time-label">
                Reminder time
              </label>
            </strong>
            <span id={timeDetailId}>
              {effective.source === "usual-open" ? "Adjusted to when you usually open Mike" : "Daily check-in time"}
            </span>
          </span>
          <MikeSelect
            id="pref-daily-reminder-time"
            testId="daily-reminder-time-select"
            ariaLabelledBy="pref-daily-reminder-time-label"
            compact
            value={currentValue}
            options={timeOptions}
            onChange={(next) => {
              const [h, m] = next.split(":").map(Number);
              setDailyReminderTime({ hour: h, minute: m });
              haptic("selection");
            }}
          />
        </div>
      ) : null}
    </>
  );
}

/** Daily streak display & commitment pop-up switches. */
function StreaksSettingsRows() {
  const [visible, setVisible] = useState(isStreaksVisible);
  const [popups, setPopups] = useState(isStreakPopupsEnabled);
  const visibleDetailId = useId();
  const popupsDetailId = useId();

  useEffect(() => {
    const sync = () => {
      setVisible(isStreaksVisible());
      setPopups(isStreakPopupsEnabled());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STREAKS_VISIBLE_KEY || event.key === STREAK_POPUPS_KEY) {
        sync();
      }
    };
    window.addEventListener(STREAK_PREFS_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(STREAK_PREFS_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const toggleVisible = () => {
    const next = !visible;
    if (!setStreaksVisible(next)) return;
    setVisible(next);
    haptic("selection");
  };

  const togglePopups = () => {
    const next = !popups;
    if (!setStreakPopupsEnabled(next)) return;
    setPopups(next);
    haptic("selection");
  };

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={visible}
        className="settings-row"
        data-testid="streaks-visible-toggle"
        aria-describedby={visibleDetailId}
        onClick={toggleVisible}
      >
        <span className="settings-row-icon" data-icon="flame"><Icon name="flame" size={20} /></span>
        <span className="settings-row-copy">
          <strong>Daily streaks</strong>
          <span id={visibleDetailId}>Show your streak in the header.</span>
        </span>
        <span className="settings-row-state" data-on={visible ? "true" : undefined} aria-hidden="true">{visible ? "On" : "Off"}</span>
      </button>
      {visible ? (
        <button
          type="button"
          role="switch"
          aria-checked={popups}
          className="settings-row settings-row--child"
          data-testid="streak-popups-toggle"
          aria-describedby={popupsDetailId}
          onClick={togglePopups}
        >
          <span className="settings-row-icon" data-icon="flame"><Icon name="flame" size={20} /></span>
          <span className="settings-row-copy">
            <strong>Streak pop-ups</strong>
            <span id={popupsDetailId}>A reminder on your first meal each day.</span>
          </span>
          <span className="settings-row-state" data-on={popups ? "true" : undefined} aria-hidden="true">{popups ? "On" : "Off"}</span>
        </button>
      ) : null}
    </>
  );
}

/** A short, honest summary of the optional goals profile in the user's chosen unit system. */
function profileSummary(profile: import("../lib/nutrientReference").NutritionProfile): string {
  const units = loadUnitSystem();
  const parts: string[] = [];
  if (profile.age != null) parts.push(`Age ${profile.age}`);
  if (profile.heightCm != null) parts.push(formatHeight(profile.heightCm, units));
  if (profile.weightKg != null) parts.push(formatWeight(profile.weightKg, units));
  const activity = ACTIVITY_OPTIONS.find((o) => o.id === profile.activity)?.label;
  if (activity) parts.push(activity);
  return parts.length ? parts.join(" · ") : "Set your goals";
}

/** "Default layout" or "5 sections shown". */
function todayLayoutDetail(layout: TodayLayout): string {
  if (isTodayLayoutDefault(layout)) return "Default layout · choose what Today shows";
  const shown = visibleTodaySections(layout).length;
  return `${shown} section${shown === 1 ? "" : "s"} shown · your order`;
}
