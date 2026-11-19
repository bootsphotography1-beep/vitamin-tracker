/** Reusable education for the micronutrient detail page.
 *
 *  One registry, one entry per micronutrient Mike knows. Every entry answers
 *  the same three questions in plain language and points at the public source
 *  the copy was checked against:
 *
 *    role        — what the nutrient does in the body.
 *    lowIntake   — what sustained inadequate intake can lead to, and how a
 *                  food log relates (or does not relate) to a diagnosis.
 *    foodSources — the foods people actually get it from.
 *
 *  Rules this file obeys, deliberately:
 *  - No supplement dose, no treatment claim, no product, no promise.
 *  - A food log measures INTAKE COVERAGE. It never measures blood
 *    concentration and never diagnoses a deficiency. Where a low blood
 *    value has causes other than diet, the copy says so instead of
 *    implying the diet caused it.
 *  - Where a deficiency syndrome is not established (chromium, fluoride),
 *    the copy says that plainly rather than inventing one.
 *  - Where the nutrient's main role is not nutritional (fluoride), the copy
 *    stays with the established role.
 *  - Micronutrients the bundled USDA SR Legacy release does not quantify
 *    (biotin, iodine, chloride, molybdenum, chromium) still have education;
 *    the page must not imply the app measured them.
 */
import type { NutrientId } from "./nutrients";

const ODS = "https://ods.od.nih.gov/factsheets";
/* NASEM / National Academies Dietary Reference Intake reports. Each link points
 * at the DRI volume that actually covers that nutrient, verified against the
 * report titles and DOIs:
 *  5776  (1997) Calcium, Phosphorus, Magnesium, Vitamin D and Fluoride
 *  6015  (1998) Thiamin, Riboflavin, Niacin, Vitamin B6, Folate, B12,
 *               Pantothenic Acid, Biotin and Choline
 *  9810  (2000) Vitamin C, Vitamin E, Selenium and Carotenoids
 *  10026 (2001) Vitamin A, Vitamin K, Chromium, Copper, Iodine, Iron,
 *               Manganese, Molybdenum, Nickel, Silicon, Vanadium and Zinc
 *  10925 (2005) Water, Potassium, Sodium, Chloride and Sulfate
 *  13050 (2011) Calcium and Vitamin D
 */
const NASEM_CA_P_MG_VD_F = "https://nap.nationalacademies.org/catalog/5776";
const NASEM_BVITAMINS = "https://nap.nationalacademies.org/catalog/6015";
const NASEM_ANTIOXIDANTS = "https://nap.nationalacademies.org/catalog/9810";
const NASEM_ELEMENTS = "https://nap.nationalacademies.org/catalog/10026";
const NASEM_ELECTROLYTES = "https://nap.nationalacademies.org/catalog/10925";
const NASEM_CALCIUM_D = "https://nap.nationalacademies.org/catalog/13050";
/** Health Canada DRI reference tables (elements and vitamins). */
const HC_ELEMENTS =
  "https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-elements-dietary-reference-intakes-tables-2005.html";
const HC_VITAMINS =
  "https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-vitamins-dietary-reference-intakes-tables-2005.html";
/** USDA FoodData Central — the catalogue this app's food values come from. */
const USDA_FDC = "https://fdc.nal.usda.gov/";

type MicronutrientId = Exclude<NutrientId, "energy" | "protein" | "totalFat" | "carbohydrates" | "fiber">;

interface NutrientEducation {
  role: string;
  lowIntake: string;
  foodSources: string;
  sources: { label: string; url: string }[];
}

