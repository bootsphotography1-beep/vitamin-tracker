import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_MIKE_APPEARANCE,
  MIKE_THEMES,
  loadState,
  saveState,
  applyMikeThemeToDocument,
  type MikeCustomizationState,
  type MikeThemeId,
} from "../lib/mikeCustomization";

interface MikeCustomizationApi {
  state: MikeCustomizationState;
  customizeOnboarding(themeId: MikeThemeId): void;
  markJourneySeen(): void;
}

const MikeCustomizationContext = createContext<MikeCustomizationApi | null>(null);

export function MikeCustomizationProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(loadState);
  const latest = useRef(state);
  useLayoutEffect(() => {
    if (state.onboardingCustomized) applyMikeThemeToDocument(state.appearance.themeId);
  }, [state.onboardingCustomized, state.appearance.themeId]);
  const update = useCallback((transform: (previous: MikeCustomizationState) => MikeCustomizationState) => {
    const next = transform(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    if (next.onboardingCustomized) applyMikeThemeToDocument(next.appearance.themeId);
    saveState(next);
    setState(next);
  }, []);

  const value = useMemo<MikeCustomizationApi>(() => ({
    state,
    customizeOnboarding: (themeId) => {
      if (!MIKE_THEMES.some((theme) => theme.id === themeId)) return;
      update((previous) => ({
        ...previous,
        appearance: { ...previous.appearance, themeId },
        onboardingCustomized: true,
      }));
    },
    markJourneySeen: () => update((previous) => previous.journeySeen ? previous : { ...previous, journeySeen: true }),
  }), [state, update]);

  return <MikeCustomizationContext.Provider value={value}>{children}</MikeCustomizationContext.Provider>;
}

export function useMikeCustomizationOptional() {
  return useContext(MikeCustomizationContext);
}

export function useMikeAppearanceOptional() {
  return useMikeCustomizationOptional()?.state.appearance ?? DEFAULT_MIKE_APPEARANCE;
}
