import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { readMeal, validGrams } from "../../lib/localMeal";
import { useAppState } from "../../state/AppStateContext";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { NoteDictation } from "../train/NoteDictation";
import { transitionOnboarding } from "./transitionOnboarding";

/** Use the same parser as Today, but stage the matches for review in the
 * first meal. Only the ordinary Save meal action can write diary entries. */
export function FirstMealQuickLog({ api, onAdded }: { api: FirstMealApi; onAdded: () => void }) {
  const t = useT();
  const { state } = useAppState();
  const [note, setNote] = useState("");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  async function review() {
    if (busy || listening || !note.trim()) return;
    setBusy(true);
    setError("");
    try {
      const meal = await readMeal(note.trim(), state.customFoods);
      if (!live.current) return;
      if (!input.current?.isConnected || input.current.closest("[inert]")) {
        setBusy(false);
        return;
      }
      const items = meal.items.filter(item => item.selected);
      if (!items.length || items.some(item => !validGrams(item.grams))) {
        setError(t("Include the amount for each food, then try again."));
        setBusy(false);
        return;
      }
      transitionOnboarding("forward", () => {
        // Keep Review disabled until the snapshot has actually committed.
        if (!live.current) return;
        setBusy(false);
        if (!input.current?.isConnected || input.current.closest("[inert]")) return;
        const result = api.addFoods(items.map(({ food, grams }) => ({
          grams: Number(grams),
          food: { foodId: food.id, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } },
        })));
        if (result.ok) onAdded();
        else setError(result.error ?? t("Couldn’t add these foods. Please try again."));
      }, "food");
    } catch (err) {
      if (!live.current) return;
      setError(err instanceof Error ? err.message : t("Try a food and amount, like one banana."));
      setBusy(false);
    }
  }

  return <div className="fm-quick-editor">
    <div>
      <textarea ref={input} rows={3} aria-label={t("What you ate")} value={note}
        placeholder={t("For example, 2 eggs and a banana")} maxLength={500}
        readOnly={listening} disabled={busy} onChange={event => setNote(event.target.value)} />
      <NoteDictation text={note} onText={setNote} onListening={setListening} onError={setError} disabled={busy} />
    </div>
    {error && <p role="alert" className="fm-error">{error}</p>}
    <button type="button" className="mike-button mike-button-full" disabled={busy || listening || !note.trim()}
      onClick={() => void review()}>{listening ? t("Listening…") : busy ? t("Checking foods…") : t("Review foods")}</button>
  </div>;
}
