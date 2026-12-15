import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./ui/Icon";
import { requestTodayEdit } from "../lib/todayLayout";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { restoreSuperwallPurchases } from "../lib/superwall";
import { useSyncStatus } from "../state/SyncContext";
import { syncProblem } from "./SyncStatus";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { DailyTargetsScreen } from "./nutrition-setup/DailyTargetsScreen";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import { useFirstMeal } from "../state/useFirstMeal";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_MEAL_WRITE_EVENT,
  APPLE_HEALTH_MEAL_WRITE_KEY,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
} from "../lib/appleHealth";
import { APPLE_HEALTH_READS_EVENT, appleHealthReadsSummary, loadAppleHealthReadPrefs } from "../lib/appleHealthReads";
import { DataExportPanel } from "./DataExportPanel";
import { consumeGoalsEditorRequest } from "../lib/goalsEditorRequest";
import { DAY_CUTOFF_EVENT, getDayCutoffHour, normalizeCutoffHour, setDayCutoffHour } from "../lib/dates";
import { loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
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
import { BuddyAvatar } from "./v7/BuddyAvatar";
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
import { getTrackingStreaks } from "../lib/trackingStreaks";
import { selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { MoAvatar, MoCard, MoPageHead, MoRow, MoSection, MoToggleRow } from "./more/MoreUi";
import { MoChoiceSheet } from "./more/MoSheets";
import { YouScreen, useLatestWeight } from "./more/YouScreen";
import { AppleHealthSettings } from "./more/AppleHealthSettings";
import { usePlan } from "./more/identity";
import { moreAccountDetail } from "./more/accountModel";
import {
  appleHealthDetail,
  clockLabel,
  dayCutoffLabel,
  formatCount,
  identityStats,
  planLabel,
  reminderDetail,
  targetsLine,
} from "./more/moreModel";

const DAY_CUTOFF_CHOICES = [0, 1, 2, 3, 4, 5].map((hour) => ({ id: String(hour), label: dayCutoffLabel(hour) }));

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
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const sync = useSyncStatus();
  const firstMeal = useFirstMeal();
  const { profile, update, targets: profileTargets } = useNutritionProfile();
  const [showReference, setShowReference] = useState(false);
  const [showDaily, setShowDaily] = useState(false);
  const dailyFromYou = useRef(false);
  // An old "edit goals" request (Today's prompts, onboarding) now opens You, where the body details and goal live.
  const [showYou, setShowYou] = useState(consumeGoalsEditorRequest);
  const [showHealth, setShowHealth] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showAgents, setShowAgents] = useState(consumeConnectedAgentsRequest);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showBuddy, setShowBuddy] = useState(false);
  const [showGlp1, setShowGlp1] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showMeals, setShowMeals] = useState(false);
  const [showItems, setShowItems] = useState(false);
  const [sheet, setSheet] = useState<"cutoff" | "reminderTime" | null>(null);
  const mealCount = useDiaryMeals().visible.length;
  const nudges = useNutrientNudgesOptional();
  const buddyPrefs = useBuddyPrefs();
  const buddyName = buddyById(buddyPrefs.buddy)?.name ?? "Choose a buddy";
  const glp1Profile = useGlp1Profile();
  const [cutoffHour, setCutoffHour] = useState<number>(() => getDayCutoffHour());
  const consumedSubpageRef = useRef(false);
  // Null outside a PremiumProvider (standalone tests): the Superwall bridge
  // fallback below keeps Restore purchases working without one.
  const premium = usePremiumOptional();
  const paywall = usePremiumPaywallOptional();
  const plan = usePlan();
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  const latestWeight = useLatestWeight();
  // You (where the unit is chosen) replaces this page, so reading it on mount is enough.
  const [units] = useState<UnitSystem>(loadUnitSystem);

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
    readsSummary: appleHealthReadsSummary(readPrefs),
    writesMeals: mealWriteEnabled,
  });

  const firstMealDraft = firstMeal.draft;
  const firstMealDetail = firstMealDraft && firstMeal.firstMeal?.onboarding.deferred
    ? `Resume draft · ${firstMealDraft.rows.length} food${firstMealDraft.rows.length === 1 ? "" : "s"}`
    : "Replay the first-meal walkthrough";

  const trackOnly = profile.goal === "track-only";
  const diaryTargets = selectDiaryTargets(profile, profileTargets);
  const macros = targetsLine(diaryTargets, trackOnly);
  const streakDays = useMemo(() => getTrackingStreaks(state.diary, new Date()).days, [state.diary]);
  const stats = identityStats({
    streakDays,
    kcalGoal: trackOnly ? null : diaryTargets.energy,
    weightKg: latestWeight?.kg ?? profile.weightKg ?? null,
    units,
    trackOnly,
  });
  const name = profile.firstName?.trim() || auth.user?.firstName?.trim() || "";

  const signedIn = auth.status === "authenticated";
  const accountRowDetail = signedIn
    ? moreAccountDetail(auth.hasAppleIdentity === true, auth.configured, sync)
    : "Sign in to back up your diary";

  const subKey = showItems ? "mascotItems" : showDaily
    ? "dailyTargets"
    : showReference
    ? "reference"
    : showYou
      ? "you"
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
    if (showItems) { setShowItems(false); return; }
    if (showDaily) { closeDaily(); return; }
    setShowReference(false);
    setShowYou(false);
    setShowHealth(false);
    setShowExport(false);
    setShowAgents(false);
    setShowPrivacy(false);
    setShowBuddy(false);
    setShowGlp1(false);
    setShowNotifications(false);
    setShowMeals(false);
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
  const reminderOn = Boolean(reminders?.dailyReminder.enabled);

  const toggleReminder = async () => {
    if (!reminders) return;
    const { dailyReminder } = reminders;
    if (dailyReminder.enabled) {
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
        toast: { kind: "info", message: "Turn on notifications in iOS Settings to get your daily reminder." },
      });
    }
  };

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
  }, [reminderTime]);

  return (
    <div ref={stackRef} className="mo-stack" style={{ display: "contents" }}>
    <SlideStackView viewKey={subKey} isChild={subKey !== "root"} onBack={closeSub}>
      {showItems ? (
        <EarnedItems onBack={() => setShowItems(false)} />
      ) : showDaily ? (
        <DailyTargetsScreen
          onClose={closeDaily}
          onOpenGoals={() => {
            dailyFromYou.current = false;
            setShowDaily(false);
            setShowYou(true);
          }}
        />
      ) : showReference ? (
        <ReferenceSettings
          profile={profile}
          onSave={update}
          onClose={() => setShowReference(false)}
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
      ) : showBuddy ? (
        <BuddyPicker onBack={() => setShowBuddy(false)} onItems={() => setShowItems(true)} />
      ) : showMeals ? (
        <MealsScreen onBack={() => setShowMeals(false)} />
      ) : showAgents ? (
        <ConnectedAgentsScreen onBack={() => setShowAgents(false)} />
      ) : showPrivacy ? (
        <PrivacyPanel onBack={() => setShowPrivacy(false)} />
      ) : (
        <div className="mo-page" data-testid="more-screen">
          <MoPageHead title="More" onBack={() => dispatch({ type: "navigate", view: "diary" })} />

          <button
            type="button"
            className="mo-identity"
            data-testid="more-identity"
            aria-label={`${name || "You"}, ${planLabel(plan)}. Open your details`}
            onClick={() => setShowYou(true)}
          >
            <span className="mo-identity-top">
              <MoAvatar name={name} size={48} premium={plan.premium || plan.founding} />
              <span className="mo-row-copy">
                <span className="mo-identity-name" data-testid="more-identity-name">{name || "Add your name"}</span>
                <span className="mo-identity-sub">{planLabel(plan)}</span>
              </span>
              <span className="mo-row-arrow" aria-hidden="true"><MoArrow /></span>
            </span>
            <span className="mo-identity-stats">
              {stats.map((stat) => (
                <span key={stat.id} className="mo-stat" data-testid={`more-stat-${stat.id}`}>
                  <span className="mo-stat-value">{stat.value}</span>
                  <span className="mo-stat-label">{stat.label}</span>
                </span>
              ))}
            </span>
          </button>

          <MoSection label="Goals and health">
            <MoCard>
              <MoRow
                icon="book"
                title="Daily targets"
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
                ariaLabel={`Daily targets: protein ${macros.protein} g, carbs ${macros.carbs} g, fat ${macros.fat} g${macros.kcal != null ? `, ${formatCount(macros.kcal)} kcal` : ""}`}
                onClick={() => {
                  dailyFromYou.current = false;
                  setShowDaily(true);
                }}
              />
              <MoRow icon="heart" title="Apple Health" detail={healthDetail} arrow testId="open-apple-health" onClick={() => setShowHealth(true)} />
              <MoRow
                icon="today"
                title="Today page"
                detail="Cards, meals and their order"
                arrow
                testId="open-today-layout"
                onClick={() => {
                  // Today opens straight into its in-place edit mode.
                  requestTodayEdit();
                  dispatch({ type: "navigate", view: "diary" });
                }}
              />
            </MoCard>
          </MoSection>

          <MoSection label="App">
            <MoCard>
              <MoRow
                icon="timing"
                title="Day resets at"
                detail="For late nights"
                value={dayCutoffLabel(cutoffHour)}
                arrow
                testId="pref-day-cutoff-row"
                onClick={() => setSheet("cutoff")}
              />
              <SoundEffectsRow />
              {reminderAvailable && reminderTime ? (
                <>
                  <MoToggleRow
                    icon="flame"
                    title="Streak reminder"
                    detail={reminderDetail(reminderOn, reminderTime.hour, reminderTime.minute)}
                    on={reminderOn}
                    testId="daily-reminder-toggle"
                    onToggle={() => void toggleReminder()}
                  />
                  {reminderOn ? (
                    <MoRow
                      icon="timing"
                      title="Reminder time"
                      detail={reminderTime.source === "usual-open" ? "Moved to when you usually open Mike" : undefined}
                      value={clockLabel(reminderTime.hour, reminderTime.minute)}
                      arrow
                      testId="daily-reminder-time-row"
                      onClick={() => setSheet("reminderTime")}
                    />
                  ) : null}
                </>
              ) : null}
            </MoCard>
          </MoSection>

          <MoSection label="Account and data">
            <MoCard>
              <MoRow
                icon="user"
                title="Account"
                detail={accountRowDetail}
                notice={signedIn ? syncProblem(sync) : null}
                noticeTestId="account-sync-problem"
                arrow
                testId="open-account"
                onClick={() => dispatch({ type: "navigate", view: "account" })}
              />
              <MoRow icon="download" title="Export and backup" detail="Spreadsheet or full backup file" arrow testId="open-data-export" onClick={() => setShowExport(true)} />
              <MoRow
                icon="syncing"
                title="Restore purchases"
                detail={restoringPurchases ? "Checking App Store purchases…" : "Mike Premium"}
                arrow
                testId="restore-purchases-row"
                onClick={() => void handleRestorePurchases()}
              />
            </MoCard>
          </MoSection>

          <MoSection label="Help and extras">
            <MoCard>
              <MoRow
                icon="spark"
                title="Connected agents"
                detail="Log food from Claude, ChatGPT and more"
                arrow
                testId="open-connected-agents"
                onClick={openConnectedAgents}
              />
              <MoRow icon="help" title="Help" detail="Food scale guide and answers" arrow testId="open-help-faq" onClick={() => dispatch({ type: "navigate", view: "help" })} />
              <MoRow id="first-meal-walkthrough" icon="play" title="Intro tour" detail={firstMealDetail} arrow testId="open-first-meal-walkthrough" onClick={() => firstMeal.replay()} />
            </MoCard>
          </MoSection>

          {/* Settings Mike already had that the More frames do not show: kept, below the designed groups. */}
          <MoSection label="Other settings" testId="more-other-settings">
            <MoCard>
              <MoRow icon="spark" title="Buddy" detail={buddyName} arrow testId="open-buddy-picker" onClick={() => setShowBuddy(true)} />
              <MoRow icon="reminders" title={GLP1_SETTINGS_COPY.rowTitle} detail={glp1SettingsDetail(glp1Profile)} arrow testId="open-glp1-settings" onClick={() => setShowGlp1(true)} />
              {nudges ? (
                <MoRow
                  icon="reminders"
                  title="Notifications"
                  detail={nudges.effectiveEnabled ? "Nutrient nudges on" : nudges.access === "denied" ? "Off in iOS Settings" : "Nutrient nudges off"}
                  arrow
                  testId="open-notification-settings"
                  onClick={() => setShowNotifications(true)}
                />
              ) : null}
              <MoRow icon="mealGeneric" title="Meals" detail={mealCountLabel(mealCount)} arrow testId="open-meals" onClick={() => setShowMeals(true)} />
              <MoRow icon="book" title="Nutrient references" detail={activeTableLabel(profile)} arrow testId="open-reference-settings" onClick={() => setShowReference(true)} />
              <StreaksSettingsRows />
              <MoRow icon="lock" title="Privacy" detail="Cloud AI, your data and the privacy policy" arrow testId="open-privacy" onClick={() => setShowPrivacy(true)} />
            </MoCard>
          </MoSection>

          <footer className="mo-footer" data-testid="more-footer">
            <BuddyAvatar buddy="sprig" size={40} />
            <p data-testid="more-version">{APP_VERSION}</p>
            <p>Thanks for logging with Mike.</p>
          </footer>

          {sheet === "cutoff" ? (
            <MoChoiceSheet
              title="Day resets at"
              testId="pref-day-cutoff-sheet"
              options={DAY_CUTOFF_CHOICES}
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
              title="Reminder time"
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
        </div>
      )}
    </SlideStackView>
    </div>
  );
}

function MoArrow() {
  return <Icon name="arrow" size={20} />;
}

/** Mike's sound effects, on or off. The haptics stay either way: they are
 *  their own feedback, and Reduce Motion already governs them. */
function SoundEffectsRow() {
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

  return <MoToggleRow icon="sound" title="Sound effects" on={on} testId="sound-effects-toggle" onToggle={toggle} />;
}

/** Daily streak display and commitment pop-up switches. */
function StreaksSettingsRows() {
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
      <MoToggleRow icon="flame" title="Daily streaks" detail="Show your streak in the header" on={visible} testId="streaks-visible-toggle" onToggle={toggleVisible} />
      {visible ? (
        <MoToggleRow icon="flame" title="Streak pop-ups" detail="A reminder on your first meal each day" on={popups} testId="streak-popups-toggle" onToggle={togglePopups} />
      ) : null}
    </>
  );
}
