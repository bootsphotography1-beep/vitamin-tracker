import { useState } from "react";
import type { FormRow } from "../lib/customFoodForm";
import { basisLocked, editLabelValue, editServing, labelDefaults, labelEntry, labelRow, labelValues, usesAvailableCarbs } from "../lib/labelEntry";
import type { CustomFoodDraft } from "../lib/labelOcr";
import { deviceLabelRegion, isLabelRegion, preferredLabelRegion, rememberLabelRegion } from "../lib/labelRegion";
import { MikeSelect } from "./ui/MikeSelect";
import "../styles/label-entry.css";

const STANDARDS = [
  { value: "US", label: "US · FDA" },
  { value: "CA", label: "Canada · CFIA" },
  { value: "EU", label: "UK / EU" },
  { value: "AU", label: "Australia / NZ · NIP" },
  { value: "auto", label: "Use device region" },
];

/** Both mobile forms keep a canonical draft so save, validation, preview and Edit all agree. */
export function useLabelEntry(draft: CustomFoodDraft, mobile: boolean, update: (patch: Partial<CustomFoodDraft>) => void) {
  const [fallback] = useState(() => mobile ? preferredLabelRegion() : "US" as const);
  // Keep the user's unfinished decimal (including a trailing separator) until blur.
  const [typing, setTyping] = useState<{ id: string; raw: string }>();
  const entry = labelEntry(draft, fallback);
  const available = mobile && usesAvailableCarbs(entry.labelRegion);
  const per100 = mobile && entry.labelBasis === "100";
  const hundred = draft.servingUnitId === "ml" ? "100 ml" : "100 g";
  const basis = per100 ? `per ${hundred}` : "per serving";
  const values = mobile ? labelValues(draft, entry) : draft.values;
  const locked = basisLocked(draft);
  const change = (next: Partial<typeof entry>) => {
    setTyping(undefined);
    update({ ...entry, ...next });
  };
  const controls = mobile ? (
    <section className="label-entry" aria-label="Nutrition label">
      <label htmlFor="food-label-region">Label standard</label>
      <MikeSelect id="food-label-region" ariaLabel="Label standard" value={entry.labelRegion} options={STANDARDS}
        onChange={(value) => {
          const region = isLabelRegion(value) ? value : null;
          rememberLabelRegion(region);
          change(labelDefaults({ ...draft, ...entry }, region ?? deviceLabelRegion()));
        }} />
      <div className="label-entry-units">
        <MikeSelect id="food-label-basis" ariaLabel="Nutrition amounts" compact value={entry.labelBasis} disabled={locked}
          options={[{ value: "serving", label: "Per serving" }, { value: "100", label: `Per ${hundred}` }]}
          onChange={(value) => change({ labelBasis: value === "100" ? "100" : "serving" })} />
        <MikeSelect id="food-label-energy" ariaLabel="Energy unit" compact value={entry.labelEnergy}
          options={[{ value: "kcal", label: "kcal" }, { value: "kJ", label: "kJ" }]}
          onChange={(value) => change({ labelEnergy: value === "kJ" ? "kJ" : "kcal" })} />
      </div>
      <div aria-live="polite">
        <p key={entry.labelRegion}>
          {available ? "Enter carbs without fibre. Add fibre on its own line."
            : entry.labelRegion === "CA" ? "Enter total carbohydrates (glucides), including fibre."
            : "Enter total carbs, including fiber."}
        </p>
        {locked && <p>Enter the serving amount to switch columns.</p>}
      </div>
    </section>
  ) : null;
  return {
    controls, basis, available, values,
    energyUnit: mobile ? entry.labelEnergy : "kcal",
    region: mobile ? entry.labelRegion : draft.labelRegion,
    row: (row: FormRow) => mobile ? labelRow(row, entry) : row,
    input: (id: string) => ({
      value: typing?.id === id ? typing.raw : values[id] ?? "",
      onBlur: mobile ? () => setTyping(undefined) : undefined,
    }),
    setValue(id: string, raw: string) {
      if (mobile) {
        setTyping({ id, raw });
        update({ ...entry, values: editLabelValue(draft, entry, id, raw) });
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
