import { useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { setPendingPreferencesSubpage } from "../lib/gettingStartedModel";
import { CHIP_LABEL, CHIP_ONE_LINE, useVerificationChip } from "../lib/foodVerification/status";
import { datasetOf } from "../data/catalogAccess";
import type { Food } from "../data/foodTypes";
import { VerificationExplainerSheet } from "./VerificationChip";
import { useT } from "../i18n";

/** The quiet source line under the food name on the phone food detail: a small green check and plain text,
 *  no capsule and no fill. A database food reads "Verified · USDA SR"; the user's own food reads the same
 *  verification state the chip shows (Checking, Verified, Only for you) and still opens the same explainer.
 *  Verification copy is unchanged: this only changes how it is drawn. */
export function FoodSourceLine({ food, plain = false }: { food: Food; plain?: boolean }) {
  return food.custom ? <CustomSourceLine foodId={food.id} /> : <DatabaseSourceLine food={food} plain={plain} />;
}

function Check() {
  return (
    <svg className="v7-source-check" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
      <path d="m2.4 6.2 2.2 2.2 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Short database name: "USDA SR", "USDA Foundation", "USDA branded", "Open Food Facts". */
export function databaseName(food: Food): { label: string; verified: boolean } {
  if (food.sharedSource === "openfoodfacts" || food.dataset === "openfoodfacts") return { label: "Open Food Facts", verified: false };
  if (food.sharedSource === "usda") return { label: "USDA", verified: true };
  switch (datasetOf(food)) {
    case "branded": return { label: "USDA branded", verified: true };
    case "foundation": return { label: "USDA Foundation", verified: true };
    case "fndds": return { label: "USDA survey", verified: true };
    default: return { label: "USDA SR", verified: true };
  }
}

/** `plain` is the Inspicado food detail (Figma 288:5603): the check and the database name only ("USDA Foundation",
 *  "USDA Legacy" for SR, as search names it); "Verified" stays for screen readers. */
function DatabaseSourceLine({ food, plain }: { food: Food; plain: boolean }) {
  const t = useT();
  const { label, verified } = databaseName(food);
  const shown = plain && label === "USDA SR" ? "USDA Legacy" : label;
  return (
    <p className="v7-source-line" data-testid="portion-source-line">
      {verified ? <Check /> : null}
      {plain
        ? <span>{verified ? <span className="sr-only">{t("Verified · ")}</span> : null}{shown}</span>
        : <span>{verified ? t("Verified · {label}", { label }) : label}</span>}
    </p>
  );
}

function CustomSourceLine({ foodId }: { foodId: string }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const custom = state.customFoods.find((food) => food.id === foodId);
  const chip = useVerificationChip(custom);
  const [open, setOpen] = useState(false);
  if (!custom || !chip) return null;
  const explainable = chip !== "checking";
  const text = <><span>{t(CHIP_LABEL[chip])}</span><span className="sr-only"> {t(CHIP_ONE_LINE[chip])}</span></>;
  return (
    <>
      {explainable ? (
        <button type="button" className="v7-source-line v7-source-line-button" data-testid="portion-source-line" data-state={chip} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {chip === "verified" ? <Check /> : null}
          {text}
        </button>
      ) : (
        <p className="v7-source-line" data-testid="portion-source-line" data-state={chip}>{text}</p>
      )}
      {open && explainable ? (
        <VerificationExplainerSheet
          state={chip}
          onClose={() => setOpen(false)}
          onReadMore={() => {
            setOpen(false);
            setPendingPreferencesSubpage("privacy");
            dispatch({ type: "navigate", view: "preferences" });
          }}
        />
      ) : null}
    </>
  );
}
