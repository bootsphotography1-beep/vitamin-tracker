import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";

const GUIDES: { id: string; label: string; color: string; text: string; url: string }[] = [
  { id: "calcium", label: "Calcium", color: "blue", text: "Calcium is a mineral that helps build and maintain bones. Food sources include dairy, fortified foods, and leafy greens.", url: "https://ods.od.nih.gov/factsheets/Calcium-Consumer/" },
  { id: "iron", label: "Iron", color: "terracotta", text: "Iron helps carry oxygen in the blood. Food sources include meat, beans, lentils, and fortified cereals.", url: "https://ods.od.nih.gov/factsheets/Iron-Consumer/" },
  { id: "vitaminC", label: "Vitamin C", color: "amber", text: "Vitamin C supports the immune system and helps absorb iron. Found in citrus, peppers, and strawberries.", url: "https://ods.od.nih.gov/factsheets/VitaminC-Consumer/" },
  { id: "magnesium", label: "Magnesium", color: "teal", text: "Magnesium supports muscle and nerve function. Found in nuts, seeds, whole grains, and leafy greens.", url: "https://ods.od.nih.gov/factsheets/Magnesium-Consumer/" },
  { id: "vitaminB12", label: "Vitamin B12", color: "plum", text: "Vitamin B12 helps keep nerves and blood cells healthy. Found mainly in animal foods and fortified products.", url: "https://ods.od.nih.gov/factsheets/VitaminB12-Consumer/" },
  { id: "vitaminD", label: "Vitamin D", color: "gold", text: "Vitamin D helps the body absorb calcium. Sources include sunlight, fatty fish, and fortified foods.", url: "https://ods.od.nih.gov/factsheets/VitaminD-Consumer/" },
  { id: "folate", label: "Folate", color: "olive", text: "Folate supports cell growth and is important during pregnancy. Found in leafy greens, beans, and fortified grains.", url: "https://ods.od.nih.gov/factsheets/Folate-Consumer/" },
];

export function EducationScreen() {
  const { dispatch } = useAppState();
  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Vitamin guide</h1>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>
          Back
        </button>
      </div>
      <p className="screen-sub">General education about nutrients and food sources. Not medical advice.</p>

      {GUIDES.map((g) => (
        <section
          key={g.id}
          className="card"
          style={{ background: `var(--color-${g.color}Soft)` }}
        >
          <p className="strong" style={{ color: `var(--color-${g.color})` }}>{g.label}</p>
          <p className="card-body">{g.text}</p>
          <a href={g.url} target="_blank" rel="noopener noreferrer" className="text-link">
            Read the NIH fact sheet
          </a>
        </section>
      ))}

      <section className="card info-card info-card-soft">
        <p className="strong">Food first</p>
        <p className="card-body">
          A food diary describes what you ate on logged days. It cannot diagnose a deficiency or measure your body’s nutrient status. Use these notes as general background, then ask a clinician or registered dietitian for personal guidance.
        </p>
      </section>

      <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>
        Back to Eat better
      </Button>
    </>
  );
}