import { useEffect, useRef, useState } from "react";
import { t, useT } from "../i18n";
import type { DiaryEntry } from "../lib/storage";
import type { MealSlot } from "../lib/nutrition";
import { haptic } from "../lib/haptics";
import { useAppState } from "../state/AppStateContext";
import { useShadowFoods, type ShadowFood } from "../state/useShadowFoods";
import { Icon } from "./ui/Icon";
import "../styles/shadow-foods.css";

/* Blood Buddy shadow foods (design: Blood Buddy Figma "v3 · Open + glass", frames 16:362 / 16:444).
 * A suggestion only names a food — never a serving size (owner rule). "+" opens Mike's normal search for that meal,
 * prefilled; the user picks the portion as usual. Once a matching food is logged to that meal while that search is
 * open (or as it closes) the shadow is marked added and disappears. "×" dismisses it. Guests see nothing (the hook
 * returns empty lists and makes no requests). Failures stay on the row with a short message; nothing is swallowed. */

/** "Instead of chicken breast" → "instead of chicken breast"; empty when there is no reason. */
function reasonLine(food: ShadowFood): string {
  if (food.reason?.trim()) {
    const reason = food.reason.trim();
    return t("Blood Buddy · {reason}", { reason: `${reason.charAt(0).toLowerCase()}${reason.slice(1)}` });
  }
  if (food.replacesFoodName) {
    return t("Blood Buddy · instead of {food}", { food: food.replacesFoodName });
  }
  return t("Suggested by Blood Buddy");
}

/** True when a newly logged entry is the suggested food: every meaningful word of the suggestion's search term appears
 *  in the entry name ("Chicken breast, roasted" matches "chicken breast"; "Turkey breast" does not match "ground turkey"). */
export function matchesSuggestion(entryName: string, food: Pick<ShadowFood, "searchTerm" | "foodName">): boolean {
  const name = entryName.toLowerCase();
  const words = (food.searchTerm || food.foodName).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  return words.length > 0 && words.every((w) => name.includes(w));
}

interface Pending {
  id: string;
  food: ShadowFood;
  before: Set<string>;
}

/** Watches the meal's entries after "+" and marks the suggestion added when the matching food appears. The pending add
 *  is cleared when the search sheet closes, so a later, unrelated log can never mark the row added (#10). */
function useAddFlow(entries: DiaryEntry[], markAdded: (id: string) => Promise<void>, onError: (id: string) => void, announce: (msg: string) => void) {
  const t = useT();
  const pending = useRef<Pending | null>(null);
  const { state } = useAppState();
  const searchOpen = Boolean((state as { search?: { open?: boolean } }).search?.open);
  const wasOpen = useRef(searchOpen);

  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    const added = entries.filter((e) => !p.before.has(e.id));
    if (added.some((e) => matchesSuggestion(e.name, p.food))) {
      pending.current = null;
      markAdded(p.id).then(
        () => announce(t("{food} added", { food: p.food.foodName })),
        () => onError(p.id),
      );
    }
  }, [entries, markAdded, onError, announce, t]);

  useEffect(() => {
    // Search just closed: give the entries effect this render to match, then drop the pending add.
    if (wasOpen.current && !searchOpen) {
      const p = pending.current;
      queueMicrotask(() => {
        if (pending.current === p) pending.current = null;
      });
    }
    wasOpen.current = searchOpen;
  }, [searchOpen]);

  return pending;
}

/** Polite live region + failure map shared by a list of shadow rows (#9, #13). */
function useRowFeedback() {
  const t = useT();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const announce = (msg: string) => setMessage(msg);
  const fail = (id: string) => {
    setFailed((prev) => new Set(prev).add(id));
    setMessage(t("Couldn’t update that suggestion. Try again."));
  };
  const clear = (id: string) =>
    setFailed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  return { message, failed, announce, fail, clear };
}

