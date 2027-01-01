import { BottomNav } from "../../src/components/AppShell";
import { AddFoodSheet } from "../../src/components/AddFoodSheet";
import { QuickAddProvider } from "../../src/components/QuickAddContext";
import { useAppState } from "../../src/state/AppStateContext";

/** The phone dock and the sheet now share one quick-add session. */
export function LoggingDock() {
  const { state } = useAppState();
  return <QuickAddProvider>
    <AddFoodSheet open={state.search.open || state.customOpen || !!state.portion} />
    <BottomNav />
  </QuickAddProvider>;
}
