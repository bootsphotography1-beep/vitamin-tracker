import { useState } from "react";
import { useAppState } from "../state/AppStateContext";
import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import type { MealSlot } from "../lib/nutrition";
import { FOODS } from "../data/foods";
import { Button } from "./ui/Button";
import { ReminderEntryCard } from "./ReminderEntryCard";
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
      <div className="screen-head">
        <p className="heading">Make it work for you</p>
      </div>
      <p className="screen-sub">Shape the foods we suggest.</p>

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

      <section className="card pref-card" aria-label="Nutrient references">
        <p className="pref-title">Nutrient references</p>
        <p className="pref-sub">
          {activeTableLabel(profile)} · optional, and stored on this device only.
        </p>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="open-reference-settings"
          onClick={() => setShowReference(true)}
        >
          Edit references
        </button>
      </section>

      <section className="card pref-card" aria-label="Nutrition profile">
        <p className="pref-title">Nutrition profile</p>
        <p className="pref-sub">
          {profileSummary(profile)} · optional, and stored on this device only.
        </p>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="open-nutrition-profile"
          onClick={() => setShowProfile(true)}
        >
          Edit nutrition profile
        </button>
      </section>

      <section className="card pref-card" aria-label="Apple Health">
        <p className="pref-title">Apple Health</p>
        <p className="pref-sub">
          {healthEnabled
            ? "Connected · active calories only"
            : "Not connected"}{" "}
          · optional, and read on this device only.
        </p>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="open-apple-health"
          onClick={() => setShowHealth(true)}
        >
          Open Apple Health
        </button>
      </section>

      <section className="card pref-card" aria-label="First-meal walkthrough">
        <p className="pref-title">First-meal walkthrough</p>
        <p className="pref-sub">Open the walkthrough. Your diary and any draft are kept.</p>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="open-first-meal-walkthrough"
          onClick={() => firstMeal.replay()}
        >
          Open walkthrough
        </button>
      </section>

      <section className="card info-card info-card-soft" aria-label="Reference and privacy">
        <p className="strong">General FDA Daily Values</p>
        <p className="card-body">
          A shared reference for adults, not a personalized nutrition prescription.
        </p>
        <p className="card-body">Your diary stays in this browser. No account is needed for the prototype.</p>
      </section>

      <section className="card info-card" aria-label="Account and sync">
        <p className="strong">Account &amp; sync</p>
        <p className="card-body">Manage sign-in, data export and deletion.</p>
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "account" })}>
          Open account
        </Button>
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "signin" })}>
          Sign in
        </Button>
      </section>

      {/* v5 entry card: placed after Account & sync (design: entry.md). */}
      <ReminderEntryCard />

      <Button onClick={save}>Save preferences</Button>

      <section className="card info-card" aria-label="Sample diary">
        <p className="strong">Try it with sample data</p>
        <p className="card-body">
          Load a few sample entries to see how the diary, nutrients and suggestions work. Sample entries are
          clearly marked and can be cleared at any time.
        </p>
        <div className="demo-actions">
          <Button onClick={loadDemo}>Load sample diary</Button>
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
