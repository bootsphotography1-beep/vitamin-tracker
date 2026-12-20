/** 60 weighed meals (20 plates x small / regular / large portions), built
 *  deterministically from components with weighed grams. Hidden fats
 *  (cooking oil, butter, dressings, sauces) are marked `hidden` when a photo
 *  would not show them clearly; those are the cases the harness stresses.
 *
 *  Live runs need one photo per meal at bench/photos/<id>.jpg (768 px long
 *  edge, JPEG). Photos are not committed: weigh, plate, shoot, then drop them
 *  in, or point --fixtures at your own manifest with the same shape. */

export type MealTag = "hidden_fat" | "dressing" | "sauce" | "mixed_bowl" | "small_portion" | "large_portion" | "breakfast" | "captioned";

export interface MealComponent {
  food: string;
  grams: number;
  /** Not clearly visible in a photo (absorbed oil, butter melted in, dressing tossed in). */
  hidden?: boolean;
}

export interface WeighedMeal {
  id: string;
  title: string;
  photo: string;
  caption: string;
  mealSlot: "breakfast" | "lunch" | "dinner" | "snack";
  tags: MealTag[];
  components: MealComponent[];
}

interface Template {
  slug: string;
  title: string;
  mealSlot: WeighedMeal["mealSlot"];
  tags: MealTag[];
  components: MealComponent[];
  /** Caption used on the regular-size plate, if any. */
  caption?: string;
}

