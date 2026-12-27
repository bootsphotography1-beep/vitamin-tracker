/** Static data only. Keep source URLs out of model prompts and never retrieve them at runtime. */
export const portionSources = [
  { name: "USDA FoodData Central", url: "https://fdc.nal.usda.gov/", license: "Public domain, household measures by FDC ID" },
  { name: "Nutrition5k", url: "https://github.com/google-research-datasets/Nutrition5k",
    license: "Thames et al., CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ (calculated medians, resized and tiled overhead photos)" },
  { name: "NCI ASA24", url: "https://epi.grants.cancer.gov/asa24/resources/portionsize.html",
    specifications: "https://epi.grants.cancer.gov/asa24/resources/bcm-photography.html",
    license: "Portion images freely available per NCI. Only photography dimensions used here." },
  // Bibliography only. No media or derived measurements from these datasets.
  { name: "ECUSTFD", url: "https://github.com/Liang-yc/ECUSTFD-resized-", license: "Reuse rights unconfirmed", citationOnly: true },
  { name: "NutritionVerse-Real", url: "https://www.kaggle.com/datasets/nutritionverse/nutritionverse-real", license: "CC BY-NC-SA 4.0", citationOnly: true },
  { name: "Food Portion Benchmark", url: "https://huggingface.co/datasets/issai/Food_Portion_Benchmark", license: "CC BY-NC 4.0", citationOnly: true },
  { name: "SimpleFood45", url: "https://huggingface.co/datasets/purdueviperlab/SimpleFood45", license: "CC BY-NC-ND 4.0", citationOnly: true },
  { name: "MetaFood3D", url: "https://lorenz.ecn.purdue.edu/~food3d/", license: "CC BY-NC 4.0, non-commercial research only", citationOnly: true },
] as const;

// First matching measures in Mike's USDA SR Legacy and Foundation catalogues.
// These IDs also identify capture targets. A serving never establishes a weighed photo.
export const portionWeightReferences = ([
  ["168483", "baked sweet potato flesh", "cup", 200],
  ["168484", "boiled peeled sweet potato", "cup mashed", 328],
  ["171794", "browned ground beef 90/10", "3 oz", 85],
  ["171799", "browned ground beef 80/20", "3 oz", 85],
  ["174034", "browned ground beef 85/15", "3 oz", 85],
  ["174755", "browned ground beef 93/7", "3 oz", 85],
  ["171477", "roast chicken breast", "cup diced", 140],
  ["169704", "cooked long-grain brown rice", "cup", 202],
  ["168880", "cooked medium-grain white rice", "cup", 186],
  ["175168", "cooked farmed Atlantic salmon", "half fillet", 178],
  ["169967", "boiled broccoli", "half cup chopped", 78],
  ["171705", "raw avocado", "cup cubed", 150],
  ["173905", "oatmeal cooked in water", "cup", 234],
  ["173424", "hard-boiled egg", "cup chopped", 136],
  ["173944", "banana", "cup sliced", 150],
  ["169751", "cooked spaghetti", "cup loose", 124],
  ["173735", "cooked black beans", "cup", 172],
  ["330137", "plain nonfat Greek yogurt", "small container", 156],
  ["172475", "raw firm tofu", "half cup", 126],
  ["170093", "baked potato with skin", "large", 299],
  ["172470", "smooth peanut butter", "2 tbsp", 32],
  ["168917", "cooked quinoa", "cup", 185],
  ["172421", "cooked lentils", "cup", 198],
  ["170567", "whole almonds", "cup", 143],
] as const).map(([id, food, measure, grams]) => ({ catalogue_id: `usda-${id}`, food, measure, grams }));

// Nutrition5k metadata/dish_metadata_cafe1.csv: group 13-field rows by ingredient
// name (index 7), requiring dish grams (2) == ingredient grams (8) > 0.
// Median grams of individual samples, with sample counts for reproducibility.
const sampleMedians = [
  { food: "apple", grams: 142, n: 66 },
  { food: "scrambled eggs", grams: 96, n: 49 },
  { food: "cherry tomatoes", grams: 88, n: 39 },
  { food: "berries", grams: 76, n: 51 },
];

export const portionGuidance = [
  "Prefer known dimensions at food depth. NCI ASA24 example diameters: plate 26 cm, bowl 23 cm. US quarter 2.43 cm. Rough cues: adult palm width ~8 cm, dinner fork ~19 cm. Sizes vary. Lower confidence without scale.",
  "USDA edible grams by measure (match preparation): " +
    portionWeightReferences.map(({ food, measure, grams }) => `${food} ${measure}=${grams}g`).join(", ") + ".",
  "Nutrition5k Cafe 1 single-food sample medians: " +
    sampleMedians.map(({ food, grams }) => `${food} ${grams}g`).join(", ") + ". These are examples only. Estimate the visible amount independently.",
].join("\n");
