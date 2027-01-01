import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useDismissOverlays } from "../lib/dismissOverlays";
import { getMealConfig, type MealId } from "../lib/diaryMeals";
import { addButtonMeal } from "../lib/logWhen";
import { todayKey } from "../lib/dates";
import { useAppState } from "../state/AppStateContext";
import { CustomMealSheet } from "./CustomMealSheet";

export type Variant = "A" | "B" | "C";
export type QuickAddRequest = {
  trigger: HTMLButtonElement;
  card: HTMLElement | null;
  meal: MealId;
  variant: Variant;
};

function variantAtOpen(): Variant {
  if (import.meta.env.DEV) {
    const value = new URLSearchParams(location.search).get("quickAdd");
    if (value === "B" || value === "C") return value;
  }
  return "A";
}

function useController() {
  const { state } = useAppState();
  const [request, setRequest] = useState<QuickAddRequest | null>(null);
  const [builder, setBuilder] = useState<{ meal: MealId; initialStep: "ingredients" | "quick" } | null>(null);
  const [preview, setPreview] = useState<Variant>();
  const origin = useRef<{ bounds: DOMRect; previous: HTMLElement; field: DOMRect; request: QuickAddRequest } | null>(null);
  const clear = () => { setRequest(null); setBuilder(null); };
  useDismissOverlays(Boolean(request || builder), clear);
  useEffect(clear, [state.view]);
  const show = (trigger: HTMLButtonElement, meal?: MealId) => {
    if (request?.trigger === trigger) return;
    trigger.focus({ preventScroll: true });
    setRequest({
      trigger, card: meal ? trigger.closest<HTMLElement>("[data-diary-meal]") : null,
      meal: addButtonMeal(getMealConfig(), meal), variant: preview ?? variantAtOpen(),
    });
  };
  return { show, request, setRequest, origin, builder, setBuilder, setPreview };
}

const QuickAddContext = createContext<ReturnType<typeof useController> | null>(null);
export const useQuickAdd = () => useContext(QuickAddContext);

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const controller = useController();
  const { state } = useAppState();
  return <QuickAddContext.Provider value={controller}>
    {children}
    {controller.builder && <CustomMealSheet open {...controller.builder} date={state.selectedDate ?? todayKey()}
      onClose={() => controller.setBuilder(null)} />}
  </QuickAddContext.Provider>;
}
