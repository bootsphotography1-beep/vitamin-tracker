import { useAppState } from "../state/AppStateContext";
import { useVerificationChip } from "../lib/foodVerification/status";
import { VerificationChip } from "./VerificationChip";

/** The status chip inside a custom food row. Static: the row is the button.
 *  Nothing renders for quick-macro entries or for foods never queued. */
export function CustomFoodRowChip({ foodId }: { foodId: string }) {
  const { state } = useAppState();
  const chip = useVerificationChip(state.customFoods.find((food) => food.id === foodId));
  return chip ? <VerificationChip state={chip} /> : null;
}
