import { usePremiumOptional } from "../state/PremiumContext";
import { mealPhotosEnabled } from "./mikeFeatures";

/** Meal photos are for Mike Pro and founding members (Fin, 2027-01-01). Everyone else sees no camera
 *  entry at all. Barcode and nutrition labels stay free. The server checks the same entitlement. */
export function usePhotoLogging(): boolean {
  return Boolean(usePremiumOptional()?.isPremium) && mealPhotosEnabled();
}
