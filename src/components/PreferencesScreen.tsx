import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { intlLocale, useT } from "../i18n";
import { Icon } from "./ui/Icon";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { presentCustomerCenter, restoreRevenueCatPurchases } from "../lib/revenueCat";
import { useSyncStatus } from "../state/SyncContext";
import { syncProblem } from "./SyncStatus";
import { DailyTargetsScreen } from "./nutrition-setup/DailyTargetsScreen";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { appRegion, detectedRegion, regionDisplayName, regionOverride, setRegionOverride, useAppRegion } from "../lib/region";
import { followedUnitForRegionChange } from "../lib/train/units";
import { DEFAULT_INCREMENTS } from "../lib/coach/rules";
import { useTrainingOptional } from "./train/TrainingContext";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_MEAL_WRITE_EVENT,
  APPLE_HEALTH_MEAL_WRITE_KEY,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
  supportsRecentWorkouts,
} from "../lib/appleHealth";
import { APPLE_HEALTH_READS_EVENT, appleHealthReadsSummary, loadAppleHealthReadPrefs } from "../lib/appleHealthReads";
import { HistoryImport } from "./HistoryImport";
import { DataExportPanel } from "./DataExportPanel";
import { consumeGoalsEditorRequest } from "../lib/goalsEditorRequest";
import { DAY_CUTOFF_EVENT, getDayCutoffHour, normalizeCutoffHour, setDayCutoffHour } from "../lib/dates";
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
import { Glp1Settings } from "./v7/Glp1Settings";
import { useGlp1Profile } from "../state/devicePrefs";
import { GLP1_SETTINGS_COPY, glp1SettingsDetail } from "../lib/glp1Copy";
import { ConnectedAgentsScreen } from "./ConnectedAgentsScreen";
import { PrivacyPanel } from "./PrivacyPanel";
import { NotificationSettings } from "./nudges/NotificationSettings";
import { MealsScreen, mealCountLabel } from "./MealsScreen";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";
import { useRemindersOptional } from "../state/ReminderContext";
import { effectiveReminderTime, loadOpenHours } from "../lib/dailyReminder";
import { selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { MoAvatar, MoCard, MoPageHead, MoReveal, MoRow, MoSection, MoToggleRow } from "./more/MoreUi";
import { MoChoiceSheet, MoRegionSheet } from "./more/MoSheets";
import { YouScreen } from "./more/YouScreen";
import { LanguageSettings, LanguageSettingsRow } from "./language/LanguageSettings";
import { AppleHealthSettings } from "./more/AppleHealthSettings";
import { usePlan } from "./more/identity";
import { moreAccountDetail } from "./more/accountModel";
import {
  appleHealthDetail,
  clockLabel,
  dayCutoffLabel,
  formatCount,
  planLabel,
  reminderDetail,
  targetsLine,
} from "./more/moreModel";

/** "Mike 1.0 (153)": read from the Xcode project at build time. */
export function appVersionLabel(version: string, build: string): string {
  if (!version) return "Mike";
  return build ? `Mike ${version} (${build})` : `Mike ${version}`;
}

const APP_VERSION = appVersionLabel(
  typeof __MIKE_VERSION__ === "string" ? __MIKE_VERSION__ : "",
  typeof __MIKE_BUILD__ === "string" ? __MIKE_BUILD__ : "",
);

/** More (Figma 299:5710 / 299:5824): who you are, then goals and health, app settings, account and help. */
export function PreferencesScreen() {
  const t = useT();
  const { dispatch } = useAppState();
  const auth = useAuth();
  const sync = useSyncStatus();
  const { profile, update, targets: profileTargets } = useNutritionProfile();
  const [showDaily, setShowDaily] = useState(false);
  const dailyFromYou = useRef(false);
  // An old "edit goals" request (Today's prompts, onboarding) now opens You, where the body details and goal live.
  const [showYou, setShowYou] = useState(consumeGoalsEditorRequest);
  const [showHealth, setShowHealth] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showAgents, setShowAgents] = useState(consumeConnectedAgentsRequest);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showGlp1, setShowGlp1] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showMeals, setShowMeals] = useState(false);
  const [showLanguage, setShowLanguage] = useState(false);
  const [sheet, setSheet] = useState<"cutoff" | "reminderTime" | "region" | null>(null);
  const training = useTrainingOptional();
  const mealCount = useDiaryMeals().visible.length;
  const nudges = useNutrientNudgesOptional();
  const glp1Profile = useGlp1Profile();
  const [cutoffHour, setCutoffHour] = useState<number>(() => getDayCutoffHour());
  const consumedSubpageRef = useRef(false);
  // Null outside a PremiumProvider (standalone tests): the RevenueCat bridge
  // fallback below keeps Restore purchases and Manage subscription working without one.
  const premium = usePremiumOptional();
  const paywall = usePremiumPaywallOptional();
  const plan = usePlan();
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  const [openingSubscriptions, setOpeningSubscriptions] = useState(false);
  const showManageSubscription = Boolean(premium?.hasActiveSubscription || premium?.canPurchase);

  // RevenueCat Customer Center (manage, cancel, refund, restore) in the iOS app; Apple's
  // subscriptions page elsewhere.
  const handleManageSubscription = async () => {
    if (openingSubscriptions) return;
    setOpeningSubscriptions(true);
    try {
      const result = premium ? await premium.openCustomerCenter("settings") : await presentCustomerCenter("settings");
      if (!result.presented && result.fallback !== "app_store") {
        dispatch({
          type: "toast",
          toast: { kind: "info", message: t("Manage your subscription in Settings › Apple Account › Subscriptions.") },
        });
      }
    } finally {
      setOpeningSubscriptions(false);
    }
  };

  const handleRestorePurchases = async () => {
    if (restoringPurchases) return;
    setRestoringPurchases(true);
    try {
      const result = premium ? await premium.restorePurchases("settings") : await restoreRevenueCatPurchases("settings");
      if (result.status === "unavailable") {
        dispatch({ type: "toast", toast: { kind: "info", message: t("Restore purchases is available in the iOS app") } });
      } else if (result.status === "restored" && result.active) {
        dispatch({ type: "toast", toast: { kind: "success", message: t("Purchases restored") } });
      } else if (result.status === "restored") {
        dispatch({ type: "toast", toast: { kind: "info", message: t("No active purchases found") } });
      } else {
        dispatch({ type: "toast", toast: { kind: "info", message: t("Couldn’t restore purchases. Try again.") } });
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
    if (pending === "profile") setShowYou(true);
    else if (pending === "notifications") setShowNotifications(true);
    else if (pending === "privacy") setShowPrivacy(true);
  }, []);

  const [healthAvailable, setHealthAvailable] = useState<boolean | null>(null);
  const [healthEnabled, setHealthEnabled] = useState(() => isAppleHealthEnabled());
  const [mealWriteEnabled, setMealWriteEnabled] = useState(() => isAppleHealthMealWriteEnabled());
  const [readPrefs, setReadPrefs] = useState(loadAppleHealthReadPrefs);

  useEffect(() => {
    let active = true;
    void isAppleHealthAvailable().then((ok) => {
      if (active) setHealthAvailable(ok);
    }).catch(() => {
      if (active) setHealthAvailable(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const refreshHealth = () => {
      setHealthEnabled(isAppleHealthEnabled());
      setMealWriteEnabled(isAppleHealthMealWriteEnabled());
      setReadPrefs(loadAppleHealthReadPrefs());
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
    window.addEventListener(APPLE_HEALTH_READS_EVENT, refreshHealth);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(APPLE_HEALTH_ENABLED_EVENT, refreshHealth);
      window.removeEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshHealth);
      window.removeEventListener(APPLE_HEALTH_READS_EVENT, refreshHealth);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const healthDetail = appleHealthDetail({
    // Unknown until the bridge answers: show the connection state rather than "iPhone app only".
    available: healthAvailable !== false,
    connected: healthEnabled,
    readsSummary: appleHealthReadsSummary({ ...readPrefs, workouts: readPrefs.workouts && supportsRecentWorkouts() }),
    writesMeals: mealWriteEnabled,
  });

  const trackOnly = profile.goal === "track-only";
  const diaryTargets = selectDiaryTargets(profile, profileTargets);
  const macros = targetsLine(diaryTargets, trackOnly);
  const name = profile.firstName?.trim() || auth.user?.firstName?.trim() || "";

  const signedIn = auth.status === "authenticated";
  const accountRowDetail = signedIn
    ? moreAccountDetail(auth.hasAppleIdentity === true, auth.configured, sync, auth.hasGoogleIdentity === true)
    : t("Sign in to back up your diary");

  const subKey = showImport ? "import" : showDaily
    ? "dailyTargets"
    : showYou
      ? "you"
      : showHealth
        ? "health"
        : showExport
          ? "export"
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
            : showLanguage
              ? "language"
              : "root";
  // Sub-pages share More's scroller: a pushed page opens at its top, and Back returns More to where it was.
  const stackRef = useRef<HTMLDivElement>(null);
  const shownKey = useRef(subKey);
  const rootScroll = useRef(0);
  useLayoutEffect(() => {
    if (shownKey.current === subKey) return;
    const scroller = stackRef.current?.closest<HTMLElement>(".scroll-viewport");
    if (scroller) {
      if (shownKey.current === "root") rootScroll.current = scroller.scrollTop;
      scroller.scrollTop = subKey === "root" ? rootScroll.current : 0;
    }
    shownKey.current = subKey;
  }, [subKey]);
  const closeDaily = () => {
    setShowDaily(false);
    if (dailyFromYou.current) {
      dailyFromYou.current = false;
      setShowYou(true);
    }
  };
  const closeSub = () => {
    if (showDaily) { closeDaily(); return; }
    setShowYou(false);
    setShowHealth(false);
    setShowImport(false);
    setShowExport(false);
    setShowAgents(false);
    setShowPrivacy(false);
    setShowGlp1(false);
    setShowNotifications(false);
    setShowMeals(false);
    setShowLanguage(false);
  };
  // Connected agents (Figma 299:5875) is always listed under Help and extras. It works for a signed-in
  // account with a real identity (not an on-device one) where the MCP server is configured for this
  // build, and connecting your own AI over MCP is Premium (owner, 2026-12-09; founding members count).
  // Where it can't work yet the row says so by where it goes: the agents page explains a build without
  // the server, an account without a server identity goes to sign in, and a free account sees Premium.
  const openConnectedAgents = () => {
    haptic("light");
    if (agentMcpBaseUrl() === null) {
      setShowAgents(true);
    } else if (auth.status !== "authenticated" || !isUuid(auth.user?.id)) {
      dispatch({ type: "navigate", view: "account" });
    } else if (premium?.isPremium !== true && paywall) {
      paywall.openPaywall("account");
    } else {
      setShowAgents(true);
    }
  };

  const reminders = useRemindersOptional();
  const reminderAvailable = Boolean(reminders?.dailyReminderAvailable);
  const reminderTime = reminders ? effectiveReminderTime(reminders.dailyReminder, loadOpenHours(), reminders.now) : null;
  // On means it can arrive: a reminder iOS blocks (allowed once, then turned off in Settings) reads as off.
  const reminderAccess = reminders?.nativeNotificationAccess;
  const reminderBlocked = reminderAccess?.supported === true
    && reminderAccess.status !== "authorized" && reminderAccess.status !== "provisional";
  const reminderOn = Boolean(reminders?.dailyReminder.enabled) && !reminderBlocked;

  const toggleReminder = async () => {
    if (!reminders) return;
    const { dailyReminder } = reminders;
    if (reminderOn) {
      reminders.disableDailyReminder();
      haptic("selection");
      return;
    }
    const result = await reminders.enableDailyReminder({
      hour: dailyReminder.hour,
      minute: dailyReminder.minute,
      source: dailyReminder.source,
    });
    if (result.ok) {
      haptic("selection");
    } else if (result.permission === "denied") {
      dispatch({
        type: "toast",
        toast: { kind: "info", message: t("Turn on notifications in iOS Settings to get your daily reminder.") },
      });
    }
  };

  const dayCutoffChoices = useMemo(
    () => [0, 1, 2, 3, 4, 5].map((hour) => ({ id: String(hour), label: dayCutoffLabel(hour) })),
    [t],
  );

  const reminderChoices = useMemo(() => {
    const choices = Array.from({ length: 24 }, (_, h) => ({ id: `${h}:0`, label: clockLabel(h, 0) }));
    if (reminderTime && reminderTime.minute !== 0) {
      choices.push({ id: `${reminderTime.hour}:${reminderTime.minute}`, label: clockLabel(reminderTime.hour, reminderTime.minute) });
      choices.sort((a, b) => {
        const [ah, am] = a.id.split(":").map(Number);
        const [bh, bm] = b.id.split(":").map(Number);
        return ah * 60 + am - (bh * 60 + bm);
      });
    }
    return choices;
  }, [reminderTime, t]);

  /** Choose the app region. Train's unit is stored at first run with no record
   *  of being explicit, so while it still equals the OLD region's default it
   *  moves to the NEW region's default (with its default increments); any
   *  other stored unit is treated as the person's own choice and kept. Logged
   *  sets are never converted. Body weight/height units that were never saved
   *  follow the region on their own (loadUnitSystem reads the override). */
  const chooseRegion = (code: string | null) => {
    const before = appRegion();
    setRegionOverride(code);
    const after = appRegion();
    if (training) {
      const nextUnit = followedUnitForRegionChange(training.data.settings.unit, before, after);
      if (nextUnit) {
        training.setData((data) => ({
          ...data,
          settings: { ...data.settings, unit: nextUnit, increments: DEFAULT_INCREMENTS[nextUnit] },
        }));
      }
    }
    haptic("selection");
    setSheet(null);
  };

  return (
    <div ref={stackRef} className="mo-stack" style={{ display: "contents" }}>
    <SlideStackView viewKey={subKey} isChild={subKey !== "root"} onBack={closeSub}>
      {showImport ? (
        <HistoryImport onBack={() => setShowImport(false)} />
      ) : showDaily ? (
        <DailyTargetsScreen
          onClose={closeDaily}
          onOpenGoals={() => {
            dailyFromYou.current = false;
            setShowDaily(false);
            setShowYou(true);
          }}
        />
      ) : showYou ? (
        <YouScreen
          onBack={() => setShowYou(false)}
          onOpenDailyTargets={() => {
            dailyFromYou.current = true;
            setShowYou(false);
            setShowDaily(true);
          }}
        />
      ) : showHealth ? (
        <AppleHealthSettings onBack={() => setShowHealth(false)} />
      ) : showExport ? (
        <DataExportPanel profile={profile} onUpdateProfile={update} onBack={() => setShowExport(false)} />
      ) : showGlp1 ? (
        <Glp1Settings onBack={() => setShowGlp1(false)} />
      ) : showNotifications && nudges ? (
        <NotificationSettings onBack={() => setShowNotifications(false)} />
      ) : showMeals ? (
        <MealsScreen onBack={() => setShowMeals(false)} />
      ) : showAgents ? (
        <ConnectedAgentsScreen key={auth.user?.id} onBack={() => setShowAgents(false)} />
      ) : showPrivacy ? (
        <PrivacyPanel onBack={() => setShowPrivacy(false)} />
      ) : showLanguage ? (
        <LanguageSettings onBack={() => setShowLanguage(false)} />
      ) : (
        <div className="mo-page" data-testid="more-screen">
          <MoPageHead title={t("Profile")} onBack={() => dispatch({ type: "navigate", view: "diary" })} />

          <button
            type="button"
            className="mo-identity"
            data-testid="more-identity"
            aria-label={t("{name}, {plan}. Open your details", { name: name || t("You"), plan: planLabel(plan) })}
            onClick={() => { haptic("light"); setShowYou(true); }}
          >
            <span className="mo-identity-top">
              <MoAvatar name={name} size={60} premium={plan.premium || plan.founding} />
              <span className="mo-row-copy">
                <span className="mo-identity-name" data-testid="more-identity-name">{name || t("Add your name")}</span>
                <span className="mo-identity-sub">{planLabel(plan)}</span>
              </span>
              <span className="mo-row-arrow" aria-hidden="true"><MoArrow /></span>
            </span>
          </button>

          <MoSection label={t("Goals and health")}>
            <MoCard>
              <MoRow
                icon="book"
                title={t("Daily targets")}
                detail={(
                  <span className="mo-targets" data-testid="more-targets-line">
                    <span className="mo-dot" data-macro="protein" aria-hidden="true">●</span> {formatCount(macros.protein)} g{" "}
                    <span className="mo-dot" data-macro="carbs" aria-hidden="true">●</span> {formatCount(macros.carbs)} g{" "}
                    <span className="mo-dot" data-macro="fat" aria-hidden="true">●</span> {formatCount(macros.fat)} g
                    {macros.kcal != null ? ` · ${formatCount(macros.kcal)} kcal` : ""}
                  </span>
                )}
                arrow
                testId="open-daily-targets"
                ariaLabel={macros.kcal != null
                  ? t("Daily targets: protein {protein} g, carbs {carbs} g, fat {fat} g, {kcal} kcal", { protein: macros.protein, carbs: macros.carbs, fat: macros.fat, kcal: formatCount(macros.kcal) })
                  : t("Daily targets: protein {protein} g, carbs {carbs} g, fat {fat} g", { protein: macros.protein, carbs: macros.carbs, fat: macros.fat })}
                onClick={() => {
                  dailyFromYou.current = false;
                  setShowDaily(true);
                }}
              />
              <MoRow icon="heart" title="Apple Health" detail={healthDetail} arrow testId="open-apple-health" onClick={() => setShowHealth(true)} />
              <MoRow icon="syringe" title={GLP1_SETTINGS_COPY.rowTitle} detail={glp1SettingsDetail(glp1Profile)} arrow testId="open-glp1-settings" onClick={() => setShowGlp1(true)} />
              <MoRow icon="mealGeneric" title={t("Meals")} detail={mealCountLabel(mealCount)} arrow testId="open-meals" onClick={() => setShowMeals(true)} />
            </MoCard>
          </MoSection>

          <MoSection label={t("Reminders and streaks")} testId="more-reminders">
            <MoCard>
              {reminderAvailable && reminderTime ? (
                <>
                  <MoToggleRow
                    icon="flame"
                    title={t("Streak reminder")}
                    detail={reminderDetail(reminderOn, reminderTime.hour, reminderTime.minute)}
                    on={reminderOn}
                    testId="daily-reminder-toggle"
                    onToggle={() => void toggleReminder()}
                  />
                  <MoReveal show={reminderOn}>
                    <MoRow
                      icon="timing"
                      title={t("Reminder time")}
                      detail={reminderTime.source === "usual-open" ? t("Moved to when you usually open Mike") : undefined}
                      value={clockLabel(reminderTime.hour, reminderTime.minute)}
                      arrow
                      testId="daily-reminder-time-row"
                      onClick={() => setSheet("reminderTime")}
                    />
                  </MoReveal>
                </>
              ) : null}
              {nudges ? (
                <MoRow
                  icon="leaf"
                  title={t("Nutrient nudges")}
                  detail={nudges.effectiveEnabled ? t("On") : nudges.access === "denied" ? t("Off in iOS Settings") : t("Off")}
                  arrow
                  testId="open-notification-settings"
                  onClick={() => setShowNotifications(true)}
                />
              ) : null}
              <StreaksSettingsRows />
            </MoCard>
          </MoSection>

          <MoSection label={t("App")}>
            <MoCard>
              <MoRow
                icon="timing"
                title={t("Day resets at")}
                detail={t("For late nights")}
                value={dayCutoffLabel(cutoffHour)}
                arrow
                testId="pref-day-cutoff-row"
                onClick={() => setSheet("cutoff")}
              />
              <LanguageSettingsRow onOpen={() => setShowLanguage(true)} />
              <RegionRow onOpen={() => setSheet("region")} />
              <SoundEffectsRow />
            </MoCard>
          </MoSection>

          <MoSection label="Mike Premium" testId="more-premium">
            <MoCard>
              {showManageSubscription ? (
                <MoRow
                  icon="calendar"
                  title={t("Manage subscription")}
                  detail={
                    openingSubscriptions
                      ? t("Opening…")
                      : premium?.hasActiveSubscription
                        ? t("Change plan, cancel or ask for a refund")
                        : t("App Store subscriptions")
                  }
                  arrow
                  testId="manage-subscription-row"
                  onClick={() => void handleManageSubscription()}
                />
              ) : null}
              <MoRow
                icon="syncing"
                title={t("Restore purchases")}
                detail={restoringPurchases ? t("Checking App Store purchases…") : t("Bought on another iPhone? Bring it back.")}
                arrow
                testId="restore-purchases-row"
                onClick={() => void handleRestorePurchases()}
              />
            </MoCard>
          </MoSection>

          <MoSection label={t("Account and data")}>
            <MoCard>
              <MoRow
                icon="user"
                title={t("Account")}
                detail={accountRowDetail}
                notice={signedIn ? syncProblem(sync) : null}
                noticeTestId="account-sync-problem"
                arrow
                testId="open-account"
                onClick={() => dispatch({ type: "navigate", view: "account" })}
              />
              {training && <MoRow icon="upload" title={t("Import history")} detail={t("Hevy or Cronometer CSV")} arrow testId="open-history-import" onClick={() => setShowImport(true)} />}
              <MoRow icon="download" title={t("Export and backup")} detail={t("Spreadsheet or full backup file")} arrow testId="open-data-export" onClick={() => setShowExport(true)} />
              <MoRow icon="lock" title={t("Privacy")} detail={t("Cloud AI, your data and the privacy policy")} arrow testId="open-privacy" onClick={() => setShowPrivacy(true)} />
            </MoCard>
          </MoSection>

          <MoSection label={t("Help")}>
            <MoCard>
              <MoRow icon="help" title={t("Help")} detail={t("Food scale guide and answers")} arrow testId="open-help-faq" onClick={() => dispatch({ type: "navigate", view: "help" })} />
              <MoRow
                icon="spark"
                title={t("Connected agents")}
                detail={t("Log food from Claude, ChatGPT and more")}
                arrow
                testId="open-connected-agents"
                onClick={openConnectedAgents}
              />
            </MoCard>
          </MoSection>

          <footer className="mo-footer" data-testid="more-footer">
            <p data-testid="more-version">{APP_VERSION}</p>
          </footer>

          {sheet === "cutoff" ? (
            <MoChoiceSheet
              title={t("Day resets at")}
              testId="pref-day-cutoff-sheet"
              options={dayCutoffChoices}
              value={String(cutoffHour)}
              onClose={() => setSheet(null)}
              onChoose={(next) => {
                const hour = normalizeCutoffHour(next);
                setDayCutoffHour(hour);
                setCutoffHour(hour);
                haptic("selection");
                setSheet(null);
              }}
            />
          ) : null}
          {sheet === "reminderTime" && reminders && reminderTime ? (
            <MoChoiceSheet
              title={t("Reminder time")}
              testId="daily-reminder-time-sheet"
              options={reminderChoices}
              value={`${reminderTime.hour}:${reminderTime.minute}`}
              onClose={() => setSheet(null)}
              onChoose={(next) => {
                const [h, m] = next.split(":").map(Number);
                reminders.setDailyReminderTime({ hour: h, minute: m });
                haptic("selection");
                setSheet(null);
              }}
            />
          ) : null}
          {sheet === "region" ? (
            <MoRegionSheet
              title={t("Region")}
              testId="pref-region-sheet"
              value={regionOverride()}
              detected={detectedRegion()}
              note={t("Sets the nutrition label format and the default units. Mike never uses your location.")}
              onChoose={chooseRegion}
              onClose={() => setSheet(null)}
            />
          ) : null}
        </div>
      )}
    </SlideStackView>
    </div>
  );
}

function MoArrow() {
  return <Icon name="arrow" size={20} />;
}

/** The app region row (Settings › App): the effective region's localized
 *  country name, and "Automatic" while no override is set. Opens the region
 *  sheet. */
function RegionRow({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const region = useAppRegion();
  const override = regionOverride();
  const value = region ? regionDisplayName(region, intlLocale()) : t("Automatic");
  return (
    <MoRow
      icon="globe"
      title={t("Region")}
      detail={override ? undefined : t("Automatic")}
      value={value}
      arrow
      testId="open-region"
      onClick={onOpen}
    />
  );
}

/** Mike's sound effects, on or off. The haptics stay either way: they are
 *  their own feedback, and Reduce Motion already governs them. */
function SoundEffectsRow() {
  const t = useT();
  const [on, setOn] = useState(isSfxEnabled);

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

  return <MoToggleRow icon="sound" title={t("Sound effects")} on={on} testId="sound-effects-toggle" onToggle={toggle} />;
}

/** Daily streak display and commitment pop-up switches. */
function StreaksSettingsRows() {
  const t = useT();
  const [visible, setVisible] = useState(isStreaksVisible);
  const [popups, setPopups] = useState(isStreakPopupsEnabled);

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
      <MoToggleRow icon="flame" title={t("Daily streaks")} detail={t("Show your streak in the header")} on={visible} testId="streaks-visible-toggle" onToggle={toggleVisible} />
      <MoReveal show={visible}>
        <MoToggleRow icon="bell" title={t("Streak pop-ups")} detail={t("A reminder on your first meal each day")} on={popups} testId="streak-popups-toggle" onToggle={togglePopups} />
      </MoReveal>
    </>
  );
}
