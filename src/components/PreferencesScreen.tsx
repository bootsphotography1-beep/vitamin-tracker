import { useState, type ComponentProps } from "react";
import { useAppState } from "../state/AppStateContext";
import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import type { MealSlot } from "../lib/nutrition";
import { FOODS } from "../data/foods";
import { Button } from "./ui/Button";
import { FieldIcon } from "./ui/FieldIcon";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import { useFirstMeal } from "../state/useFirstMeal";
import { isAppleHealthEnabled } from "../lib/appleHealth";
import { ACTIVITY_OPTIONS } from "../lib/nutritionTargets";
import { NutritionProfileEditor } from "./nutrition-setup/NutritionProfileEditor";
import { AppleHealthPanel } from "./nutrition-setup/AppleHealthPanel";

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

/** Preferences (design: 08 · You / preferences), plus the explicit
 *  demo/sample-diary opt-in. Saving is explicit; changes stay local. */
export function PreferencesScreen() {
  const { state, dispatch } = useAppState();
  const firstMeal = useFirstMeal();
  const { profile, update } = useNutritionProfile();
  const [showReference, setShowReference] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [healthEnabled, setHealthEnabled] = useState(() => isAppleHealthEnabled());
  const [diet, setDiet] = useState<DietPattern>(state.preferences.diet);
  const [exclusions, setExclusions] = useState<ExclusionTag[]>(state.preferences.exclusions);

  // The walkthrough row doubles as a durable resume status: a deferred,
  // non-empty draft is called out; an explicitly discarded draft (no draft)
  // falls back to the neutral copy.
  const firstMealDraft = firstMeal.draft;
  const firstMealDetail = firstMealDraft && firstMeal.firstMeal?.onboarding.deferred
    ? `Resume your draft · ${firstMealDraft.rows.length} food${firstMealDraft.rows.length === 1 ? "" : "s"}`
    : "Get to know Mike";

  const toggleExclusion = (id: ExclusionTag) => {
    setExclusions((prev) => (prev.includes(id) ? prev.filter((e) => e !== id) : [...prev, id]));
  };

  const save = () => {
    dispatch({ type: "setPreferences", preferences: { diet, exclusions } });
    dispatch({ type: "toast", toast: { kind: "success", message: "Preferences saved" } });
  };

  const loadDemo = () => {
    dispatch({ type: "loadDemo", entries: sampleDiary() });
    dispatch({ type: "toast", toast: { kind: "info", message: "Sample diary loaded" } });
  };

  if (showReference) {
    return (
      <ReferenceSettings
        profile={profile}
        onSave={update}
        onClose={() => setShowReference(false)}
      />
    );
  }

  if (showProfile) {
    return (
      <NutritionProfileEditor
        onClose={() => setShowProfile(false)}
        onSaved={() =>
          dispatch({ type: "toast", toast: { kind: "success", message: "Nutrition profile saved" } })
        }
      />
    );
  }

  if (showHealth) {
    return <AppleHealthPanel variant="settings" onBack={() => setShowHealth(false)} onEnabledChange={setHealthEnabled} />;
  }

  return (
    <>
      <h1 className="mike-page-title">You</h1>
      <p className="screen-sub">Make Mike work for you.</p>

      <section className="settings-group" aria-labelledby="you-nutrition">
        <h2 id="you-nutrition">Nutrition</h2>
        <SettingsRow title="Nutrition profile" detail={profileSummary(profile)} icon="target" testId="open-nutrition-profile" actionLabel="Edit nutrition profile" onClick={() => setShowProfile(true)} />
        <SettingsRow title="Apple Health" detail={healthEnabled ? "Connected · active calories only" : "Read activity and energy"} icon="heart" testId="open-apple-health" actionLabel="Open Apple Health" onClick={() => setShowHealth(true)} />
        <SettingsRow title="Nutrient references" detail={activeTableLabel(profile)} icon="book" testId="open-reference-settings" actionLabel="Edit references" onClick={() => setShowReference(true)} />
      </section>

      <section className="settings-group" aria-labelledby="you-app">
        <h2 id="you-app">Your app</h2>
        <SettingsRow title="Meal reminders" detail="Choose your meal times and quiet hours" icon="sun" actionLabel="Set your rhythm" onClick={() => dispatch({ type: "navigate", view: "rhythm" })} />
        <SettingsRow title="Account and sync" detail="Manage account access and your data" icon="user" actionLabel="Open account" onClick={() => dispatch({ type: "navigate", view: "account" })} />
        <SettingsRow title="Sign in" detail="Sync across devices or create custom foods" icon="user" actionLabel="Sign in" onClick={() => dispatch({ type: "navigate", view: "signin", signinMode: "signin" })} />
        <SettingsRow id="first-meal-walkthrough" title="First-meal walkthrough" detail={firstMealDetail} icon="spark" testId="open-first-meal-walkthrough" actionLabel="Open walkthrough" onClick={() => firstMeal.replay()} />
      </section>

      <h2 className="settings-heading">Eating preferences</h2>
      <section className="card pref-card" aria-label="Eating pattern">
        <p className="pref-title">Eating pattern</p>
        <p className="pref-sub">Optional. Change it any time.</p>
        <div role="radiogroup" aria-label="Eating pattern">
          {DIET_OPTIONS.map((o) => {
            const selected = diet === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`pref-option${selected ? " pref-option-selected" : ""}`}
                onClick={() => setDiet(o.id)}
              >
                <span className="pref-option-label">{o.label}</span>
                <span className="pref-option-state">{selected ? "Selected" : ""}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="card pref-card" aria-label="Food exclusions">
        <p className="pref-title">Foods to leave out</p>
        <p className="pref-sub">
          Only your selected exclusions are applied. This does not replace checking a food’s ingredients.
        </p>
        <div className="chip-row chip-row-wrap" aria-label="Exclusion choices">
          {EXCLUSION_OPTIONS.map((o) => {
            const selected = exclusions.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                className={`chip${selected ? " chip-selected" : ""}`}
                aria-pressed={selected}
                onClick={() => toggleExclusion(o.id)}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      </section>

      <Button onClick={save}>Save preferences</Button>

      <section className="card info-card" aria-label="Sample diary">
        <p className="strong">Try it with sample data</p>
        <p className="card-body">
          Load a few sample entries to see how the diary, nutrients and suggestions work. Sample entries are
          clearly marked and can be cleared at any time.
        </p>
        <div className="demo-actions">
          <Button variant="secondary" onClick={loadDemo}>Load sample diary</Button>
          {state.demo && (
            <Button variant="secondary" onClick={() => dispatch({ type: "clearDemo" })}>
              Clear sample diary
            </Button>
          )}
        </div>
      </section>
    </>
  );
}

function SettingsRow({ id, title, detail, icon, actionLabel, testId, onClick }: {
  id?: string;
  title: string;
  detail: string;
  icon: ComponentProps<typeof FieldIcon>["name"];
  actionLabel: string;
  testId?: string;
  onClick: () => void;
}) {
  const detailId = `setting-${icon}`;
  return (
    <button id={id} type="button" className="settings-row" data-testid={testId} aria-label={`${title}, ${actionLabel}`} aria-describedby={detailId} onClick={onClick}>
      <span className="settings-row-icon" data-icon={icon}><FieldIcon name={icon} /></span>
      <span className="settings-row-copy"><strong>{title}</strong><span id={detailId}>{detail}</span></span>
      <FieldIcon name="arrow" />
    </button>
  );
}

/** A short, honest summary of the optional nutrition profile. */
function profileSummary(profile: import("../lib/nutrientReference").NutritionProfile): string {
  const parts: string[] = [];
  if (profile.age != null) parts.push(`Age ${profile.age}`);
  if (profile.heightCm != null) parts.push(`${profile.heightCm} cm`);
  if (profile.weightKg != null) parts.push(`${profile.weightKg} kg`);
  const activity = ACTIVITY_OPTIONS.find((o) => o.id === profile.activity)?.label;
  if (activity) parts.push(activity);
  return parts.length ? parts.join(" · ") : "No details yet";
}

/** Explicitly opted-in sample entries for today, built from the real
 *  catalogue. All ids carry the "demo-" prefix so clearDemo removes them. */
function sampleDiary(): import("../lib/storage").DiaryEntry[] {
  const base = Date.now() - 1000 * 60 * 60 * 2; // a couple of hours ago
  const pick = (id: string, grams: number, meal: MealSlot, i: number): import("../lib/storage").DiaryEntry | null => {
    const f: Food | undefined = FOODS.find((x) => x.id === id);
    if (!f) return null;
    return {
      id: `demo-${i}-${id}`,
      date: localToday(),
      foodId: id,
      grams,
      name: f.name,
      qualifier: f.qualifier,
      meal,
      addedAt: base + i * 60_000,
    };
  };
  const entries = [
    pick("usda-173904", 40, "breakfast", 0), // rolled oats
    pick("usda-173944", 118, "breakfast", 1), // banana (1 medium)
    pick("usda-169704", 158, "lunch", 2), // brown rice, cooked (1 cup)
    pick("usda-171477", 100, "lunch", 3), // chicken breast
    pick("usda-170886", 170, "snacks", 4), // yogurt
  ].filter((e): e is import("../lib/storage").DiaryEntry => e !== null);
  return entries;
}

function localToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
