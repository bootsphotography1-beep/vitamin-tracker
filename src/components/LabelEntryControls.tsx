import { useState } from "react";
import { msg, useT } from "../i18n";
import type { FormRow } from "../lib/customFoodForm";
import { basisLocked, editLabelValue, editServing, labelDefaults, labelEntry, labelRow, labelValues, usesAvailableCarbs } from "../lib/labelEntry";
import type { CustomFoodDraft } from "../lib/labelOcr";
import { appLabelRegion, isLabelRegion, preferredLabelRegion, rememberLabelRegion } from "../lib/labelRegion";
import { MikeSelect } from "./ui/MikeSelect";
import "../styles/label-entry.css";

const STANDARDS = [
  { value: "US", label: msg("US · FDA") },
  { value: "CA", label: msg("Canada · CFIA") },
  { value: "EU", label: msg("UK / EU") },
  { value: "AU", label: msg("Australia / NZ · NIP") },
  { value: "auto", label: msg("Use app region") },
];

/** Both mobile forms keep a canonical draft so save, validation, preview and Edit all agree. */
export function useLabelEntry(draft: CustomFoodDraft, mobile: boolean, update: (patch: Partial<CustomFoodDraft>) => void) {
  const t = useT();
  const [fallback] = useState(() => mobile ? preferredLabelRegion() : "US" as const);
  // Keep the user's unfinished decimal (including a trailing separator) until blur.
  const [typing, setTyping] = useState<{ id: string; raw: string }>();
  const entry = labelEntry(draft, fallback);
  const available = mobile && usesAvailableCarbs(entry.labelRegion);
  const per100 = mobile && entry.labelBasis === "100";
  const hundred = draft.servingUnitId === "ml" ? "100 ml" : "100 g";
  /** The column the amounts are typed in, as a phrase ("per serving", "per 100 g"). */
  const basis = per100 ? t("per {amount}", { amount: hundred }) : t("per serving");
  /** Accessible name for one amount field: a whole message per column, so translators can reorder it. */
  const fieldLabel = (name: string, unit?: string) => per100
    ? unit ? t("{label} per {amount} ({unit})", { label: name, amount: hundred, unit }) : t("{label} per {amount}", { label: name, amount: hundred })
    : unit ? t("{label} per serving ({unit})", { label: name, unit }) : t("{label} per serving", { label: name });
  const values = mobile ? labelValues(draft, entry) : draft.values;
  const locked = basisLocked(draft);
  const change = (next: Partial<typeof entry>) => {
    setTyping(undefined);
    update({ ...entry, ...next });
  };
  const controls = mobile ? (
    <section className="label-entry" aria-label={t("Nutrition label")}>
      <label htmlFor="food-label-region">{t("Label standard")}</label>
      <MikeSelect id="food-label-region" ariaLabel={t("Label standard")} value={entry.labelRegion}
        options={STANDARDS.map((option) => ({ value: option.value, label: t(option.label) }))}
        onChange={(value) => {
          const region = isLabelRegion(value) ? value : null;
          rememberLabelRegion(region);
          change(labelDefaults({ ...draft, ...entry }, region ?? appLabelRegion()));
        }} />
      <div className="label-entry-units">
        <MikeSelect id="food-label-basis" ariaLabel={t("Nutrition amounts")} compact value={entry.labelBasis} disabled={locked}
          options={[{ value: "serving", label: t("Per serving") }, { value: "100", label: t("Per {amount}", { amount: hundred }) }]}
          onChange={(value) => change({ labelBasis: value === "100" ? "100" : "serving" })} />
        <MikeSelect id="food-label-energy" ariaLabel={t("Energy unit")} compact value={entry.labelEnergy}
          options={[{ value: "kcal", label: "kcal" }, { value: "kJ", label: "kJ" }]}
          onChange={(value) => change({ labelEnergy: value === "kJ" ? "kJ" : "kcal" })} />
      </div>
      <div aria-live="polite">
        <p key={entry.labelRegion}>
          {available ? t("Enter carbs without fibre. Add fibre on its own line.")
            : entry.labelRegion === "CA" ? t("Enter total carbohydrates (glucides), including fibre.")
            : t("Enter total carbs, including fiber.")}
        </p>
        {locked && <p>{t("Enter the serving amount to switch columns.")}</p>}
      </div>
    </section>
  ) : null;
  return {
    controls, basis, per100, hundred, fieldLabel, available, values,
    energyUnit: mobile ? entry.labelEnergy : "kcal",
    region: mobile ? entry.labelRegion : draft.labelRegion,
    row: (row: FormRow) => mobile ? labelRow(row, entry) : row,
    input: (id: string) => ({
      value: typing?.id === id ? typing.raw : values[id] ?? "",
      onBlur: mobile ? () => setTyping(undefined) : undefined,
    }),
    setValue(id: string, raw: string, extra?: Partial<CustomFoodDraft>) {
      if (mobile) {
        setTyping({ id, raw });
        update({ ...entry, ...extra, values: editLabelValue(draft, entry, id, raw) });
      } else {
        const next = { ...draft.values };
        if (raw === "") delete next[id];
        else next[id] = raw;
        update({ values: next });
      }
    },
    setServing(patch: Pick<Partial<CustomFoodDraft>, "servingGrams" | "servingUnitId">) {
      if (!mobile) return update(patch);
      setTyping(undefined);
      const normalized = patch.servingGrams === undefined ? patch : { servingGrams: patch.servingGrams.replace(",", ".") };
      update({ ...entry, ...editServing(draft, entry, normalized) });
    },
  };
}