export const MICRONUTRIENT_EDUCATION: Partial<Record<NutrientId, NutrientEducation>> = {
  // ── Vitamins (13) ────────────────────────────────────────────────────────
  vitaminA: {
    role: "Vitamin A helps you see in dim light. It also supports the immune system and keeps the skin and the linings of organs healthy.",
    lowIntake: "Sustained deficiency can cause night blindness and, in severe cases, damage the eyes.",
    foodSources: "Liver, eggs, dairy, carrots, sweet potatoes, and dark leafy greens.",
    sources: [
      { label: "NIH ODS · Vitamin A (health professional)", url: `${ODS}/VitaminA-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "USDA FoodData Central", url: USDA_FDC },
    ],
  },

  vitaminC: {
    role: "Vitamin C helps make collagen for skin, blood vessels, and wound healing. It also improves absorption of iron from plant foods.",
    lowIntake: "Severe deficiency can cause scurvy, with fatigue, bleeding gums, and slow wound healing.",
    foodSources: "Citrus fruit, peppers, strawberries, broccoli, and potatoes.",
    sources: [
      { label: "NIH ODS · Vitamin C (health professional)", url: `${ODS}/VitaminC-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins C, E and selenium (2000)", url: NASEM_ANTIOXIDANTS },
      { label: "USDA FoodData Central", url: USDA_FDC },
    ],
  },

  vitaminD: {
    role: "Vitamin D helps the gut absorb calcium and phosphorus. Together, these support strong bones and normal muscle function.",
    lowIntake: "Sustained deficiency can weaken bones. It can cause rickets in children and osteomalacia, or soft bones, in adults.",
    foodSources: "Fatty fish, egg yolks, and milk or plant drinks fortified with vitamin D.",
    sources: [
      { label: "NIH ODS · Vitamin D (health professional)", url: `${ODS}/VitaminD-HealthProfessional/` },
      { label: "NASEM DRI · Calcium and vitamin D (2011)", url: NASEM_CALCIUM_D },
      { label: "MedlinePlus · Vitamin D", url: "https://medlineplus.gov/ency/article/000418.htm" },
    ],
  },

  vitaminE: {
    role: "Vitamin E protects cell membranes from oxidative damage and supports immune function.",
    lowIntake: "Severe deficiency can cause nerve and muscle problems. It is rare in healthy people and more likely with conditions that impair fat absorption.",
    foodSources: "Sunflower seeds, almonds, hazelnuts, and vegetable oils.",
    sources: [
      { label: "NIH ODS · Vitamin E (health professional)", url: `${ODS}/VitaminE-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins C, E and selenium (2000)", url: NASEM_ANTIOXIDANTS },
      { label: "USDA FoodData Central", url: USDA_FDC },
    ],
  },

  vitaminK: {
    role: "Vitamin K helps activate proteins involved in blood clotting and bone metabolism.",
    lowIntake: "Severe deficiency can cause easy bruising and bleeding. In adults it is uncommon and can occur when fat absorption is impaired.",
    foodSources: "Leafy greens, broccoli, and some vegetable oils.",
    sources: [
      { label: "NIH ODS · Vitamin K (health professional)", url: `${ODS}/VitaminK-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "MedlinePlus · Vitamin K", url: "https://medlineplus.gov/ency/article/002238.htm" },
    ],
  },

  thiamin: {
    role: "Thiamin, or vitamin B1, helps the body turn food into energy. The nervous system and heart depend on it.",
    lowIntake: "Sustained deficiency can damage nerves and impair heart function. Severe deficiency can cause beriberi or serious neurological problems.",
    foodSources: "Pork, beans, whole grains, and enriched or fortified grain products.",
    sources: [
      { label: "NIH ODS · Thiamin (health professional)", url: `${ODS}/Thiamin-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "USDA FoodData Central", url: USDA_FDC },
    ],
  },

  riboflavin: {
    role: "Riboflavin, or vitamin B2, helps cells release energy from food and use other nutrients.",
    lowIntake: "Deficiency can cause a sore throat, cracks at the corners of the mouth, and an inflamed tongue. It often occurs alongside other nutrient deficiencies.",
    foodSources: "Milk, yogurt, eggs, lean meat, mushrooms, and enriched grains.",
    sources: [
      { label: "NIH ODS · Riboflavin (health professional)", url: `${ODS}/Riboflavin-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "MedlinePlus · Riboflavin", url: "https://medlineplus.gov/ency/article/002608.htm" },
    ],
  },

  niacin: {
    role: "Niacin, or vitamin B3, helps cells release energy and maintain and repair DNA. The body can also make some niacin from tryptophan.",
    lowIntake: "Severe deficiency causes pellagra, which can affect the skin, digestion, and nervous system.",
    foodSources: "Meat, poultry, fish, peanuts, and enriched or fortified grains.",
    sources: [
      { label: "NIH ODS · Niacin (health professional)", url: `${ODS}/Niacin-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "MedlinePlus · Niacin", url: "https://medlineplus.gov/ency/article/002409.htm" },
    ],
  },

  vitaminB6: {
    role: "Vitamin B6 helps the body process protein, make neurotransmitters, and form hemoglobin for red blood cells.",
    lowIntake: "Sustained deficiency can cause anemia, irritated skin, and a sore tongue. Severe deficiency can affect the nervous system.",
    foodSources: "Chickpeas, fish, poultry, potatoes, and bananas.",
    sources: [
      { label: "NIH ODS · Vitamin B6 (health professional)", url: `${ODS}/VitaminB6-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "MedlinePlus · Vitamin B6", url: "https://medlineplus.gov/ency/article/002402.htm" },
    ],
  },

  folateDfe: {
    role: "Folate, or vitamin B9, helps make DNA and supports cell division and red blood cell production. It matters during early pregnancy, when the neural tube forms.",
    lowIntake: "Sustained low intake can contribute to megaloblastic anemia. Inadequate folate around conception raises the risk of neural tube defects.",
    foodSources: "Leafy greens, beans, lentils, asparagus, and grains fortified with folic acid.",
    sources: [
      { label: "NIH ODS · Folate (health professional)", url: `${ODS}/Folate-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "MedlinePlus · Folic acid", url: "https://medlineplus.gov/ency/article/000608.htm" },
    ],
  },

  vitaminB12: {
    role: "Vitamin B12 helps make red blood cells and DNA and keeps nerve cells functioning.",
    lowIntake: "Deficiency can cause anemia, fatigue, tingling, and nerve damage. Trouble absorbing vitamin B12 can contribute even when food intake is adequate.",
    foodSources: "Fish, meat, dairy, eggs, and foods fortified with vitamin B12.",
    sources: [
      { label: "NIH ODS · Vitamin B12 (health professional)", url: `${ODS}/VitaminB12-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "MedlinePlus · Vitamin B12", url: "https://medlineplus.gov/ency/article/000408.htm" },
    ],
  },

  pantothenicAcid: {
    role: "Pantothenic acid, or vitamin B5, is part of coenzyme A, which helps cells use fats and carbohydrates for energy.",
    lowIntake: "Deficiency is rare because many foods contain it. Severe deficiency can cause fatigue, numbness, and burning sensations in the hands or feet.",
    foodSources: "Chicken, eggs, mushrooms, avocados, potatoes, and whole grains.",
    sources: [
      { label: "NIH ODS · Pantothenic acid (health professional)", url: `${ODS}/PantothenicAcid-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "Health Canada · DRI reference tables (vitamins)", url: HC_VITAMINS },
    ],
  },

  biotin: {
    role: "Biotin, or vitamin B7, helps enzymes break down fats, carbohydrates, and amino acids.",
    lowIntake: "Deficiency is rare. Severe deficiency can cause hair thinning, a rash, and neurological symptoms.",
    foodSources: "Cooked eggs, fish, meat, nuts, seeds, and sweet potatoes.",
    sources: [
      { label: "NIH ODS · Biotin (health professional)", url: `${ODS}/Biotin-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "Health Canada · DRI reference tables (vitamins)", url: HC_VITAMINS },
    ],
  },

  // ── Minerals (15) ────────────────────────────────────────────────────────
  calcium: {
    role: "Calcium helps build and maintain bones and teeth. It also supports muscle contraction, nerve signaling, and blood clotting.",
    lowIntake: "Over time, low calcium intake can contribute to bone loss and a higher fracture risk. Blood calcium is regulated separately from daily intake.",
    foodSources: "Dairy, fortified plant drinks, calcium-set tofu, and canned fish eaten with the bones.",
    sources: [
      { label: "NIH ODS · Calcium (health professional)", url: `${ODS}/Calcium-HealthProfessional/` },
      { label: "NASEM DRI · Calcium and vitamin D (2011)", url: NASEM_CALCIUM_D },
      { label: "MedlinePlus · Calcium", url: "https://medlineplus.gov/ency/article/002441.htm" },
    ],
  },

  phosphorus: {
    role: "Phosphorus helps build bones and teeth and forms part of ATP, which cells use to transfer energy.",
    lowIntake: "Low intake from food alone is uncommon in healthy adults. Severe depletion can cause muscle weakness and bone pain.",
    foodSources: "Dairy, meat, fish, eggs, legumes, nuts, and whole grains.",
    sources: [
      { label: "NIH ODS · Phosphorus (health professional)", url: `${ODS}/Phosphorus-HealthProfessional/` },
      { label: "NASEM DRI · Calcium, phosphorus, magnesium, vitamin D and fluoride (1997)", url: NASEM_CA_P_MG_VD_F },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
    ],
  },

  magnesium: {
    role: "Magnesium helps enzymes release energy from food and supports normal muscle and nerve function. It also contributes to bone structure.",
    lowIntake: "Sustained inadequate intake can contribute to deficiency. More severe deficiency can cause numbness, cramps, and changes in heart rhythm.",
    foodSources: "Nuts, seeds, beans, whole grains, and leafy greens.",
    sources: [
      { label: "NIH ODS · Magnesium (health professional)", url: `${ODS}/Magnesium-HealthProfessional/` },
      { label: "NASEM DRI · Calcium, phosphorus, magnesium, vitamin D and fluoride (1997)", url: NASEM_CA_P_MG_VD_F },
      { label: "MedlinePlus · Magnesium", url: "https://medlineplus.gov/ency/article/002447.htm" },
    ],
  },

  iron: {
    role: "Iron helps red blood cells carry oxygen. It also helps muscle cells store and use oxygen.",
    lowIntake: "Sustained low intake can deplete iron stores. Iron-deficiency anemia can cause tiredness, weakness, and difficulty concentrating.",
    foodSources: "Meat, seafood, beans, lentils, tofu, and iron-fortified cereals.",
    sources: [
      { label: "NIH ODS · Iron (health professional)", url: `${ODS}/Iron-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "MedlinePlus · Iron", url: "https://medlineplus.gov/ency/article/000448.htm" },
    ],
  },

  zinc: {
    role: "Zinc supports immune function, wound healing, and normal growth. It helps enzymes build proteins and DNA.",
    lowIntake: "Sustained deficiency can impair appetite, taste, wound healing, and immune function. In children it can slow growth.",
    foodSources: "Oysters, meat, poultry, dairy, beans, nuts, and fortified cereals.",
    sources: [
      { label: "NIH ODS · Zinc (health professional)", url: `${ODS}/Zinc-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "MedlinePlus · Zinc", url: "https://medlineplus.gov/ency/article/002435.htm" },
    ],
  },

  potassium: {
    role: "Potassium helps balance body fluids and allows nerves and muscles, including the heart, to function.",
    lowIntake: "Low blood potassium can cause weakness and abnormal heart rhythms. Illness, vomiting, diarrhea, and some medicines can contribute. Food intake is one factor.",
    foodSources: "Potatoes, beans, dried fruit, bananas, yogurt, and leafy greens.",
    sources: [
      { label: "NIH ODS · Potassium (health professional)", url: `${ODS}/Potassium-HealthProfessional/` },
      { label: "NASEM DRI · Water, potassium, sodium and chloride (2005)", url: NASEM_ELECTROLYTES },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
    ],
  },

  sodium: {
    role: "Sodium helps regulate body fluid and supports nerve signals and muscle contraction.",
    lowIntake: "Low sodium from food alone is uncommon in healthy adults. Low blood sodium usually involves fluid balance, illness, or medication and can cause confusion or weakness.",
    foodSources: "Table salt, bread, cheese, soups, sauces, and many prepared foods.",
    sources: [
      { label: "NIH ODS · Sodium (health professional)", url: `${ODS}/Sodium-HealthProfessional/` },
      { label: "NASEM DRI · Water, potassium, sodium and chloride (2005)", url: NASEM_ELECTROLYTES },
      { label: "MedlinePlus · Sodium", url: "https://medlineplus.gov/ency/article/002443.htm" },
    ],
  },

  copper: {
    role: "Copper helps the body use iron, produce energy, and build connective tissue. It also supports the nervous and immune systems.",
    lowIntake: "Copper deficiency is uncommon. It can cause anemia, changes in immune function, and problems with movement or sensation.",
    foodSources: "Shellfish, organ meats, nuts, seeds, whole grains, and cocoa.",
    sources: [
      { label: "NIH ODS · Copper (health professional)", url: `${ODS}/Copper-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
    ],
  },

  manganese: {
    role: "Manganese helps enzymes process nutrients, protect cells from oxidative damage, and support bone formation.",
    lowIntake: "Deficiency is very rare. Evidence on the effects of low intake in humans is limited.",
    foodSources: "Whole grains, nuts, legumes, leafy vegetables, and tea.",
    sources: [
      { label: "NIH ODS · Manganese (health professional)", url: `${ODS}/Manganese-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
    ],
  },

  selenium: {
    role: "Selenium helps proteins protect cells from damage and regulate thyroid hormones.",
    lowIntake: "Severe deficiency can contribute to heart muscle problems in regions where food selenium is very low. Deficiency is uncommon in places with adequate food supplies.",
    foodSources: "Seafood, meat, poultry, eggs, and grains. Amounts vary with growing conditions.",
    sources: [
      { label: "NIH ODS · Selenium (health professional)", url: `${ODS}/Selenium-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins C, E and selenium (2000)", url: NASEM_ANTIOXIDANTS },
      { label: "MedlinePlus · Selenium", url: "https://medlineplus.gov/ency/article/002438.htm" },
    ],
  },

  iodine: {
    role: "The thyroid uses iodine to make hormones that regulate metabolism and support growth and development.",
    lowIntake: "Sustained deficiency can enlarge the thyroid and limit hormone production. Inadequate iodine during pregnancy can affect the developing brain.",
    foodSources: "Seafood, dairy, eggs, and iodized salt. Amounts vary by food and preparation.",
    sources: [
      { label: "NIH ODS · Iodine (health professional)", url: `${ODS}/Iodine-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "WHO · Iodine deficiency indicator", url: "https://www.who.int/data/nutrition/nlis/info/iodine-deficiency" },
      { label: "WHO · Salt iodisation (eLENA intervention)", url: "https://www.who.int/tools/elena/interventions/salt-iodization" },
    ],
  },

  fluoride: {
    role: "Fluoride helps strengthen tooth enamel and lowers the risk of tooth decay.",
    lowIntake: "Lower fluoride exposure can increase the risk of tooth decay. Fluoride's established benefit is dental health.",
    foodSources: "Fluoridated drinking water, tea, and foods prepared with fluoridated water.",
    sources: [
      { label: "NIH ODS · Fluoride (health professional)", url: `${ODS}/Fluoride-HealthProfessional/` },
      { label: "NASEM DRI · Calcium, phosphorus, magnesium, vitamin D and fluoride (1997)", url: NASEM_CA_P_MG_VD_F },
      { label: "CDC · About community water fluoridation", url: "https://www.cdc.gov/fluoridation/about/index.html" },
    ],
  },

  chloride: {
    role: "Chloride helps maintain fluid balance and is part of the acid the stomach uses to digest food.",
    lowIntake: "Low intake from food alone is uncommon in healthy adults. Vomiting, fluid losses, and medicines can lower blood chloride.",
    foodSources: "Table salt, olives, bread, and foods prepared with salt.",
    sources: [
      { label: "NASEM DRI · Water, potassium, sodium and chloride (2005)", url: NASEM_ELECTROLYTES },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
      { label: "USDA FoodData Central", url: USDA_FDC },
    ],
  },

  molybdenum: {
    role: "Molybdenum helps enzymes break down sulfites and other compounds the body needs to process.",
    lowIntake: "Dietary deficiency is extremely rare. A case was documented during long-term intravenous nutrition that lacked molybdenum.",
    foodSources: "Beans, lentils, whole grains, nuts, and organ meats. Amounts vary with soil.",
    sources: [
      { label: "NIH ODS · Molybdenum (health professional)", url: `${ODS}/Molybdenum-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
    ],
  },

  chromium: {
    role: "Evidence about chromium's role in human health is mixed. Researchers have studied its possible involvement in glucose metabolism.",
    lowIntake: "Research has established no chromium deficiency syndrome in healthy people. The older adequate-intake values reflect limited evidence.",
    foodSources: "Small amounts occur in meat, whole grains, and some fruits and vegetables. Levels vary widely.",
    sources: [
      { label: "NIH ODS · Chromium (health professional)", url: `${ODS}/Chromium-HealthProfessional/` },
      { label: "NASEM DRI · Vitamins A and K and trace elements (2001)", url: NASEM_ELEMENTS },
      { label: "Health Canada · DRI reference tables (elements)", url: HC_ELEMENTS },
    ],
  },

  // ── Choline (other) ──────────────────────────────────────────────────────
  choline: {
    role: "Choline helps build cell membranes and make acetylcholine, which carries nerve signals. It also helps the liver move fats.",
    lowIntake: "Sustained very low intake can contribute to liver or muscle damage. Choline also supports brain development before birth.",
    foodSources: "Eggs, meat, fish, dairy, soybeans, and some cruciferous vegetables.",
    sources: [
      { label: "NIH ODS · Choline (health professional)", url: `${ODS}/Choline-HealthProfessional/` },
      { label: "NASEM DRI · B vitamins and choline (1998)", url: NASEM_BVITAMINS },
      { label: "MedlinePlus · Choline", url: "https://medlineplus.gov/ency/article/007273.htm" },
    ],
  },
} satisfies Record<MicronutrientId, NutrientEducation>;
