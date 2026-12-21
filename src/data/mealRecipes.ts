import { msg } from "../i18n";
import type { ExclusionTag } from "./foodTypes";
import type { MealSlot } from "../lib/nutrition";

export interface RecipeIngredient {
  /** Verified USDA food ID from `src/data/foods.ts` (`FOOD_MAP`). */
  foodId: string;
  /** Grams of this ingredient in one serving of the meal. */
  grams: number;
  /** Friendly kitchen amount shown in the recipe list (e.g. "2 large eggs"). */
  display: string;
}

export interface MealRecipe {
  id: string;
  /** Relative cover photo path. Uses `./recipe-images/...` so it resolves in
   *  both the Vite dev server and the Capacitor iOS `base: "./"` bundle. */
  image: string;
  title: string;
  meal: MealSlot;
  prepMinutes: number;
  /** Short appetizing 1-sentence description focused on real flavor & texture. */
  tagline: string;
  /** Explicit allergen / diet exclusion tags present in this recipe.
   *  Also cross-checked fail-closed against every ingredient's USDA tags. */
  tags: readonly ExclusionTag[];
  /** Core USDA-backed ingredients used for exact, honest nutrient math & logging. */
  ingredients: readonly RecipeIngredient[];
  /** Everyday low-calorie pantry seasonings & aromatics for great flavor. */
  seasonings: readonly string[];
  /** Concise, practical cooking steps. */
  steps: readonly string[];
}

/**
 * Curated high-nutrient, genuinely delicious meal recipes spanning Breakfast,
 * Lunch, Dinner, and Snacks across omnivore, vegetarian, vegan, dairy-free,
 * gluten-free, and nut-free preferences.
 *
 * Every nutrition figure shown in the UI is calculated live from the verified
 * USDA SR Legacy & Foundation Foods rows in `src/data/foods.ts` — never
 * hard-coded or invented.
 */