const TEMPLATES: Template[] = [
  { slug: "chicken-rice-broccoli", title: "Grilled chicken, rice and broccoli", mealSlot: "dinner", tags: ["hidden_fat"],
    components: [{ food: "chicken-breast", grams: 140 }, { food: "white-rice", grams: 180 }, { food: "broccoli", grams: 90 }, { food: "olive-oil", grams: 9, hidden: true }],
    caption: "cooked in 2 tsp olive oil" },
  { slug: "salmon-quinoa-beans", title: "Salmon, quinoa and green beans", mealSlot: "dinner", tags: ["hidden_fat"],
    components: [{ food: "salmon", grams: 150 }, { food: "quinoa", grams: 160 }, { food: "green-beans", grams: 100 }, { food: "butter", grams: 8, hidden: true }] },
  { slug: "chicken-caesar", title: "Chicken salad with ranch", mealSlot: "lunch", tags: ["dressing", "hidden_fat"],
    components: [{ food: "lettuce", grams: 120 }, { food: "chicken-breast", grams: 110 }, { food: "parmesan", grams: 12 }, { food: "ranch", grams: 30, hidden: true }] },
  { slug: "greek-salad", title: "Greek salad", mealSlot: "lunch", tags: ["dressing", "hidden_fat"],
    components: [{ food: "lettuce", grams: 90 }, { food: "tomato", grams: 90 }, { food: "cucumber", grams: 80 }, { food: "feta", grams: 40 }, { food: "vinaigrette", grams: 28, hidden: true }] },
  { slug: "pesto-pasta", title: "Pesto pasta", mealSlot: "dinner", tags: ["sauce", "hidden_fat"],
    components: [{ food: "pasta", grams: 220 }, { food: "pesto", grams: 35, hidden: true }, { food: "parmesan", grams: 10 }] },
  { slug: "shrimp-pasta", title: "Shrimp pasta in olive oil", mealSlot: "dinner", tags: ["hidden_fat"],
    components: [{ food: "pasta", grams: 200 }, { food: "shrimp", grams: 100 }, { food: "olive-oil", grams: 18, hidden: true }],
    caption: "tossed in about a tbsp of olive oil" },
  { slug: "burrito-bowl", title: "Burrito bowl", mealSlot: "lunch", tags: ["mixed_bowl", "sauce", "hidden_fat"],
    components: [{ food: "white-rice", grams: 150 }, { food: "black-beans", grams: 90 }, { food: "chicken-breast", grams: 100 }, { food: "corn", grams: 50 },
      { food: "salsa", grams: 60 }, { food: "cheddar", grams: 25 }, { food: "sour-cream", grams: 30, hidden: true }, { food: "avocado", grams: 50 }] },
  { slug: "poke-bowl", title: "Salmon poke bowl", mealSlot: "lunch", tags: ["mixed_bowl", "sauce"],
    components: [{ food: "white-rice", grams: 160 }, { food: "salmon", grams: 100 }, { food: "avocado", grams: 50 }, { food: "cucumber", grams: 50 }, { food: "teriyaki", grams: 30, hidden: true }] },
  { slug: "tofu-stir-fry", title: "Tofu stir-fry with rice", mealSlot: "dinner", tags: ["mixed_bowl", "hidden_fat", "sauce"],
    components: [{ food: "tofu", grams: 140 }, { food: "broccoli", grams: 80 }, { food: "bell-pepper", grams: 70 }, { food: "brown-rice", grams: 160 },
      { food: "canola-oil", grams: 14, hidden: true }, { food: "teriyaki", grams: 20, hidden: true }],
    caption: "stir fried in 1 tbsp oil with teriyaki sauce" },
  { slug: "steak-potato", title: "Steak, baked potato and green beans", mealSlot: "dinner", tags: ["hidden_fat"],
    components: [{ food: "steak", grams: 170 }, { food: "potato-baked", grams: 200 }, { food: "butter", grams: 14, hidden: true }, { food: "green-beans", grams: 90 }] },
  { slug: "scrambled-toast", title: "Scrambled eggs and toast", mealSlot: "breakfast", tags: ["hidden_fat", "breakfast"],
    components: [{ food: "egg-scrambled", grams: 120 }, { food: "butter", grams: 12, hidden: true }, { food: "bread", grams: 60 }],
    caption: "eggs cooked in butter, buttered toast" },
  { slug: "fried-egg-avocado-toast", title: "Fried egg on avocado toast", mealSlot: "breakfast", tags: ["hidden_fat", "breakfast"],
    components: [{ food: "egg-fried", grams: 50 }, { food: "avocado", grams: 60 }, { food: "bread", grams: 40 }, { food: "olive-oil", grams: 5, hidden: true }] },
  { slug: "oatmeal-pb", title: "Oatmeal with berries and peanut butter", mealSlot: "breakfast", tags: ["breakfast"],
    components: [{ food: "oatmeal", grams: 250 }, { food: "berries", grams: 70 }, { food: "peanut-butter", grams: 16 }] },
  { slug: "yogurt-granola", title: "Greek yogurt with granola", mealSlot: "breakfast", tags: ["breakfast"],
    components: [{ food: "greek-yogurt", grams: 170 }, { food: "granola", grams: 40 }, { food: "berries", grams: 60 }] },
  { slug: "pancakes", title: "Pancakes with butter and syrup", mealSlot: "breakfast", tags: ["hidden_fat", "breakfast"],
    components: [{ food: "pancakes", grams: 150 }, { food: "butter", grams: 10, hidden: true }, { food: "syrup", grams: 40 }] },
  { slug: "burger-fries", title: "Cheeseburger and fries", mealSlot: "dinner", tags: ["mixed_bowl", "sauce"],
    components: [{ food: "ground-beef", grams: 113 }, { food: "bun", grams: 55 }, { food: "cheddar", grams: 20 }, { food: "mayo", grams: 14, hidden: true },
      { food: "lettuce", grams: 15 }, { food: "tomato", grams: 25 }, { food: "fries", grams: 120 }] },
  { slug: "pizza", title: "Two slices of cheese pizza", mealSlot: "dinner", tags: [],
    components: [{ food: "pizza", grams: 210 }] },
  { slug: "turkey-sandwich", title: "Turkey sandwich", mealSlot: "lunch", tags: ["sauce"],
    components: [{ food: "bread", grams: 70 }, { food: "turkey", grams: 60 }, { food: "mayo", grams: 14, hidden: true }, { food: "lettuce", grams: 15 }, { food: "tomato", grams: 30 }] },
  { slug: "hummus-plate", title: "Hummus with pita and vegetables", mealSlot: "snack", tags: [],
    components: [{ food: "hummus", grams: 60 }, { food: "pita", grams: 40 }, { food: "carrots", grams: 60 }, { food: "cucumber", grams: 60 }] },
  { slug: "peanut-noodles", title: "Peanut noodles with shrimp", mealSlot: "dinner", tags: ["mixed_bowl", "sauce", "hidden_fat"],
    components: [{ food: "rice-noodles", grams: 200 }, { food: "shrimp", grams: 90 }, { food: "egg-scrambled", grams: 50 }, { food: "bell-pepper", grams: 40 },
      { food: "peanut-sauce", grams: 40, hidden: true }] },
];

const SIZES = [
  { suffix: "s", scale: 0.6, tag: "small_portion" as const },
  { suffix: "m", scale: 1, tag: null },
  { suffix: "l", scale: 1.6, tag: "large_portion" as const },
];

export const MEALS: WeighedMeal[] = TEMPLATES.flatMap((template) => SIZES.map((size) => {
  const id = `${template.slug}-${size.suffix}`;
  const caption = size.suffix === "m" && template.caption ? template.caption : "";
  const tags = [...template.tags, ...(size.tag ? [size.tag] : []), ...(caption ? ["captioned" as const] : [])];
  return {
    id,
    title: template.title,
    photo: `photos/${id}.jpg`,
    caption,
    mealSlot: template.mealSlot,
    tags,
    // Fats scale less than the food they are cooked with.
    components: template.components.map((c) => ({ ...c, grams: Math.round(c.grams * (c.hidden ? Math.sqrt(size.scale) : size.scale)) })),
  };
}));
