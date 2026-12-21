import { useAppState } from "../state/AppStateContext";
import { msg, useT } from "../i18n";
import { Button } from "./ui/Button";

const GUIDES: { id: string; label: string; color: string; text: string; url: string }[] = [
  { id: "calcium", label: msg("Calcium"), color: "blue", text: msg("Calcium is a mineral that helps build and maintain bones. Food sources include dairy, fortified foods, and leafy greens."), url: "https://ods.od.nih.gov/factsheets/Calcium-Consumer/" },
  { id: "iron", label: msg("Iron"), color: "terracotta", text: msg("Iron helps carry oxygen in the blood. Food sources include meat, beans, lentils, and fortified cereals."), url: "https://ods.od.nih.gov/factsheets/Iron-Consumer/" },
  { id: "vitaminC", label: msg("Vitamin C"), color: "amber", text: msg("Vitamin C supports the immune system and helps absorb iron. Found in citrus, peppers, and strawberries."), url: "https://ods.od.nih.gov/factsheets/VitaminC-Consumer/" },
  { id: "magnesium", label: msg("Magnesium"), color: "teal", text: msg("Magnesium supports muscle and nerve function. Found in nuts, seeds, whole grains, and leafy greens."), url: "https://ods.od.nih.gov/factsheets/Magnesium-Consumer/" },
  { id: "vitaminB12", label: msg("Vitamin B12"), color: "plum", text: msg("Vitamin B12 helps keep nerves and blood cells healthy. Found mainly in animal foods and fortified products."), url: "https://ods.od.nih.gov/factsheets/VitaminB12-Consumer/" },
  { id: "vitaminD", label: msg("Vitamin D"), color: "gold", text: msg("Vitamin D helps the body absorb calcium. Sources include sunlight, fatty fish, and fortified foods."), url: "https://ods.od.nih.gov/factsheets/VitaminD-Consumer/" },
  { id: "folate", label: msg("Folate"), color: "olive", text: msg("Folate supports cell growth and is important during pregnancy. Found in leafy greens, beans, and fortified grains."), url: "https://ods.od.nih.gov/factsheets/Folate-Consumer/" },
];

export function EducationScreen() {
  const t = useT();
  const { dispatch } = useAppState();
  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>{t("Vitamin guide")}</h1>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>
          {t("Back")}
        </button>
      </div>
      <p className="screen-sub">{t("General education about nutrients and food sources. Not medical advice.")}</p>

      {GUIDES.map((g) => (
        <section
          key={g.id}
          className="card"
          style={{ background: `var(--color-${g.color}Soft)` }}
        >
          <p className="strong" style={{ color: `var(--color-${g.color})` }}>{t(g.label)}</p>
          <p className="card-body">{t(g.text)}</p>
          <a href={g.url} target="_blank" rel="noopener noreferrer" className="text-link">
            {t("Read the NIH fact sheet")}
          </a>
        </section>
      ))}

      <section className="card info-card info-card-soft">
        <p className="strong">{t("Food first")}</p>
        <p className="card-body">
          {t("A food log shows what you ate on logged days. It cannot diagnose a deficiency or measure your body’s nutrient levels. Use these notes as general background, then ask a doctor or dietitian for personal guidance.")}
        </p>
      </section>

      <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>
        {t("Back to Eat better")}
      </Button>
    </>
  );
}