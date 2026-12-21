import { useEffect, useState } from "react";
import type { CustomFood } from "../storage";
import { FOOD_VERIFY_CHANGED_EVENT, FOOD_VERIFY_STORAGE_KEY, readFoodVerifyEnabled } from "./config";
import { getVerificationStatus, MAX_PENDING_AGE_MS, type VerificationStatusRecord } from "./outbox";
import { msg, t } from "../../i18n";

/** The three states a person can see. Everything else shows no chip. */
export type VerificationChipState = "checking" | "verified" | "only_for_you";

/**
 * Maps the stored outbox status to a chip (Final copy, Fin 4:58 PM):
 * - pending / error_retry: Checking (the retry is Mike's job, not a failure to show)
 * - verified / already_in_catalog: Verified
 * - local_only: Only for you
 * - not_eligible or no record (quick macros, opted out, never queued): no chip,
 *   because the explainers would claim a match result that never happened.
 * Quick-macro entries never get a chip.
 */
export function chipStateFor(
  food: Pick<CustomFood, "quickMacro"> & { shareOptOut?: boolean; gtinUpc?: string },
  record: Pick<VerificationStatusRecord, "status"> & { updatedAt?: number } | null | undefined,
  now: number = Date.now(),
): VerificationChipState | null {
  if (food.quickMacro || !record) return null;
  if (food.shareOptOut === true && !food.gtinUpc) return null;
  switch (record.status) {
    case "pending":
    case "error_retry":
      if (typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt) && now - record.updatedAt >= MAX_PENDING_AGE_MS) {
        return "only_for_you";
      }
      return "checking";
    case "verified":
    case "already_in_catalog":
      return "verified";
    case "local_only":
      return "only_for_you";
    default:
      return null;
  }
}

export const CHIP_LABEL: Record<VerificationChipState, string> = {
  get checking() { return t("Checking"); },
  get verified() { return t("Verified"); },
  get only_for_you() { return t("Only for you"); },
};

/** One-line explanations shown under the chip on the food detail. */
export const CHIP_ONE_LINE: Record<VerificationChipState, string> = {
  get checking() { return t("Mike is comparing this food with public food databases. You can still log and edit it."); },
  get verified() {
    return t("Found in a public food database and added to Mike’s food database. You can still log and edit it.");
  },
  get only_for_you() {
    return t("We couldn’t match this food to a public database, so it isn’t shared and stays only for you. You can still log and edit it.");
  },
};

export interface ExplainerCopy {
  headline: string;
  bullets: readonly string[];
}

/** Bottom-sheet copy. "Checking" has no sheet: it is a passing state. */
export const EXPLAINERS: Record<Exclude<VerificationChipState, "checking">, ExplainerCopy> = {
  verified: {
    get headline() { return t("What does Verified mean?"); },
    get bullets() {
      return [
        t("We found this food in a public food database."),
        t("Mike’s shared copy uses the product’s official numbers, not the ones you typed."),
        t("Your own food stays as you saved it."),
      ];
    },
  },
  only_for_you: {
    get headline() { return t("Why is this only for you?"); },
    get bullets() {
      return [
        t("We couldn’t match this food to a public database, so it isn’t shared."),
        t("Mike checks again later, and whenever you edit it."),
        t("It works as normal. It stays only for you, and you can log it and edit it any time."),
      ];
    },
  },
};

/** Create custom food screen (typed foods only, never the barcode flow). */
export const CREATE_NOTE = msg("This food goes through verification before it’s added to our public database.");
export const OPT_OUT_LABEL = msg("Don’t add to public database");

/** Privacy page excerpt: heading and the five short lines. */
export const PRIVACY_HEADING = msg("Checking custom foods");
export function privacyLines(providers: { usda: boolean; off: boolean }): readonly string[] {
  const compared =
    providers.off && providers.usda
      ? t("Mike compares the food with USDA FoodData Central and Open Food Facts.")
      : providers.off
        ? t("Mike compares the food with Open Food Facts.")
        : t("Mike compares the food with USDA FoodData Central.");
  return [
    t("Custom foods go through verification before they’re added to our public database."),
    compared,
    t("If it matches, Mike adds a copy built from the public source’s own data."),
    t("You can choose “{optOutLabel}” when you create a custom food.", { optOutLabel: t(OPT_OUT_LABEL) }),
    t("Barcode foods that aren’t already in our database are added after verification."),
  ];
}

function readKey(foodId: string): string {
  const record = getVerificationStatus(foodId);
  return record ? `${record.status}:${record.updatedAt}` : "";
}

/** Live chip state for one custom food. Re-reads when the outbox writes (this
 *  tab) or when another tab changes the stored statuses. */
export function useVerificationChip(food: Pick<CustomFood, "id" | "quickMacro" | "shareOptOut" | "gtinUpc"> | null | undefined): VerificationChipState | null {
  const id = food?.id ?? "";
  const quick = Boolean(food?.quickMacro);
  const shareOptOut = food?.shareOptOut;
  const gtinUpc = food?.gtinUpc;
  const [, setKey] = useState(() => (id ? readKey(id) : ""));
  useEffect(() => {
    if (!id) return;
    const refresh = () => setKey(readKey(id));
    refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === FOOD_VERIFY_STORAGE_KEY) refresh();
    };
    window.addEventListener(FOOD_VERIFY_CHANGED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(FOOD_VERIFY_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [id]);
  // Verification off: no chips anywhere (rows, food detail).
  if (!id || !readFoodVerifyEnabled()) return null;
  // Read on every render so the chip is right on first paint; the effect only
  // triggers the re-render when something changes.
  return chipStateFor({ quickMacro: quick, shareOptOut, gtinUpc }, getVerificationStatus(id));
}
