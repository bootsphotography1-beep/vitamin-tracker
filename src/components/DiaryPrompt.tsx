import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useMealContext } from "../lib/useMealContext";
import { ThemedIcon } from "./ui/ThemedIcon";

/** The diary's meal prompt.
 *
 *  The prompt states what the diary suggests logging right now. It never
 *  records anything, never hides the existing nutrient detail and never
 *  blocks logging. A neutral context says so plainly. */
export function DiaryPrompt() {
  const { dispatch } = useAppState();
  const ctx = useMealContext();

  return (
    <section className="card prompt-card" aria-label="Meal suggestion">
      <p className="prompt-title">{ctx.heading}</p>
      <p className="prompt-body">{ctx.body}</p>
      <p className="prompt-foot">
        {ctx.basis === "manual" ? (
          <span>{ctx.footer}</span>
        ) : (
          <>
            <span>{ctx.footer.split(" · ")[0]}</span>{" · "}
            <button
              type="button"
              className="text-link"
              onClick={() => dispatch({ type: "navigate", view: "rhythm" })}
            >
              Change
            </button>
          </>
        )}
      </p>
      {ctx.basis === "local" && (
        <p className="prompt-hint">
          <ThemedIcon light="/design-assets/v4/4a5fd.svg" dark="/design-assets/v4/13112.svg" width={16} height={16} />
          <span>Set your meal times to get prompts that match your day.</span>
        </p>
      )}
    </section>
  );
}

/** The meal context the diary's dominant action uses. */
export function useDiaryActionLabel(): string {
  const ctx = useMealContext();
  return useMemo(() => ctx.actionLabel, [ctx.actionLabel]);
}
