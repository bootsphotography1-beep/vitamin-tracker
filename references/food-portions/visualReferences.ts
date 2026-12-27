// Keep image bytes out of clients importing only the shared vision contract.
import { nutrition5kBase, samples, sheetJpeg } from "./nutrition5k.generated";

export const referenceImage = { mime: "image/jpeg", base64: sheetJpeg };
const positions = ["top left", "top right", "bottom left", "bottom right"] as const;

export const weighedPortions = samples.map(({ dish, food, grams, kcal, protein_g, carbs_g, fat_g, fiber_g, fiber_fdc }, i) => ({
  position: positions[i], food, grams, kcal, protein_g, carbs_g, fat_g, fiber_g, fiber_fdc,
  source: `${nutrition5kBase}imagery/realsense_overhead/${dish}/rgb.png`,
}));

export const referenceLegend = [
  "Nutrition5k weighed examples only. Never log these or assume the same plate size. Values after weight: kcal, protein, total carbs, fat, fiber (g). Fiber estimated from USDA.",
  ...weighedPortions.map(p =>
    `${p.position}: ${p.food} ${p.grams}g | ${p.kcal}, ${p.protein_g}, ${p.carbs_g}, ${p.fat_g}, ${p.fiber_g}`),
].join("\n");
