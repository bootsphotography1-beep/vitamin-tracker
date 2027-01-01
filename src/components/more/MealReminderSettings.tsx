import { Fragment, useState } from "react";
import { useT } from "../../i18n";
import { isDefaultMealId, type DefaultMealId } from "../../lib/diaryMeals";
import { deviceTimeZone, formatTime12h } from "../../lib/localTime";
import { displayMealName } from "../../lib/mealDisplay";
import { clock, learnMealTimes, reminderTime } from "../../lib/mealReminders";
import { openNotificationSettings } from "../../lib/nativeNotifications";
import { isClockInQuietHours } from "../../lib/nutrientNudges";
import { useReminders } from "../../state/ReminderContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { MoCard, MoPageHead, MoRow, MoSection, MoToggleRow } from "./MoreUi";
import { MoChoiceSheet } from "./MoSheets";

export function MealReminderSettings({ onBack }: { onBack: () => void }) {
  const t = useT();
  const meals = useDiaryMeals();
  const { mealSettings, mealDiary, setMealSettings, nativeNotificationAccess, enableNativeNotifications,
    privacyMode, setPrivacyMode, quietHours, now } = useReminders();
  const [editing, setEditing] = useState<DefaultMealId | null>(null);
  const [asking, setAsking] = useState(false);
  const { enabled, disabled, times } = mealSettings;
  const denied = nativeNotificationAccess.status === "denied";
  const usual = learnMealTimes(mealDiary, now, deviceTimeZone() ?? "UTC");
  const toggle = async () => {
    if (enabled) {
      setMealSettings({ ...mealSettings, enabled: false });
      return;
    }
    setAsking(true);
    try {
      const access = await enableNativeNotifications();
      if (access?.status === "authorized" || access?.status === "provisional") {
        setMealSettings({ ...mealSettings, enabled: true });
      }
    } finally { setAsking(false); }
  };

  return (
    <div className="mo-page" data-testid="meal-reminders">
      <MoPageHead title={t("Meal reminders")} onBack={onBack} inBar />
      <MoSection>
        <MoCard>
          <MoToggleRow icon="bell" title={t("Meal reminders")} testId="meal-reminders-toggle"
            on={enabled} disabled={asking || (denied && !enabled)} onToggle={() => void toggle()} />
          {denied && <MoRow title={t("Allow notifications in iOS Settings")} arrow onClick={() => void openNotificationSettings()} />}
        </MoCard>
        <p className="mo-footnote">{t("Mike can notify you 35 minutes after you usually eat. Meals you’ve logged are skipped.")}</p>
      </MoSection>
      {enabled && <>
        <MoSection label={t("Meals")}>
          <MoCard>
            {meals.visible.map(({ id }) => {
              if (!isDefaultMealId(id)) return null;
              const on = !disabled.includes(id);
              const time = reminderTime(usual[id], times[id]);
              const quiet = time && isClockInQuietHours(time, quietHours);
              return (
                <Fragment key={id}>
                  <MoToggleRow icon={id} title={displayMealName(meals.nameOf(id))} on={on} testId={`meal-reminders-${id}`}
                    onToggle={() => setMealSettings({ ...mealSettings,
                      disabled: on ? [...disabled, id] : disabled.filter(slot => slot !== id) })} />
                  {on && <MoRow title={t("Reminder time")} arrow testId={`meal-time-${id}`}
                    detail={quiet ? t("Skipped during quiet hours") : !time ? t("Waiting for a regular time") : undefined}
                    value={time ? times[id] ? formatTime12h(time) : t("Auto · {time}", { time: formatTime12h(time) }) : t("Auto")}
                    onClick={() => setEditing(id)} />}
                </Fragment>
              );
            })}
          </MoCard>
          <p className="mo-footnote">{t("Auto uses your last 14 days on this device. Choose a time to set a fixed reminder.")}</p>
        </MoSection>
        <MoSection>
          <MoCard>
            <MoRow icon="timing" title={t("Quiet hours")} value={`${formatTime12h(quietHours.quietFrom)} – ${formatTime12h(quietHours.quietUntil)}`} />
            <MoToggleRow icon="bell" title={t("Show details on lock screen")} detail={t("Applies to all meal alerts and widgets")}
              on={privacyMode === "progress"} onToggle={() => setPrivacyMode(privacyMode === "progress" ? "private" : "progress")} />
          </MoCard>
        </MoSection>
      </>}
      {editing && <MoChoiceSheet title={displayMealName(meals.nameOf(editing))} testId="meal-time-sheet"
        value={times[editing] ?? "auto"} onClose={() => setEditing(null)}
        options={[{ id: "auto", label: t("Auto") }, ...Array.from({ length: 96 }, (_, i) => clock(i * 15))
          .filter(time => !isClockInQuietHours(time, quietHours))
          .map(time => ({ id: time, label: formatTime12h(time) }))]}
        onChoose={time => {
          setMealSettings({ ...mealSettings, times: { ...times, [editing]: time === "auto" ? undefined : time } });
          setEditing(null);
        }} />}
    </div>
  );
}