export const MEAL_RECIPES: readonly MealRecipe[] = [
  // ── BREAKFAST ──────────────────────────────────────────────────────────────
  {
    id: "sweet-potato-spinach-egg-skillet",
    image: "./recipe-images/sweet-potato-spinach-egg-skillet.jpg",
    title: msg("Smoky Sweet Potato & Spinach Egg Skillet"),
    meal: "breakfast",
    prepMinutes: 15,
    tagline: "Crisp spiced sweet potato hash, garlicky wilted spinach, soft-set eggs, and creamy avocado.",
    tags: ["eggs"],
    ingredients: [
      { foodId: "usda-168483", grams: 130, display: "1 medium sweet potato, diced (130 g)" },
      { foodId: "usda-168462", grams: 60, display: "2 packed cups baby spinach (60 g)" },
      { foodId: "usda-173424", grams: 100, display: "2 large eggs (100 g)" },
      { foodId: "usda-171705", grams: 50, display: "¼ ripe avocado, sliced (50 g)" },
    ],
    seasonings: ["1 tsp olive oil", "½ tsp smoked paprika", "garlic powder", "sea salt & cracked black pepper"],
    steps: [
      msg("Sauté diced pre-softened sweet potato in olive oil with smoked paprika and garlic powder for 3–4 minutes until lightly crisp."),
      msg("Fold in baby spinach for 1 minute until bright green and just wilted."),
      msg("Make two small wells, crack in the eggs, cover for 3–4 minutes until whites set, and finish with sliced avocado and flaky salt."),
    ],
  },
  {
    id: "mediterranean-tofu-shakshuka",
    image: "./recipe-images/mediterranean-tofu-shakshuka.jpg",
    title: msg("Mediterranean Spiced Tofu Shakshuka Skillet"),
    meal: "breakfast",
    prepMinutes: 15,
    tagline: "Warm cumin-and-paprika crumbled tofu folded with sweet potato, spinach, and cool avocado.",
    tags: [],
    ingredients: [
      { foodId: "usda-172475", grams: 150, display: "Firm tofu, crumbled (150 g)" },
      { foodId: "usda-168462", grams: 60, display: "2 cups fresh baby spinach (60 g)" },
      { foodId: "usda-168483", grams: 114, display: "1 medium baked sweet potato, cubed (114 g)" },
      { foodId: "usda-171705", grams: 50, display: "¼ ripe avocado, diced (50 g)" },
    ],
    seasonings: ["1 tsp olive oil", "1 tsp ground cumin", "1 tsp smoked paprika", "minced garlic", "lemon juice & fresh parsley"],
    steps: [
      msg("Warm olive oil in a skillet with garlic, cumin, and smoked paprika for 30 seconds until fragrant."),
      msg("Add crumbled tofu and diced sweet potato, searing 5–6 minutes until golden at the edges."),
      msg("Toss in fresh spinach until wilted, squeeze fresh lemon over top, and finish with avocado and chopped parsley."),
    ],
  },
  {
    id: "cinnamon-berry-seed-oats",
    image: "./recipe-images/cinnamon-berry-seed-oats.jpg",
    title: msg("Cinnamon Berry & Toasted Seed Warm Oats"),
    meal: "breakfast",
    prepMinutes: 10,
    tagline: "Creamy vanilla-cinnamon oats simmered in soy milk with fresh strawberries, banana, and crunchy seeds.",
    tags: [],
    ingredients: [
      { foodId: "usda-173904", grams: 50, display: "½ cup+ rolled oats (50 g)" },
      { foodId: "usda-1999630", grams: 200, display: "¾ cup+ unsweetened fortified soy milk (200 g)" },
      { foodId: "usda-167762", grams: 100, display: "Fresh sliced strawberries (100 g)" },
      { foodId: "usda-173944", grams: 60, display: "½ ripe banana, sliced (60 g)" },
      { foodId: "usda-170562", grams: 20, display: "2 tbsp toasted sunflower seeds (20 g)" },
    ],
    seasonings: ["½ tsp ground cinnamon", "¼ tsp vanilla extract", "pinch of sea salt"],
    steps: [
      msg("Simmer rolled oats with soy milk, cinnamon, vanilla, and a pinch of salt for 5 minutes, stirring until velvety."),
      msg("Mash half the banana slices into the pot for natural sweetness without added sugar."),
      msg("Top with fresh strawberries, remaining banana, and toasted sunflower seeds for crunch."),
    ],
  },
  {
    id: "strawberry-almond-yogurt-parfait",
    image: "./recipe-images/strawberry-almond-yogurt-parfait.jpg",
    title: msg("Strawberry-Almond Yogurt & Oat Bran Parfait"),
    meal: "breakfast",
    prepMinutes: 5,
    tagline: "Cold tangy yogurt layered with ripe strawberries, banana, crunchy raw almonds, and warm cinnamon.",
    tags: ["dairy", "treeNuts"],
    ingredients: [
      { foodId: "usda-170886", grams: 200, display: "Plain low-fat yogurt (200 g)" },
      { foodId: "usda-167762", grams: 120, display: "Fresh strawberries, halved (120 g)" },
      { foodId: "usda-173944", grams: 60, display: "½ banana, sliced (60 g)" },
      { foodId: "usda-170567", grams: 28, display: "Handful of raw almonds, roughly chopped (28 g)" },
      { foodId: "usda-168872", grams: 20, display: "2 tbsp oat bran (20 g)" },
    ],
    seasonings: ["¼ tsp cinnamon", "drop of vanilla extract", "optional drizzle of honey"],
    steps: [
      msg("Swirl cinnamon and vanilla into the cold yogurt in a wide bowl or jar."),
      msg("Layer in sliced strawberries, banana, and oat bran so every spoonful has fruit and creaminess."),
      msg("Finish with chopped almonds right before eating so they stay crisp."),
    ],
  },

  // ── LUNCH ──────────────────────────────────────────────────────────────────
  {
    id: "smashed-avocado-chicken-power-bowl",
    image: "./recipe-images/smashed-avocado-chicken-power-bowl.jpg",
    title: msg("Zesty Smashed Avocado & Chicken Power Bowl"),
    meal: "lunch",
    prepMinutes: 15,
    tagline: "Lemon-chili mashed avocado tossed through baby spinach with warm seasoned chicken, black beans, and sweet potato.",
    tags: ["meat"],
    ingredients: [
      { foodId: "usda-171477", grams: 120, display: "Roasted chicken breast, sliced (120 g)" },
      { foodId: "usda-168462", grams: 60, display: "2 cups baby spinach (60 g)" },
      { foodId: "usda-171705", grams: 75, display: "⅓–½ ripe avocado (75 g)" },
      { foodId: "usda-173735", grams: 86, display: "½ cup cooked black beans (86 g)" },
      { foodId: "usda-168483", grams: 90, display: "Roasted sweet potato cubes (90 g)" },
    ],
    seasonings: ["fresh lime or lemon juice", "chili flakes", "pinch of cumin", "sea salt & black pepper"],
    steps: [
      msg("Mash the avocado right in the bottom of your bowl with citrus juice, chili flakes, and sea salt to make an instant creamy dressing."),
      msg("Toss the baby spinach straight into the zesty avocado mash until evenly coated."),
      msg("Pile on warm sliced chicken breast, seasoned black beans, and sweet potato cubes."),
    ],
  },
  {
    id: "mediterranean-dense-bean-power-salad",
    image: "./recipe-images/mediterranean-dense-bean-power-salad.jpg",
    title: msg("Mediterranean Dense-Bean & Citrus Crunch Bowl"),
    meal: "lunch",
    prepMinutes: 10,
    tagline: "Lemon-oregano marinated chickpeas and black beans with crisp carrots, spinach, creamy avocado, and seeds.",
    tags: [],
    ingredients: [
      { foodId: "usda-173757", grams: 120, display: "¾ cup cooked chickpeas (120 g)" },
      { foodId: "usda-173735", grams: 86, display: "½ cup cooked black beans (86 g)" },
      { foodId: "usda-168462", grams: 50, display: "1½ cups baby spinach, roughly chopped (50 g)" },
      { foodId: "usda-170393", grams: 61, display: "1 medium carrot, diced or ribboned (61 g)" },
      { foodId: "usda-171705", grams: 60, display: "⅓ avocado, cubed (60 g)" },
      { foodId: "usda-170562", grams: 18, display: "1½ tbsp sunflower seeds (18 g)" },
    ],
    seasonings: ["1 tbsp olive oil", "juice of ½ lemon", "1 tsp dried oregano", "1 small grated garlic clove", "salt & pepper"],
    steps: [
      msg("Whisk olive oil, lemon juice, grated garlic, oregano, salt, and pepper in a mixing bowl."),
      msg("Add rinsed chickpeas, black beans, chopped carrots, and spinach; toss thoroughly so the beans soak up the lemon-herb dressing."),
      msg("Fold in diced avocado and toasted sunflower seeds right before serving."),
    ],
  },
  {
    id: "lemon-herb-tuna-avocado-tartine",
    image: "./recipe-images/lemon-herb-tuna-avocado-tartine.jpg",
    title: msg("Lemon-Herb Tuna & Avocado Whole-Wheat Tartine"),
    meal: "lunch",
    prepMinutes: 10,
    tagline: "Flaky tuna folded with creamy smashed avocado, lemon zest, and crisp veggies over crunchy whole-wheat toast.",
    tags: ["fish", "gluten"],
    ingredients: [
      { foodId: "usda-171986", grams: 110, display: "Drained light tuna in water (110 g)" },
      { foodId: "usda-171705", grams: 75, display: "⅓–½ ripe avocado (75 g)" },
      { foodId: "usda-172688", grams: 86, display: "2 slices whole-wheat bread, toasted (86 g)" },
      { foodId: "usda-168462", grams: 40, display: "Handful of fresh spinach (40 g)" },
      { foodId: "usda-170393", grams: 50, display: "Grated or thinly sliced carrot (50 g)" },
    ],
    seasonings: ["lemon juice & zest", "Dijon mustard", "black pepper & fresh dill or chives"],
    steps: [
      msg("Toast the whole-wheat bread until deeply crisp so it holds up to the topping."),
      msg("Fork-mash avocado with lemon juice, a dab of Dijon, and pepper, then gently fold in drained tuna and grated carrot."),
      msg("Layer fresh spinach onto the warm toast and pile the creamy lemon-herb tuna salad on top."),
    ],
  },
  {
    id: "savory-cottage-cheese-avocado-toast",
    image: "./recipe-images/savory-cottage-cheese-avocado-toast.jpg",
    title: msg("Whipped Cottage Cheese, Avocado & Egg Toast"),
    meal: "lunch",
    prepMinutes: 10,
    tagline: "Creamy cottage cheese spread on warm whole-wheat toast topped with avocado, sliced egg, spinach, and chili crisp.",
    tags: ["dairy", "eggs", "gluten"],
    ingredients: [
      { foodId: "usda-2346384", grams: 140, display: "⅔ cup cottage cheese (140 g)" },
      { foodId: "usda-172688", grams: 86, display: "2 slices whole-wheat bread, toasted (86 g)" },
      { foodId: "usda-171705", grams: 65, display: "⅓ ripe avocado, sliced (65 g)" },
      { foodId: "usda-173424", grams: 50, display: "1 large hard-boiled egg, sliced (50 g)" },
      { foodId: "usda-168462", grams: 35, display: "Handful of baby spinach (35 g)" },
    ],
    seasonings: ["crushed red pepper flakes", "squeeze of lemon", "flaky sea salt & cracked black pepper"],
    steps: [
      msg("Toast the whole-wheat bread until golden and crisp."),
      msg("Spread cottage cheese generously across both slices and tuck baby spinach on top."),
      msg("Fan sliced avocado and egg over the toast, then finish with lemon, chili flakes, and flaky salt."),
    ],
  },

  // ── DINNER ─────────────────────────────────────────────────────────────────
  {
    id: "garlic-herb-chicken-broccoli-sweet-potato",
    image: "./recipe-images/garlic-herb-chicken-broccoli-sweet-potato.jpg",
    title: msg("Garlic-Herb Chicken, Roasted Broccoli & Sweet Potato"),
    meal: "dinner",
    prepMinutes: 20,
    tagline: "Savory paprika-garlic chicken breast with caramelized sweet potato, lemony broccoli, and cool avocado.",
    tags: ["meat"],
    ingredients: [
      { foodId: "usda-171477", grams: 140, display: "Roasted chicken breast (140 g)" },
      { foodId: "usda-168483", grams: 150, display: "1 large baked sweet potato (150 g)" },
      { foodId: "usda-169967", grams: 130, display: "Tender-crisp cooked broccoli (130 g)" },
      { foodId: "usda-171705", grams: 60, display: "⅓ ripe avocado, sliced (60 g)" },
    ],
    seasonings: ["1 tsp olive oil", "garlic powder", "smoked paprika", "lemon wedge", "salt & pepper"],
    steps: [
      msg("Season chicken with garlic, paprika, salt, and pepper; roast or pan-sear until juicy and golden."),
      msg("Toss hot cooked broccoli with a drizzle of olive oil, fresh lemon juice, and cracked black pepper."),
      msg("Plate alongside warm baked sweet potato and cool avocado slices."),
    ],
  },
  {
    id: "crispy-lemon-garlic-tofu-broccoli-bowl",
    image: "./recipe-images/crispy-lemon-garlic-tofu-broccoli-bowl.jpg",
    title: msg("Crispy Lemon-Garlic Tofu & Broccoli Rice Bowl"),
    meal: "dinner",
    prepMinutes: 20,
    tagline: "Golden pan-crisped garlic tofu over nutty warm brown rice with bright broccoli, sweet carrots, and avocado.",
    tags: [],
    ingredients: [
      { foodId: "usda-172475", grams: 150, display: "Extra-firm tofu, cubed (150 g)" },
      { foodId: "usda-169704", grams: 160, display: "Warm cooked brown rice (160 g)" },
      { foodId: "usda-169967", grams: 120, display: "Steamed or roasted broccoli florets (120 g)" },
      { foodId: "usda-170393", grams: 60, display: "Shredded or ribboned carrot (60 g)" },
      { foodId: "usda-171705", grams: 50, display: "¼ avocado, sliced (50 g)" },
    ],
    seasonings: ["1 tsp sesame or olive oil", "tamari (gluten-free) or lemon juice", "grated ginger & garlic", "chili flakes"],
    steps: [
      msg("Pat tofu dry, toss with garlic, ginger, and a splash of oil, and pan-sear or roast until crisp and golden on the edges."),
      msg("Warm the brown rice in a deep bowl and arrange bright green broccoli and crisp carrot ribbons over top."),
      msg("Top with crispy tofu, sliced avocado, a squeeze of lemon, and chili flakes."),
    ],
  },
  {
    id: "spiced-lentil-spinach-baked-potato-bowl",
    image: "./recipe-images/spiced-lentil-spinach-baked-potato-bowl.jpg",
    title: msg("Spiced Lentil, Spinach & Fluffy Baked Potato Bowl"),
    meal: "dinner",
    prepMinutes: 20,
    tagline: "Cozy cumin-and-turmeric lentils folded with spinach and broccoli over a crisp-skinned baked potato.",
    tags: [],
    ingredients: [
      { foodId: "usda-172421", grams: 160, display: "Warm cooked lentils (160 g)" },
      { foodId: "usda-170093", grams: 173, display: "1 medium baked potato with skin (173 g)" },
      { foodId: "usda-168462", grams: 60, display: "2 cups baby spinach (60 g)" },
      { foodId: "usda-169967", grams: 91, display: "Cooked broccoli florets (91 g)" },
      { foodId: "usda-170562", grams: 15, display: "1½ tbsp toasted sunflower seeds (15 g)" },
    ],
    seasonings: ["½ tsp ground cumin", "¼ tsp turmeric", "garlic", "lemon juice", "sea salt & cracked pepper"],
    steps: [
      msg("Simmer cooked lentils for 4 minutes with cumin, turmeric, garlic, and a splash of water until saucy and fragrant."),
      msg("Fold baby spinach straight into the hot lentils so it wilts gently."),
      msg("Split open the hot baked potato, fluff the inside with a fork, spoon the spiced lentils and broccoli over top, and finish with lemon and toasted sunflower seeds."),
    ],
  },
  {
    id: "loaded-cheddar-black-bean-sweet-potato",
    image: "./recipe-images/loaded-cheddar-black-bean-sweet-potato.jpg",
    title: msg("Loaded Cheddar, Black Bean & Broccoli Sweet Potato"),
    meal: "dinner",
    prepMinutes: 15,
    tagline: "Caramelized baked sweet potato stuffed with smoky lime black beans, melted sharp cheddar, broccoli, and avocado.",
    tags: ["dairy"],
    ingredients: [
      { foodId: "usda-168483", grams: 170, display: "1 large baked sweet potato (170 g)" },
      { foodId: "usda-173735", grams: 120, display: "¾ cup cooked black beans (120 g)" },
      { foodId: "usda-173414", grams: 35, display: "Sharp cheddar cheese, shredded (35 g)" },
      { foodId: "usda-169967", grams: 91, display: "Cooked broccoli florets, chopped (91 g)" },
      { foodId: "usda-171705", grams: 50, display: "¼ avocado, diced (50 g)" },
    ],
    seasonings: ["½ tsp chili powder", "½ tsp cumin", "fresh lime juice", "salt & pepper"],
    steps: [
      msg("Warm black beans with chili powder, cumin, and a squeeze of lime for 3 minutes."),
      msg("Slice open the hot baked sweet potato, fluff gently, and tuck in shredded cheddar so it melts into the warm center."),
      msg("Load with the smoky black beans, chopped broccoli, and cool diced avocado."),
    ],
  },

  // ── SNACKS ─────────────────────────────────────────────────────────────────
  {
    id: "crispy-spiced-chickpeas-citrus-plate",
    image: "./recipe-images/crispy-spiced-chickpeas-citrus-plate.jpg",
    title: msg("Crispy Turmeric Chickpeas & Citrus Crunch Plate"),
    meal: "snacks",
    prepMinutes: 15,
    tagline: "Golden roasted spiced chickpeas paired with sweet juicy orange wedges and crisp raw carrot sticks.",
    tags: [],
    ingredients: [
      { foodId: "usda-173757", grams: 90, display: "½ cup+ chickpeas, roasted crisp (90 g)" },
      { foodId: "usda-169097", grams: 131, display: "1 medium fresh orange, wedged (131 g)" },
      { foodId: "usda-170393", grams: 61, display: "1 medium carrot, cut into sticks (61 g)" },
    ],
    seasonings: ["½ tsp olive oil", "½ tsp turmeric", "garlic powder", "flaky sea salt"],
    steps: [
      msg("Pat cooked chickpeas dry, toss with olive oil, turmeric, garlic powder, and salt, and crisp in a hot oven or air fryer for 12–15 minutes."),
      msg("Slice the orange into wedges and cut the carrot into crisp sticks while the chickpeas cool slightly."),
      msg("Serve together for a sweet, salty, crunchy high-vitamin-C snack."),
    ],
  },
  {
    id: "apple-peanut-butter-cinnamon-crunch",
    image: "./recipe-images/apple-peanut-butter-cinnamon-crunch.jpg",
    title: msg("Crisp Apple Slices with Peanut Butter & Seed Crunch"),
    meal: "snacks",
    prepMinutes: 3,
    tagline: "Cold crisp apple slices with creamy peanut butter, toasted sunflower seeds, and a dusting of cinnamon.",
    tags: ["peanuts"],
    ingredients: [
      { foodId: "usda-171688", grams: 182, display: "1 medium crisp apple with skin, sliced (182 g)" },
      { foodId: "usda-172470", grams: 32, display: "2 tbsp smooth peanut butter (32 g)" },
      { foodId: "usda-170562", grams: 14, display: "1 tbsp toasted sunflower seeds (14 g)" },
    ],
    seasonings: ["pinch of ground cinnamon", "tiny pinch of flaky sea salt"],
    steps: [
      msg("Slice a chilled apple into crisp wedges, leaving the nutrient-rich skin on."),
      msg("Spoon smooth peanut butter beside the slices, sprinkle with toasted sunflower seeds, cinnamon, and a tiny pinch of flaky salt."),
      msg("Dip and crunch — zero cooking required."),
    ],
  },
  {
    id: "berry-almond-yogurt-cup",
    image: "./recipe-images/berry-almond-yogurt-cup.jpg",
    title: msg("Fresh Strawberry & Crunchy Almond Yogurt Cup"),
    meal: "snacks",
    prepMinutes: 3,
    tagline: "Chilled plain yogurt topped with juicy strawberries, raw almonds, and warm cinnamon.",
    tags: ["dairy", "treeNuts"],
    ingredients: [
      { foodId: "usda-170886", grams: 170, display: "Plain low-fat yogurt (170 g)" },
      { foodId: "usda-167762", grams: 100, display: "Fresh strawberries, diced (100 g)" },
      { foodId: "usda-170567", grams: 22, display: "Chopped raw almonds (22 g)" },
    ],
    seasonings: ["pinch of cinnamon", "drop of vanilla extract"],
    steps: [
      msg("Scoop chilled yogurt into a small bowl and stir in a drop of vanilla."),
      msg("Top with diced fresh strawberries, chopped raw almonds, and a light dusting of cinnamon."),
    ],
  },
  {
    id: "avocado-seed-strawberry-snack-bowl",
    image: "./recipe-images/avocado-seed-strawberry-snack-bowl.jpg",
    title: msg("Zesty Avocado, Toasted Seed & Berry Snack Plate"),
    meal: "snacks",
    prepMinutes: 5,
    tagline: "Lime-salted avocado cubes, crunchy toasted sunflower seeds, sweet strawberries, and chilled soy milk.",
    tags: [],
    ingredients: [
      { foodId: "usda-171705", grams: 75, display: "⅓–½ ripe avocado, cubed (75 g)" },
      { foodId: "usda-167762", grams: 120, display: "Fresh strawberries (120 g)" },
      { foodId: "usda-170562", grams: 24, display: "2 tbsp toasted sunflower seeds (24 g)" },
      { foodId: "usda-1999630", grams: 180, display: "¾ cup chilled fortified soy milk (180 g)" },
    ],
    seasonings: ["squeeze of fresh lime", "flaky sea salt", "optional cracked pepper on avocado"],
    steps: [
      msg("Cube the avocado into a small bowl and toss lightly with lime juice and flaky sea salt."),
      msg("Scatter toasted sunflower seeds over the avocado for savory crunch."),
      msg("Pair with sweet fresh strawberries and a cold glass of fortified soy milk."),
    ],
  },
] as const;
