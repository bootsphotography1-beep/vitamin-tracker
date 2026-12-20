/** Reference foods for the stress-test fixtures: per-100 g macros, rounded
 *  from USDA FoodData Central (SR Legacy / Foundation) records. Used as the
 *  ground truth for weighed meals and as the offline grounding table in mock
 *  mode and in live runs with `--grounding fixture` (which isolates the
 *  vision model's error from database matching). Live `--grounding usda`
 *  queries FoodData Central instead. */

import type { Macros } from "../../src/shared/macros";

export interface RefFood {
  key: string;
  label: string;
  /** Exactly the phrase a well-behaved model should send as usda_query. */
  query: string;
  per100g: Macros;
  /** Similar-looking foods a model may confuse this with. */
  confusable?: string[];
  fat?: boolean;
}

const f = (key: string, label: string, query: string, kcal: number, p: number, c: number, fat: number, extra: Partial<RefFood> = {}): RefFood =>
  ({ key, label, query, per100g: { kcal, protein_g: p, carbs_g: c, fat_g: fat }, ...extra });

export const FOODS: RefFood[] = [
  f("chicken-breast", "Chicken breast, roasted", "chicken breast roasted", 165, 31, 0, 3.6, { confusable: ["chicken-thigh", "turkey"] }),
  f("chicken-thigh", "Chicken thigh, roasted", "chicken thigh roasted", 229, 23.3, 0, 14.7, { confusable: ["chicken-breast"] }),
  f("turkey", "Turkey breast, roasted", "turkey breast roasted", 147, 30, 0, 2.1, { confusable: ["chicken-breast"] }),
  f("salmon", "Salmon, cooked", "salmon atlantic cooked", 206, 22.1, 0, 12.4, { confusable: ["tuna"] }),
  f("tuna", "Tuna, cooked", "tuna yellowfin cooked", 130, 29, 0, 0.6, { confusable: ["salmon"] }),
  f("shrimp", "Shrimp, cooked", "shrimp cooked", 99, 24, 0.2, 0.3),
  f("steak", "Beef sirloin, grilled", "beef top sirloin grilled", 244, 27, 0, 14.2, { confusable: ["ground-beef"] }),
  f("ground-beef", "Ground beef 85% lean, cooked", "ground beef 85 lean cooked", 250, 26, 0, 15, { confusable: ["steak"] }),
  f("egg-scrambled", "Egg, scrambled", "egg whole cooked scrambled", 149, 10, 1.6, 11, { confusable: ["egg-fried"] }),
  f("egg-fried", "Egg, fried", "egg whole cooked fried", 196, 13.6, 0.8, 14.8, { confusable: ["egg-scrambled"] }),
  f("egg-boiled", "Egg, hard-boiled", "egg whole hard boiled", 155, 12.6, 1.1, 10.6),
  f("tofu", "Tofu, firm", "tofu firm", 144, 17.3, 2.8, 8.7),
  f("white-rice", "White rice, cooked", "rice white cooked", 130, 2.7, 28.2, 0.3, { confusable: ["brown-rice"] }),
  f("brown-rice", "Brown rice, cooked", "rice brown cooked", 123, 2.7, 25.6, 1, { confusable: ["white-rice"] }),
  f("quinoa", "Quinoa, cooked", "quinoa cooked", 120, 4.4, 21.3, 1.9, { confusable: ["brown-rice"] }),
  f("pasta", "Pasta, cooked", "pasta cooked", 158, 5.8, 30.9, 0.9),
  f("rice-noodles", "Rice noodles, cooked", "rice noodles cooked", 109, 0.9, 24, 0.2, { confusable: ["pasta"] }),
  f("potato-baked", "Baked potato", "potato baked flesh and skin", 93, 2.5, 21.2, 0.1, { confusable: ["sweet-potato"] }),
  f("sweet-potato", "Sweet potato, baked", "sweet potato baked", 90, 2, 20.7, 0.2, { confusable: ["potato-baked"] }),
  f("fries", "French fries", "french fries", 312, 3.4, 41, 15),
  f("bread", "Whole wheat bread", "bread whole wheat", 252, 12.4, 42.7, 3.5),
  f("bun", "Hamburger bun", "hamburger bun", 279, 9.5, 49.4, 4.3),
  f("pita", "Pita, white", "pita bread white", 275, 9.1, 55.7, 1.2, { confusable: ["bread"] }),
  f("oatmeal", "Oatmeal, cooked", "oatmeal cooked with water", 71, 2.5, 12, 1.5),
  f("granola", "Granola", "granola", 471, 10, 64, 20),
  f("pancakes", "Pancakes", "pancakes plain", 227, 6.4, 28.3, 9.7),
  f("pizza", "Cheese pizza", "pizza cheese regular crust", 266, 11.4, 33.3, 9.7),
  f("broccoli", "Broccoli, steamed", "broccoli steamed", 35, 2.4, 7.2, 0.4),
  f("green-beans", "Green beans, boiled", "green beans boiled", 35, 1.9, 7.9, 0.3),
  f("lettuce", "Romaine lettuce", "lettuce romaine raw", 17, 1.2, 3.3, 0.3),
  f("tomato", "Tomato", "tomato raw", 18, 0.9, 3.9, 0.2),
  f("cucumber", "Cucumber", "cucumber raw", 15, 0.7, 3.6, 0.1),
  f("carrots", "Carrots", "carrots raw", 41, 0.9, 9.6, 0.2),
  f("bell-pepper", "Red bell pepper", "pepper sweet red raw", 26, 1, 6, 0.3),
  f("avocado", "Avocado", "avocado raw", 160, 2, 8.5, 14.7),
  f("black-beans", "Black beans", "black beans boiled", 132, 8.9, 23.7, 0.5),
  f("corn", "Sweet corn", "corn sweet yellow boiled", 96, 3.4, 21, 1.5),
  f("banana", "Banana", "banana raw", 89, 1.1, 22.8, 0.3),
  f("berries", "Blueberries", "blueberries raw", 57, 0.7, 14.5, 0.3),
  f("greek-yogurt", "Greek yogurt, nonfat", "yogurt greek plain nonfat", 59, 10.2, 3.6, 0.4),
  f("cheddar", "Cheddar cheese", "cheese cheddar", 403, 24.9, 1.3, 33.1),
  f("feta", "Feta cheese", "cheese feta", 264, 14.2, 4.1, 21.3),
  f("parmesan", "Parmesan", "cheese parmesan grated", 420, 29.6, 13.9, 27.8),
  f("peanut-butter", "Peanut butter", "peanut butter smooth", 588, 25, 20, 50),
  f("hummus", "Hummus", "hummus commercial", 166, 7.9, 14.3, 9.6),
  f("salsa", "Salsa", "salsa ready to serve", 36, 1.5, 7, 0.2),
  f("almonds", "Almonds", "almonds raw", 579, 21.2, 21.6, 49.9),
  f("apple", "Apple", "apple raw with skin", 52, 0.3, 13.8, 0.2),
  f("tortilla-chips", "Tortilla chips", "tortilla chips plain", 489, 7, 63, 23),
  f("milk", "Milk, 2%", "milk reduced fat 2", 50, 3.3, 4.8, 2),
  f("syrup", "Maple syrup", "syrups maple", 260, 0, 67, 0.1),
  // Hidden fats and sauces: queries match HIDDEN_LIBRARY in src/shared/hidden.ts.
  f("olive-oil", "Olive oil", "oil olive salad or cooking", 884, 0, 0, 100, { fat: true }),
  f("canola-oil", "Cooking oil", "oil canola", 884, 0, 0, 100, { fat: true }),
  f("butter", "Butter", "butter salted", 717, 0.9, 0.1, 81.1, { fat: true }),
  f("ranch", "Ranch dressing", "salad dressing ranch", 430, 1, 6, 44, { fat: true }),
  f("vinaigrette", "Vinaigrette", "salad dressing italian", 240, 0.4, 10, 21, { fat: true }),
  f("mayo", "Mayonnaise", "mayonnaise regular", 680, 1, 0.6, 75, { fat: true }),
  f("pesto", "Pesto", "pesto sauce", 418, 5, 6, 42, { fat: true }),
  f("peanut-sauce", "Peanut sauce", "peanut sauce", 240, 7, 20, 15, { fat: true }),
  f("teriyaki", "Teriyaki sauce", "sauce teriyaki", 89, 5.9, 15.6, 0, { fat: true }),
  f("sour-cream", "Sour cream", "sour cream regular", 198, 2.4, 4.6, 19.4, { fat: true }),
  f("cheese-sauce", "Cheese sauce", "cheese sauce", 174, 6.8, 6.6, 13.4, { fat: true }),
  f("gravy", "Brown gravy", "gravy brown", 53, 1.9, 4.9, 2.4, { fat: true }),
];

export const FOOD_BY_KEY = new Map(FOODS.map((food) => [food.key, food]));

function norm(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

export const FOOD_BY_QUERY = new Map(FOODS.map((food) => [norm(food.query), food]));

/** Offline grounding: exact query match first, then best token overlap. */
export function fixtureLookup(query: string): RefFood | null {
  const q = norm(query);
  const exact = FOOD_BY_QUERY.get(q);
  if (exact) return exact;
  const words = new Set(q.split(" ").filter((w) => w.length > 2));
  let best: { food: RefFood; score: number } | null = null;
  for (const food of FOODS) {
    const fw = norm(food.query).split(" ").filter((w) => w.length > 2);
    const hits = fw.filter((w) => words.has(w)).length;
    const score = hits / Math.max(fw.length, 1);
    if (hits && (!best || score > best.score)) best = { food, score };
  }
  return best && best.score >= 0.5 ? best.food : null;
}