function ShadowRow({
  food,
  mealLabel,
  failed,
  onAdd,
  onDismiss,
}: {
  food: ShadowFood;
  mealLabel?: string;
  failed: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  return (
    <li className={`mike-shadow-row${failed ? " is-failed" : ""}`} data-testid={`shadow-food-${food.id}`}>
      <div className="mike-shadow-copy">
        <span className="mike-shadow-name">{food.foodName}</span>
        <span className="mike-shadow-reason">{reasonLine(food)}</span>
        {failed ? (
          <span className="mike-shadow-error" role="status">
            {t("Couldn’t update — try again")}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        className="mike-shadow-dismiss mike-icon-button"
        aria-label={t("Dismiss suggestion: {food}", { food: food.foodName })}
        onClick={() => {
          haptic("light");
          onDismiss();
        }}
      >
        <Icon name="close" size={16} />
      </button>
      <button
        type="button"
        className="mike-shadow-add mike-icon-button"
        aria-label={mealLabel ? t("Add {food} to {meal}", { food: food.foodName, meal: mealLabel }) : t("Add {food}", { food: food.foodName })}
        onClick={() => {
          haptic("light");
          onAdd();
        }}
      >
        <Icon name="plus" size={16} />
      </button>
    </li>
  );
}

/** Moves focus to the meal's own "Add food" button when a shadow row disappears, so keyboard and VoiceOver users are
 *  not dropped to the top of the page (#13). */
function focusMealAdd(from: HTMLElement | null) {
  const section = from?.closest("section");
  const target = section?.querySelector<HTMLButtonElement>(".mike-meal-add") ?? null;
  target?.focus();
}

function ShadowList({
  items,
  label,
  mealLabel,
  entries,
  openSearch,
  markAdded,
  dismiss,
}: {
  items: ShadowFood[];
  label: string;
  mealLabel?: string;
  entries: DiaryEntry[];
  openSearch: (food: ShadowFood) => void;
  markAdded: (id: string) => Promise<void>;
  dismiss: (id: string) => Promise<void>;
}) {
  const t = useT();
  const listRef = useRef<HTMLUListElement>(null);
  const feedback = useRowFeedback();
  const pending = useAddFlow(entries, markAdded, feedback.fail, feedback.announce);

  return (
    <>
      <ul className="mike-shadow-list" aria-label={label} ref={listRef}>
        {items.map((food) => (
          <ShadowRow
            key={food.id}
            food={food}
            mealLabel={mealLabel}
            failed={feedback.failed.has(food.id)}
            onDismiss={() => {
              feedback.clear(food.id);
              const anchor = listRef.current;
              dismiss(food.id).then(
                () => {
                  feedback.announce(t("{food} dismissed", { food: food.foodName }));
                  focusMealAdd(anchor);
                },
                () => feedback.fail(food.id),
              );
            }}
            onAdd={() => {
              feedback.clear(food.id);
              pending.current = { id: food.id, food, before: new Set(entries.map((e) => e.id)) };
              openSearch(food);
            }}
          />
        ))}
      </ul>
      <span className="sr-only" aria-live="polite">
        {feedback.message}
      </span>
    </>
  );
}

/** Pending shadow foods for one meal card. Renders nothing when there are none. */
export function ShadowFoodRows({
  meal,
  mealLabel,
  date,
  entries,
}: {
  meal: MealSlot;
  mealLabel: string;
  date: string;
  entries: DiaryEntry[];
}) {
  const t = useT();
  const shadow = useShadowFoods(date);
  const { dispatch } = useAppState();
  const items = shadow.byMeal[meal] ?? [];
  if (items.length === 0) return null;
  return (
    <ShadowList
      items={items}
      label={t("Suggested by Blood Buddy for {meal}", { meal: mealLabel })}
      mealLabel={mealLabel}
      entries={entries}
      markAdded={shadow.markAdded}
      dismiss={shadow.dismiss}
      openSearch={(food) => {
        dispatch({ type: "openSearch", meal });
        dispatch({ type: "setSearchQuery", query: food.searchTerm || food.foodName });
      }}
    />
  );
}

/** Suggestions that name no meal: a "Suggested" group after the meals. */
export function ShadowFoodsUnassigned({ date, entries }: { date: string; entries: DiaryEntry[] }) {
  const t = useT();
  const shadow = useShadowFoods(date);
  const { dispatch } = useAppState();
  if (shadow.unassigned.length === 0) return null;
  return (
    <section className="mike-meal mike-shadow-unassigned" aria-label={t("Suggested by Blood Buddy")}>
      <div className="mike-meal-head">
        <span className="mike-meal-name">
          <span className="mike-meal-title">{t("Suggested")}</span>
        </span>
      </div>
      <ShadowList
        items={shadow.unassigned}
        label={t("Suggested by Blood Buddy")}
        entries={entries}
        markAdded={shadow.markAdded}
        dismiss={shadow.dismiss}
        openSearch={(food) => {
          dispatch({ type: "openSearch" });
          dispatch({ type: "setSearchQuery", query: food.searchTerm || food.foodName });
        }}
      />
    </section>
  );
}
