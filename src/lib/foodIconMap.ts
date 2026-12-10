// Food to icon mapping for the Mike v7 food tiles.
//
// A typed port of the rules in qa/food-icon-map.mjs (the audit generator), with
// Fin's batch 1 decisions applied: game meat merges into beef-steak, cauliflower
// is a mixed vegetable, and the known misfires are fixed. Pure and browser-safe:
// no imports, no catalogue. First rule that matches wins; a food no rule
// matches falls back to the meal plate.

export type FoodIconGroup = string;

export interface FoodIconDef {
  id: FoodIconId;
  group: FoodIconGroup;
  description: string;
}

const ICON_TABLE = [
  // Grains and breads
  ["oats", "Grains & breads", "Oats, porridge, oatmeal"],
  ["cereal", "Grains & breads", "Ready-to-eat cereal"],
  ["grain-bowl", "Grains & breads", "Cooked grains, flour, starch, baking"],
  ["rice-bowl", "Grains & breads", "Rice (white, brown, wild, risotto)"],
  ["bread-loaf", "Grains & breads", "Sliced bread, toast, cornbread, croutons"],
  ["bread-roll", "Grains & breads", "Rolls, buns, bagels, biscuits, English muffins"],
  ["flatbread", "Grains & breads", "Tortilla, pita, naan, roti, matzo"],
  ["pancake", "Grains & breads", "Pancakes, waffles, crepes, French toast"],
  ["croissant", "Grains & breads", "Croissant, danish, pastry, scone"],
  ["cracker", "Grains & breads", "Crackers, pretzels, rice cakes"],
  // Pasta and noodles
  ["pasta-long", "Pasta & noodles", "Spaghetti, linguine, fettuccine"],
  ["pasta-short", "Pasta & noodles", "Penne, macaroni, shells, lasagna"],
  ["noodle-bowl", "Pasta & noodles", "Ramen, udon, soba, rice and egg noodles"],
  // Sushi and Asian
  ["sushi", "Sushi & Asian", "Sushi, sashimi, nori and seaweed"],
  ["dumpling", "Sushi & Asian", "Dumplings, ravioli, spring and egg rolls"],
  // Seafood
  ["fish-fillet", "Seafood", "White fish fillet (cod, tilapia, haddock, generic fish)"],
  ["fish-steak", "Seafood", "Pink or dark steak (salmon, trout, tuna)"],
  ["fish-small", "Seafood", "Small fish (sardine, anchovy, herring, mackerel)"],
  ["shrimp", "Seafood", "Shrimp, prawns"],
  ["crab-lobster", "Seafood", "Crab, lobster, crayfish"],
  ["shellfish", "Seafood", "Clams, mussels, oysters, scallops, squid"],
  // Poultry
  ["chicken-drumstick", "Poultry", "Chicken or turkey leg, thigh, wing, whole bird"],
  ["chicken-breast", "Poultry", "Chicken or turkey breast, tenders, nuggets"],
  ["duck-goose", "Poultry", "Duck, goose, quail, game birds"],
  // Red meat
  ["beef-steak", "Red meat", "Beef cut, steak, roast, veal, venison, bison, game, generic meat"],
  ["beef-ground", "Red meat", "Ground meat, patties, meatballs"],
  ["pork-chop", "Red meat", "Pork chop, rib, loin"],
  ["lamb-chop", "Red meat", "Lamb, mutton, goat"],
  ["bacon", "Red meat", "Bacon, pancetta"],
  ["sausage", "Red meat", "Sausage, frankfurter, hot dog, bratwurst"],
  ["deli-meat", "Red meat", "Ham, salami, bologna, jerky"],
  ["organ-meat", "Red meat", "Liver, kidney, heart, tripe"],
  // Eggs
  ["egg", "Eggs", "Eggs, omelet, quiche"],
  // Dairy
  ["milk-glass", "Dairy", "Milk, buttermilk, dry milk, whey"],
  ["yogurt-cup", "Dairy", "Yogurt, kefir, skyr"],
  ["cream-pot", "Dairy", "Cream, sour cream, whipped topping"],
  ["butter", "Dairy", "Butter, ghee, margarine"],
  ["plant-milk", "Dairy", "Soy, almond, oat, rice, coconut milk"],
  // Cheese
  ["cheese-hard", "Cheese", "Hard cheese (cheddar, parmesan, swiss)"],
  ["cheese-soft", "Cheese", "Soft cheese (brie, blue, cream cheese)"],
  ["cheese-fresh", "Cheese", "Fresh cheese (cottage, ricotta, feta, mozzarella)"],
  ["cheese-slice", "Cheese", "Processed cheese, slices, spread"],
  // Fruit
  ["apple-pear", "Fruit", "Apple, pear, quince"],
  ["banana", "Fruit", "Banana, plantain"],
  ["citrus-orange", "Fruit", "Orange, tangerine, mandarin, grapefruit"],
  ["citrus-lemon", "Fruit", "Lemon, lime"],
  ["berries-blue", "Fruit", "Blueberry, huckleberry"],
  ["berries-red", "Fruit", "Strawberry, raspberry, blackberry, cranberry"],
  ["grape", "Fruit", "Grapes"],
  ["stone-fruit", "Fruit", "Peach, apricot, nectarine, plum, cherry"],
  ["melon", "Fruit", "Watermelon, cantaloupe, honeydew"],
  ["pineapple", "Fruit", "Pineapple"],
  ["tropical", "Fruit", "Mango, papaya, guava, lychee, pomegranate"],
  ["kiwi", "Fruit", "Kiwi"],
  ["avocado", "Fruit", "Avocado, guacamole"],
  ["coconut", "Fruit", "Coconut flesh"],
  ["dried-fruit", "Fruit", "Raisins, dates, figs, prunes, dried fruit"],
  ["fruit-mixed", "Fruit", "Fruit salad, cocktail, mixed or generic fruit"],
  // Vegetables
  ["leafy-green", "Vegetables", "Lettuce, spinach, kale, cabbage, bok choy"],
  ["broccoli", "Vegetables", "Broccoli, broccolini, rapini"],
  ["tomato", "Vegetables", "Tomato, tomatillo"],
  ["cucumber-celery", "Vegetables", "Cucumber, pickles, celery, fennel"],
  ["carrot", "Vegetables", "Carrot"],
  ["potato", "Vegetables", "Potato, sweet potato, yam, cassava, taro"],
  ["onion", "Vegetables", "Onion, leek, shallot, garlic, scallion"],
  ["pepper", "Vegetables", "Bell and chili peppers, jalapeño"],
  ["eggplant", "Vegetables", "Eggplant"],
  ["squash", "Vegetables", "Zucchini, summer and winter squash, pumpkin"],
  ["corn", "Vegetables", "Sweet corn, hominy"],
  ["mushroom", "Vegetables", "Mushrooms"],
  ["asparagus", "Vegetables", "Asparagus"],
  ["green-pod", "Vegetables", "Green beans, peas, edamame, okra"],
  ["beet-root", "Vegetables", "Beet, turnip, parsnip, radish, rutabaga"],
  ["veg-mixed", "Vegetables", "Mixed or generic vegetables, cauliflower, artichoke, bamboo shoots"],
  // Legumes
  ["beans", "Legumes", "Kidney, black, pinto, navy, baked and refried beans"],
  ["lentil", "Legumes", "Lentils, split peas, dal, mung"],
  ["chickpea", "Legumes", "Chickpeas, hummus, falafel"],
  ["tofu", "Legumes", "Tofu, tempeh, seitan"],
  // Nuts and seeds
  ["almond", "Nuts & seeds", "Almonds"],
  ["peanut", "Nuts & seeds", "Peanuts"],
  ["mixed-nuts", "Nuts & seeds", "Walnut, pecan, cashew, pistachio, mixed nuts"],
  ["nut-butter", "Nuts & seeds", "Peanut, almond and other nut butters, tahini"],
  ["seeds", "Nuts & seeds", "Chia, flax, sunflower, pumpkin, sesame seeds"],
  // Snacks
  ["chips", "Snacks", "Potato, tortilla and corn chips, pork rinds"],
  ["popcorn", "Snacks", "Popcorn"],
  ["granola-bar", "Snacks", "Granola, cereal and protein bars"],
  // Sweets
  ["cookie", "Sweets", "Cookies, biscotti, wafers"],
  ["cake", "Sweets", "Cake, cupcake, brownie, muffin"],
  ["donut", "Sweets", "Donut, cruller, beignet"],
  ["pie", "Sweets", "Pie, tart, cobbler"],
  ["chocolate", "Sweets", "Chocolate, cocoa, candy bars"],
  ["candy", "Sweets", "Candy, gummies, marshmallow, toffee, gum"],
  ["ice-cream", "Sweets", "Ice cream, frozen yogurt, sorbet, popsicle"],
  ["pudding", "Sweets", "Pudding, custard, gelatin, mousse"],
  ["honey-syrup", "Sweets", "Honey, syrup, jam, jelly, sugar"],
  // Drinks
  ["water", "Drinks", "Water, sparkling water"],
  ["coffee", "Drinks", "Coffee, espresso, latte"],
  ["tea", "Drinks", "Tea, matcha, chai"],
  ["juice", "Drinks", "Fruit and vegetable juice, lemonade"],
  ["soda", "Drinks", "Soda, cola, sports and energy drinks"],
  ["beer", "Drinks", "Beer, ale, cider"],
  ["wine", "Drinks", "Wine, spirits, cocktails"],
  ["smoothie", "Drinks", "Smoothie, milkshake, protein shake"],
  // Baby
  ["baby-food", "Baby", "Baby food, infant cereal"],
  ["formula", "Baby", "Infant formula"],
  // Prepared meals
  ["sandwich", "Prepared meals", "Sandwich, sub, panini"],
  ["burger", "Prepared meals", "Burger, hamburger"],
  ["pizza", "Prepared meals", "Pizza, calzone"],
  ["taco", "Prepared meals", "Taco, burrito, quesadilla, enchilada"],
  ["soup", "Prepared meals", "Soup, broth, chowder"],
  ["salad", "Prepared meals", "Salad, coleslaw"],
  ["stew-curry", "Prepared meals", "Stew, chili, curry, casserole, goulash"],
  ["fries", "Prepared meals", "French fries, hash browns, onion rings"],
  ["meal-plate", "Prepared meals", "Generic plated meal or dish (fallback)"],
  // Condiments and fats
  ["oil", "Condiments & fats", "Cooking oils, lard, shortening"],
  ["sauce", "Condiments & fats", "Sauce, ketchup, mayo, dressing, mustard, vinegar"],
  ["herb-spice", "Condiments & fats", "Herbs, spices, salt, pepper (black), vanilla"],
] as const;

export type FoodIconId = (typeof ICON_TABLE)[number][0];

export const FOOD_ICONS: readonly FoodIconDef[] = ICON_TABLE.map(([id, group, description]) => ({ id, group, description }));

/** Icon id to its category label (the audit's 19 categories). */
export const ICON_GROUP: Readonly<Record<FoodIconId, FoodIconGroup>> = Object.fromEntries(
  FOOD_ICONS.map((icon) => [icon.id, icon.group]),
) as Record<FoodIconId, FoodIconGroup>;

const ICON_IDS: ReadonlySet<string> = new Set(FOOD_ICONS.map((icon) => icon.id));

// Rules: first match wins. Ordered from dish-level and condiment words down to
// ingredient words, so "salad dressing" is a sauce before it is a salad, "oat
// milk" is milk before it is oats, and "chicken soup" is soup.
const RULES: ReadonlyArray<readonly [FoodIconId, RegExp]> = [
  // Brand and specialist baby foods first.
  // Names the general rules below would misfile: poultry giblets are poultry, liver cheese is a deli meat,
  // banana melon is a melon, a crabapple is an apple.
  ["chicken-drumstick", /^(?=.*\b(?:chicken|turkey)\b)(?=.*\b(?:giblets?|liver|hearts?|gizzards?)\b)/],
  ["deli-meat", /\bliver cheese\b/],
  ["melon", /\bmelon, banana\b|\bbanana melon\b/],
  ["apple-pear", /\bcrab ?apples?\b/],
  ["baby-food", /\bbaby ?food|\binfant cereal|\bbabyfood/],
  ["formula", /\bformula\b|\bfollow-?on formula|\bnutritional formula/],
  ["cereal", /\bcereals?\b(?!.*\bbars?\b)|\bcorn flakes?|\bcornflakes|\bmuesli|\bgranola\b(?! bars?)|\bshredded wheat|\bpuffed (?:rice|wheat|corn|millet)|\bcrispy rice|\brice krispies|\bbran flakes|\bcheerios/],
  // Mixed fruit before fruit, salad and drinks ("fruit cocktail" is not a cocktail).
  ["fruit-mixed", /\bfruit (?:salads?|cocktails?|cups?|medleys?|mix|mixes|bowls?|blends?)|\bmixed fruit|\bfruit, mixed/],
  // Condiments: "salad dressing" is a sauce before it is a salad.
  ["sauce", /\bsauces?\b|\bketchup|\bcatsup|\bmayonnaise|\bmayo\b|\bdressings?\b|\bgravy|\bvinegar|\bsalsa|\bmarinade|\bpesto|\bhoisin|\bteriyaki|\bsriracha|\bhot sauce|\brelish|\bchutney|\baioli|\bhollandaise|\bmustard\b(?! greens| seed| powder)|\bdips?\b|\bcondiments?/],
  // Margarine and spreads read as butter, whatever oil they are made from.
  ["butter", /\bmargarine/],
  ["oil", /\boils?\b(?!-)|\blard\b|\bshortening\b|\btallow\b|\bdrippings?\b|\bcooking spray|\bfat, (?:animal|vegetable|cooking)/],
  // Named dishes.
  ["sushi", /\bsushi\b|\bnigiri|\bmakizushi|\bsashimi|\bcalifornia roll|\bseaweed\b|\bnori\b|\bkelp\b|\bwakame|\bdulse\b|\bspirulina|\bhijiki/],
  ["burger", /\bburgers?\b(?! king)|\bquarter pounder|\bhamburgers?\b|\bcheeseburgers?\b|\bbig mac\b|\bwhopper|\bsliders?\b|\bclassic double\b|\bdouble stack\b|\bhot 'n juicy|\bdave's/],
  ["sandwich", /\bsandwich|\bmcmuffin|\bcroissan'?wich|\bhoagie|\bsubmarine|\bpanini|\bsubway\b|\bsubs?\b|\bgyros?\b|\bbanh mi|\bcroque/],
  ["pizza", /\bpizzas?\b|\bcalzone|\bstromboli/],
  ["taco", /\btacos?\b|\bburritos?\b|\bquesadillas?\b|\benchiladas?\b|\bfajitas?\b|\btamales?\b|\btaquitos?\b|\bchimichang|\bwraps?\b/],
  ["pancake", /\bpancakes?\b|\bwaffles?\b|\bcrepes?\b|\bhotcakes?|\bflapjacks?|\bblinis?\b|\bfrench toast|\bpikelets?|\bfritters?\b/],
  ["dumpling", /\bdumplings?\b|\bravioli|\bgyoza|\bwontons?\b|\bpierogi|\bpot ?stickers?|\bspring rolls?|\begg rolls?|\bsamosas?|\bempanadas?|\bpasties?\b|\bpiroshki|\bbao\b|\bmantou|\bdim sum/],
  ["fries", /\bfries\b|\bhush ?puppies|\bfrench fried|\bfrench fries|\bhash ?browns?|\bwedges?\b|\btater tots?|\bonion rings?|\bpotato sticks?|\bmozzarella (?:cheese )?sticks?\b|\bfried mozzarella\b/],
  ["salad", /\bsalads?\b|\bcoleslaw|\bcole slaw|\bslaw\b/],
  ["soup", /\bsoups?\b|\bbroth\b|\bbouillon|\bconsomm|\bchowder|\bbisque|\bgazpacho/],
  ["smoothie", /\bsmoothies?\b|\bmilk ?shakes?\b|\bshakes?\b|\bprotein shakes?|\bfrappes?\b|\bfrappuccino|\bmalted\b|\bdrink mix\b|\bensure\b|\bboost\b|\bready-to-drink\b|\bprotein (?:powder|supplement)|\bnutritional supplement|\btoddler drink|\bmalt powder|\bovaltine|\bmeal replacement|\bmuscle milk|\bslimfast/],
  ["yogurt-cup", /\byogh?urt\b|\bkefir\b|\blabneh\b|\bskyr\b|\bquark\b/],
  ["plant-milk", /\b(?:soy|soya|almond|oat|rice|coconut|cashew|hemp|pea|flax|plant|macadamia)\s?(?:milk|beverage|drink)\b|\bsoymilk\b|\bsoy ?milk\b|\bsilk\b|\bcoconut (?:milk|cream)\b|\bnon-?dairy\b|\bhorchata/],
  // Sweet baked goods before spices, so "cinnamon rolls" is a croissant.
  // Wafers: which rule they hit decides the icon. Rye "crackers, wafers" are crackers, an
  // ice cream cone is not a cookie, candy bars built on wafers are chocolate, a cookie-type
  // pie crust is a crust. Plain wafers (vanilla, sugar, gluten free) stay cookies below.
  ["cracker", /^crackers?,/],
  ["ice-cream", /\bice cream cones?\b|\bfrosty\b/],
  ["chocolate", /^candies,.*\bwafers?\b|\bkit ?kat\b/],
  ["pie", /^pie crust\b/],
  ["cake", /(?<!rice )\bcakes?\b|\bcupcakes?|\bbrownies?\b|(?<!english )\bmuffins?\b|\bcheesecakes?|\bpound cake|\bsponge cake|\bbundt|\bpanettone|\bcannolis?|\bshortcake|\bcake mix/],
  ["cookie", /\bcookies?\b|\bshortbread|\bbiscotti|\bmacarons?\b|\bwafers?\b|\bladyfingers?|\bgraham/],
  ["donut", /\bdonuts?\b|\bdoughnuts?\b|\bcrullers?|\bbeignets?|\bdonettes?/],
  ["pudding", /\bpuddings?\b|\bcustards?\b|\bflan\b|\bgelatins?\b|\bpectin|\bjell-?o\b|\bmousse|^tapioca|\btapioca pudding|\brennin|\bpanna cotta|\bblancmange|\bcr[eè]me br[uû]l|\bcreme caramel/],
  ["croissant", /\bcroissants?\b|\bphyllo|\bfilo dough|\bdanish\b|\bpastr(?:y|ies)\b|\bstrudels?\b|\bpuff pastr|\béclairs?\b|\beclairs?\b|\bpopovers?\b|\bscones?\b|\btoaster pastr|\bsweet rolls?\b|\bcream puffs?|\bcinnamon rolls?|\bturnovers?\b/],
  ["pie", /\bpies?\b|\btarts?\b(?!.*\bdried)|\bcobbler|\bpie crust|\bgalette|\bclafoutis/],
  ["milk-glass", /\bmilk, chocolate|\bchocolate milk|\bchocolate drink/],
  // Ice cream and frozen novelties before chocolate and candy ("chocolate caramel ice cream").
  ["ice-cream", /\bice ?creams?\b|\bfrozen (?:yogh?urt|custard|novelt|dessert|dairy)|\bsherbets?\b|\bsorbets?\b|\bgelato|\bpopsicles?|\bfreezer pops?|\bice pops?|\bkulfi|\bsundaes?|\bsoft serve|\bmilk dessert, frozen/],
  // Named bars before chocolate and candy ("granola bar, chocolate coated"); the broad bar rule stays below.
  ["granola-bar", /\bgranola bars?\b|\bformulated bars?\b|\bnutrition bars?\b|\bprotein bars?\b|\benergy bars?\b|\bsnack bars?\b|\bcereal bars?\b/],
  ["chocolate", /\bchocolates?\b|\bcocoa\b|\bcacao|\bcandy bars?\b|\bbon ?bons?|\bcarob/],
  ["popcorn", /\bpopcorn\b/],
  ["candy", /\bcandy\b|\bcandies\b|\bgumm(?:y|ies)\b|\bmarshmallows?\b|\bjelly beans?|\blicorice|\bliquorice|\blollipops?|\btoffee|\bcaramels?\b|\bfudge\b|\bnougat|\bmints?\b|\bbutterscotch|\bjawbreakers?|\bchewing gum|\bpraline|\bfruit snacks?|\bfruit roll|\bfruit leather|\bbrittle\b/],
  // Named flatbreads that USDA files under "Bread," before the loaf rule.
  ["flatbread", /^bread, (?:pita|naan|chapati|paratha|roti|lavash|flatbread)|\bfrybread/],
  ["bread-loaf", /\bbreads?\b|\btoast\b|\bsourdough|\bbrioche\b|\bpumpernickel|\brye\b(?! flour)|\bciabatta|\bfocaccia|\bchallah|\bcornbread|\bstuffing|\bsandwich bread|\bbreadsticks?|\bbread ?pudding|\bfrench loaf/],
  ["bread-roll", /(?<!cube )\brolls?\b|\bbuns?\b|\bbagels?\b|\bbiscuits?\b|\bcrumpets?\b|\benglish muffins?|\bkaiser|\bdinner rolls?|\bhamburger buns?|\bhot dog buns?|\bsubroll/],
  ["honey-syrup", /\bhoney\b|\bdulce de leche|\bsyrups?\b|\bmaple\b|\bjams?\b|\bjellies\b|\bjelly\b|\bpreserves\b|\bmarmalade|\bmolasses|^sugars?\b|\bsweetener|\bagave\b|\bfruit spread|\bdextrose|\bfrostings?\b|\bicing\b/],
  // Drinks before dairy and fruit ("orange juice", "milk shake").
  ["juice", /\bjuices?\b|\bnectars?\b|\blemonades?\b|\bpunch\b|\bkool-?aid|\bades?\b|\blemonad\w*|\blimeade/],
  ["soda", /\bsodas?\b|\bcolas?\b|\bsoft drinks?\b|\bpop\b|\benergy drinks?|\bsports drinks?|\bgatorade|\bpowerade|\bflavored water|\bginger ?ale|\broot beer|\btonic\b|\bsparkling(?! water)\b|\bcream soda|\bkombucha|\bclub soda|\bseltzer|\belectrolyte solution|\bpedialyte|\bfluid replacement/],
  ["beer", /\bbeers?\b|\bales?\b|\blagers?\b|\bstouts?\b|\bpilsners?\b|\bciders?\b|\bmalt liquor|\bmalt beverage|\bhard seltzer/],
  ["wine", /\bwines?\b|\bliquors?\b|\bwhisk(?:e)?y\b|\bbourbon|\bvodka|\brum\b|\bgin\b|\btequila|\bbrandy|\bcognac|(?<!shrimp )\bcocktails?\b|\bmargaritas?|\bsangria|\bmartinis?\b|\bspirits\b|\bsake\b|\bmead\b|\bliqueurs?|\bvermouth|\bchampagne|\bprosecco|\bmojitos?|\bdaiquiri|\bschnapps|\bgrappa|\bmoonshine|\bpi[nñ]a colada|\bcr[eè]me de (?:menthe|cacao)/],
  ["coffee", /\bcoffees?\b|\bespresso|\bcappuccino|\blatte\b|\bmocha\b|\bmacchiato|\bcold brew|\bcaf[eé]\b|\bcaffe\b/],
  ["tea", /\bteas?\b|\bchai\b|\bmatcha|\bherbal tea|\bgreen tea|\bblack tea|\bbrewed tea/],
  ["water", /^water(?:,|$)|\bwater, |\bbottled water|\btap water|\bmineral water|\bspring water|\bcoconut water|\bsparkling water|\bdrinking water/],
  // Spices before peppers, vegetables and meats ("pepper, black" is a spice).
  ["herb-spice", /^(?:spices?|herbs?|seasonings?|salt|pepper|black pepper|white pepper|cinnamon(?! (?:buns?|rolls?|toast))|cumin|paprika|oregano|basil|parsley|cilantro|thyme|rosemary|sage|dill|mint|curry powder|vanilla|vanilla extract|nutmeg|cloves?|turmeric|saffron|bay leaves?|chives?|ginger|cayenne|chili powder|garlic powder|onion powder|coriander|cardamom|mustard seed|mustard powder|fennel seed|caraway|sumac|zaatar|garam masala|five spice|marjoram|tarragon|peppermint|spearmint)\b/],
  // Snacks.
  ["popcorn", /\bpopcorn\b/],
  ["chips", /\bchips?\b|\bsunchips|\bcrisps?\b|\bfrites\b|\bpork rinds?|\bcracklings|\bcorn nuts|\bsnack mix|\bnachos?\b|\bcornnuts?/],
  ["granola-bar", /\bgranola\b(?! cereal)|\bcereal bars?|\bnutrition bars?|\bprotein bars?|\benergy bars?|\bsnack bars?|\bformulated bars?|\bbars?\b/],
  ["cracker", /\bcrackers?\b(?! barrel)|\bcrispbreads?|\bcrisp bread|\brice cakes?|\bsaltines?|\bcroutons?|\bpretzels?\b|\bwheat thins?|\brusk|\bzwieback|\bmelba/],
  // Seafood before eggs and meat ("fish, whitefish, eggs" is fish).
  ["shrimp", /\bshrimps?\b|\bprawns?\b/],
  ["crab-lobster", /\bcrabs?\b|\blobsters?\b|\bcrayfish|\bcrawfish|\bcrustaceans?\b/],
  ["shellfish", /\bclams?\b|\bmussels?\b|\boysters?\b|\bscallops?\b|\bmollusks?\b|\bmollusc|\bcockles?|\bwhelks?|\babalone|\bconchs?\b|\bsquid\b|\boctopus|\bcalamari|\bcuttlefish|\bcephalopod|\bgeoduck|\bperiwinkle|\bjellyfish|\btunicates?\b|\bascidians?\b|\boopah\b/],
  ["fish-small", /\bsardines?\b|\banchov(?:y|ies)|\bherrings?\b|\bsmelts?\b|\bmackerel|\bsprats?\b|\bkipper|\bbrisling|\bbloater|\bcaviar|\bfish roe|\broe\b/],
  ["fish-steak", /\bsalmon\b|\btrout\b|\btuna\b|\bswordfish|\bmahi|\bbonito|\bsablefish|\bsturgeon|\bshark\b|\bmarlin|\bamberjack|\bbluefish|\bbarracuda|\bwahoo|\bbluefin/],
  ["fish-fillet", /\bcod\b|\btilapia|\bhaddock|\bpollock|\bpollack|\bhalibut|\bsole\b|\bflounder|\bcatfish|\bbass\b|\bperch\b|\bsnapper|\bwhitefish|\bgrouper|\bhake\b|\bpike\b|\bcarp\b|\bpompano|\bmullet|\bbream|\bturbot|\bsunfish|\bbowfin|\bpaddlefish|\bpanfish|\bbuffalofish|\bseafood|\bfish ?sticks|\bfish\b/],
  // Vegetable and herb words that also sit inside other names.
  ["mushroom", /\bmushrooms?\b|\bshiitake|\bportobello|\bchanterelle|\bmorels?\b|\benoki|\btruffles?\b|\bchampignons?|\boyster mushrooms?|\bjew'?s ear|\bpepeao|\bfungi\b|\bcloud ears?/],
  ["pepper", /\bpeppers?\b|\bjalape|\bserrano|\bpoblano|\bhabanero|\bcapsicum|\bpimientos?|\bpeppercini|\bbanana peppers?|\bhot peppers?|\bchili peppers?/],
  // Stews before meats and poultry ("chicken curry" is a curry).
  ["stew-curry", /\bstews?\b|\bcurry\b|\bcurries\b|\bchili\b(?!,? ?(?:pepper|powder|sauce))|\bchilli\b|\bgoulash|\bhot ?pot\b|\bragout|\bgumbo|\bjambalaya|\bcasseroles?\b|\bbiryani|\bmasala\b|\bvindaloo|\bkorma|\btagine|\bmole\b|\bpot pie|\bpot roast|\bstroganoff|\bpaella|\bmeat ?loaf/],
  // Breads.
  ["flatbread", /\btortillas?\b|\bpitas?\b|\bnaan\b|\bchapati|\bchapathi|\broti\b|\bparatha|\bflatbreads?|\bmatzo|\bmatzah|\blavash|\bpuris?\b|\bbhatura|\bgordita|\bsopes?\b|\btostadas?\b|\bpupusas?\b|\barepas?\b|\bkulcha|\bpapad/],
  // Dairy milks go before cereal and oats ("oat milk" is not oats).
  ["oats", /\boats?\b|\boatmeal|\boat bran|\bporridge|\bgrits?\b|\bcream of (?:wheat|rice|oat)/],
  // Pasta and noodles before eggs and cheese ("pasta made with egg", "macaroni and cheese").
  ["pasta-long", /\bspaghetti\b|\blinguine|\bfettuccine|\bfettucini|\bfettuccini|\bangel hair|\bcapellini|\bpappardelle|\btagliatelle|\bvermicelli|\bbucatini|\bcappelletti|\bpasta\b/],
  ["pasta-short", /\bmacaroni|\bpenne|\brotini|\bfusilli|\brigatoni|\bfarfalle|\bbow ?ties?\b|(?<!from )(?<!in )\bshells?\b|\blasagn[ae]|\bziti|\bcavatappi|\belbow|\bconchiglie|\borzo|\bgnocchi|\bcasarecce|\bgemelli|\bmanicotti|\bcannelloni/],
  ["noodle-bowl", /\bnoodles?\b|\bramen|\budon|\bsoba\b|\bpho\b|\bchow mein|\blo mein|\bpad thai|\bmein\b|\bglass noodles?|\bcellophane noodles?|\bcup noodles?|\binstant noodles?/],
  ["egg", /\beggs?\b|\bomelet|\bomelette|\bfrittata|\bquiche|\bdeviled|\bscrambled|\bfried egg|\bmeringue/],
  // Cheese before cream and butter ("cream cheese" is a cheese).
  ["cheese-slice", /\bprocessed cheese|\bpasteurized process|\bcheese food|\bcheese spread|\bcheese slices?|\bamerican cheese|\bvelveeta|\bprocess cheese|\bcheese product|\bcheese,? (?:pasteurized process|processed|american|spread|slices?|food|product)/],
  ["cheese-fresh", /\bcottage cheese|\bricotta|\bfeta\b|\bpaneer|\bqueso fresco|\bmozzarella|\bbocconcini|\bburrata|\bpanela|\bhalloumi|\bqueso blanco|\bcheese,? (?:cottage|ricotta|feta|paneer|mozzarella|queso)/],
  ["cheese-soft", /\bbrie\b|\bcamembert|\bcream cheese|\bneufch|\bgoat cheese|\bchevre|\bblue cheese|\bcheese, blue|\bgorgonzola|\broquefort|\bstilton|\bmascarpone|\bhavarti|\bfontina|\blimburger|\bcheese,? (?:brie|camembert|blue|cream|goat|gorgonzola|roquefort|stilton|mascarpone|neufch)/],
  ["cheese-hard", /\bcheese\b|\bcheddar|\bparmesan|\bromano|\bswiss\b|\bgouda|\bedam\b|\bprovolone|\bcolby|\bmonterey|\basiago|\bgruy[eè]re|\bmanchego|\bpecorino|\bemmental/],
  ["cream-pot", /\bcreams?\b|\bsour cream|\bcreme fra[iî]che|\bhalf[- ]and[- ]half|\bwhipping|\bwhipped (?:topping|cream)|\bdairy topping|\bcream substitute|\bcreamers?\b|\bdessert topping|\btopping, (?:whipped|dessert)/],
  // Legumes. Specific pea and bean names before the green-pod and generic-bean rules.
  ["beans", /\bcowpeas?\b|\bblack-?eyed|\bpigeon peas?/],
  ["lentil", /\blentils?\b|\bsplit peas?\b|\bpeas?, split|\bdal\b|\bdhal|\bmung\b|\bblack gram/],
  ["chickpea", /\bchickpeas?\b|\bgarbanzo|\bhummus|\bfalafel/],
  ["tofu", /\btofu\b|\bmiso\b|\btempeh|\bseitan|\bbean curd|\bsoy protein|\btextured (?:vegetable|soy) protein|\bsoy ?meat|\bnatto|\byuba\b|\bokara\b|\bsoy meal|\bvegetarian fillets?/],
  ["green-pod", /\bgreen beans?\b|\bsnap beans?\b|\bstring beans?\b|\bwax beans?\b|\bsnow peas?\b|\bsugar ?snap|\bbeans?, (?:snap|green|wax|string)|\bpeas?\b|\bpea pods?\b|\bokra\b|\bedamame\b|\bgreen soybeans?|\bsoybeans?, (?:green|immature)/],
  ["beans", /\bbeans?\b|\bkidney beans?\b|\bred kidney|\bpinto\b|\bnavy\b|\bcannellini|\bgreat northern|\blima\b|\bbutter beans?|\bbroad beans?|\bfava|\bsoybeans?|\bsuccotash|\bcranberry beans?|\brefried|\bbroad ?beans?\b|\blupins?\b|\bmoth ?beans?\b/],
  // Nuts and seeds. Nut butters before butter.
  ["coconut", /\bcoconuts?\b/],
  ["nut-butter", /\bpeanut butter|\bnut butters?|\balmond butter|\bcashew butter|\btahini|\bsunflower seed butter|\bnutella|\bhazelnut spread|\bpeanut spread/],
  ["almond", /\balmonds?\b|\bmarzipan/],
  ["peanut", /\bpeanuts?\b|\bgroundnuts?/],
  ["seeds", /\bseeds?\b|\bchia\b|\bflax|\blinseed|\bsesame\b(?! (?:chicken|beef|pork|shrimp|tofu|noodles|bagels?))|\bhemp (?:seeds?|hearts)|\bsunflower|\bpepitas?\b|\bpoppy\b|\bsquash seeds|\bwatermelon seeds/],
  ["mixed-nuts", /\bwalnuts?\b|\bpecans?\b|\bcashews?\b|\bhazelnuts?|\bfilberts?|\bpistachios?|\bmacadamias?|\bbrazil nuts?|\bpine nuts?|\bpignolia|\bchestnuts?\b|\bbeechnuts?|\bnuts?\b|\btree nuts?|\bmixed nuts|\btrail mix|\bnut mix/],
  // Butter after the legume and nut names that contain it ("butter beans", "peanut butter").
  ["butter", /\bbutter\b|\bghee\b|\bmargarine/],
  // Generic milk after the plant milks, chocolate milk and cereals.
  ["milk-glass", /\bmilk\b|\bbuttermilk|\bbreast milk|\bhuman milk|\bdry milk|\bevaporated|\bcondensed|\bwhey\b|\beggnog\b/],
  // Vegetables.
  ["veg-mixed", /\bcauliflower|\bvegetables?\b|\bveg\b|\bmedley|\bartichokes?|\bbamboo shoots?|\bbean sprouts?|\bsprouts?\b|\bbitter melon|\bwater chestnuts?|\bhearts? of palm|\bpalm hearts?|\blotus root|\bsea vegetables|\bfiddlehead|\bolives?\b|\bnopales?\b|\bcactus\b|\bcardoons?\b|\barrowhead|\bsauerkraut|\bwaterchestnuts?|\bcattail|\bpimento|\btree fern|\bsesbania|\bbutterbur/],
  ["leafy-green", /\blettuce|\bspinach|\bkale\b|\bcollards?\b|\bchard\b|(?<!\band )\bgreens\b|\barugula|\brocket\b|\bromaine|\bwatercress|\bendive|\bchicory|\bradicchio|\bdandelion|\bsorrel\b|\bbok choy|\bpak choi|\bchoy sum|\blambsquarters|\bcabbages?\b|\bcoleslaw|\bbrussels sprouts|\bkohlrabi|\bnapa\b|\bsavoy|\bleaves\b|\bborage\b|\bdock\b|\bconvolvulus|\bescarole|\bcress\b|\bjute\b|\bchrysanthemum|\bcornsalad|\bpurslane|\bepazote|\bpokeberr|\bvinespinach|\bnettles?\b|\bceltuce|\bamaranth leaves/],
  ["broccoli", /\bbroccoli|\brapini|\bbroccolini|\bgai lan|\bbroccoflower/],
  ["tomato", /\btomato(?:e)?s?\b|\btomatillos?/],
  ["cucumber-celery", /\bcucumbers?\b|\bpickles?\b|\bgherkins?|\bcelery\b|\bfennel\b|\bgourd|\bcapers?\b|\brhubarb/],
  ["carrot", /\bcarrots?\b/],
  ["potato", /\bpotato(?:es)?\b|\byams?\b|\bcassava|\byuca|\btaro\b|\bmanioc|\byautia|\bpoi\b|\btubers?\b|\bwocas\b/],
  ["onion", /\bonions?\b|\bleeks?\b|\bshallots?\b|\bscallions?\b|\bgarlic\b|\bramps?\b|\bspring onions?|\bpearl onion/],
  ["eggplant", /\beggplants?\b|\baubergine/],
  ["squash", /\bsquash|\bzucchini|\bcourgette|\bpumpkins?\b|\bbalsam-?pear|\bbitter melon|\bchayote|\bpattypan|\bkabocha|\bbutternut/],
  ["corn", /\bcorn\b(?!,?\s*(?:flour|meal|starch|syrup|oil|chips?|tortillas?|bread|muffin|nuts?|dogs?))|\bsweet corn|\bcorn on the cob|\bcorn kernels?|\bhominy|\bmaize/],
  ["asparagus", /\basparagus\b/],
  ["beet-root", /\bbeets?\b|\bbeetroot|\bturnips?\b|\bparsnips?\b|\bradish(?:es)?\b|\brutabagas?\b|\bswede\b|\bcelery root|\bceleriac|\bcelariac|\bjicama|\bdaikon|\bsalsify|\bsunchokes?|\bjerusalem artichoke|\bhorseradish|\bwasabi\b|\bburdock|\bmashu\b|\browal\b|\beppaw\b|\broots?\b/],
  // Grains and flours, rice.
  ["grain-bowl", /\bquinoa|\bbulgur|\bbulghur|\bcouscous|\bbarley|\bmillet|\bsorghum|\bfreekeh|\bfarro|\bbuckwheat|\bamaranth|\bspelt\b|\bwheat berr|\bwheat germ|\bcracked wheat|(?<!-)\bgrains?\b|\bteff\b|\bkamut|\bkhorasan|\btriticale|\barrowroot|\bpuffed (?:kamut|spelt)|\bcornmeal|\bpolenta|(?<!fried, )(?<!battered, )\bflours?\b(?!, ?(?:cooked|fried))|\bstarch\b|\bcornstarch|\bcorn starch|\bbaking (?:powder|soda|mix)|\bleavening|\byeast\b|\bwheat\b|\bbread crumbs?|\bpanko|\bcrumbs?\b|\bsemolina/],
  ["rice-bowl", /\brice\b|\bcongee|\brisotto|\bparboiled|\bbasmati|\bjasmine\b|\bsticky rice|\bglutinous rice|\bsushi rice|\bpilaf|\bpilau|\bpaella/],
  // Fruit. Dried fruit first, so prunes and dates are not stone fruit.
  ["dried-fruit", /\braisins?\b|\bprunes?\b(?!.*canned)|\bfigs?\b(?!.*canned)|\bdates?\b|\bcurrants?\b|\bdried (?:fruit|apricots?|apples?|figs?|dates?|plums?|prunes?|cranberr\w*|raisins?|mango|pineapple|banana|peach|pear|cherr\w*|blueberr\w*|berr\w*|coconut)|\b(?:plums|peaches|pears|cherries|apricots|apples|bananas|mangos?|figs|dates|prunes|raisins),? dried|\bgoji|\bmedjool/],
  ["apple-pear", /\bapples?\b|\bpears?\b|\bquinces?\b|\bapplesauce/],
  ["banana", /\bbananas?\b|\bplantains?\b/],
  ["citrus-orange", /\boranges?\b|\btangerines?\b|\bmandarins?\b|\bclementines?\b|\bgrapefruits?\b|\bpomelos?\b|\bp[ou]mm?elos?\b|\bkumquats?\b|\bsatsumas?\b|\btangelos?\b|\bugli\b/],
  ["citrus-lemon", /\blemons?\b|\blimes?\b|\bcitrons?\b/],
  ["berries-blue", /\bblueberr(?:y|ies)|\bhuckleberr|\bbilberr/],
  ["berries-red", /\bstrawberr(?:y|ies)|\braspberr(?:y|ies)|\bblackberr(?:y|ies)|\bcranberr(?:y|ies)|\bmulberr|\bgooseberr|\bboysenberr|\belderberr|\bdewberr|\bloganberr|\bberr(?:y|ies)\b|\bmixed berr|\bohelo|\bcloudberr|\bsalmonberr|\bbunchberr/],
  ["grape", /\bgrapes?\b/],
  ["stone-fruit", /\bcherr(?:y|ies)\b|\bpeach|\bapricots?\b|\bnectarines?\b|\bplums?\b|\bprunes?\b|\bmirabelle|\bsloe|\bdamson/],
  ["melon", /\bmelons?\b|\bwatermelons?\b|\bcantaloupes?\b|\bhoneydew|\bcasaba|\bcrenshaw/],
  ["pineapple", /\bpineapples?\b/],
  ["tropical", /\bmangos?\b|\bmangoes?\b|\bpapayas?\b|\bguavas?\b|\blychees?\b|\blitchis?\b|\bpassion ?fruit|\bpomegranates?\b|\bpersimmons?\b|\blongans?\b|\bdurians?\b|\bjackfruits?\b|\bstarfruits?\b|\bcarambola|\bbreadfruit|\bsoursop|\bcustard apple|\bcherimoya|\bfeijoa|\bdragon ?fruit|\bpitaya|\bmamey|\bsapodilla|\bprickly pear|\bmangosteen|\bkaki\b/],
  ["kiwi", /\bkiwi(?:fruit)?s?\b/],
  ["avocado", /\bavocados?\b|\bguacamole/],
  ["fruit-mixed", /\bfruits?\b|\bfigs?\b|\btamarinds?|\bjujube|\brambutan|\bloquats?|\bpawpaw|\babiyuch|\bnance\b|\bnaranjilla|\broselle|\brose hips?|\bbaobab|\bcrabapples?|\bchokecherr/],
  // Meat and poultry. Ground meat and sausage before whole cuts.
  ["chicken-breast", /\b(?:chicken|turkey|poultry|hen)\b.*\b(?:breast|tenders?|cutlets?|nuggets?|strips?)\b|\b(?:breast|tenders?|cutlets?|nuggets?)\b.*\b(?:chicken|turkey|poultry)\b|\bchick-n-(?:strips?|nuggets?)/],
  ["sausage", /\bsausages?\b|\bfrankfurters?\b|\bhot ?dogs?\b|\bwieners?\b|\bbratwurst|\bkielbasa|\bchorizo|\bknockwurst|\bbockwurst|\bweisswurst|\bliverwurst|\bpolish sausage|\bmerguez|\bandouille|\bboudin|\bpepperoni|\bsummer sausage|\bcorn dogs?/],
  ["bacon", /\bbacon\b|\bpancetta|\blardons?\b/],
  ["deli-meat", /\bham\b|\bbologna|\bsalami|\bluncheon|\bpastrami|\bprosciutto|\bcorned beef|\bdeli\b|\bcold cuts?|\bjerky|\bbiltong|\bspam\b|\bpotted meat|\bmortadella|\bbresaola|\bcapicola|\bcoppa|\bsoppressata|\bcanned meat|\bprocessed meat/],
  ["organ-meat", /\bliver\b|\bkidneys?\b|\bheart\b|\bvariety meats\b|\blungs?\b|\bspleen\b|\bgizzard|\bsweetbreads?\b|\btripe\b|\boffal|\bgiblets?|\btongue\b|\bbrains?\b|\bchitterlings/],
  // Venison, bison, rabbit and other game read as red meat (game-meat merged into beef-steak).
  ["beef-steak", /\bvenison|\bbison\b|\belk\b|\bcaribou|\brabbit|\bhare\b|\bboar\b|\bkangaroo|\bmoose\b|\bgame\b|\bwalrus|\bseal\b|\bwhale|\bsea lion|\bsquirrel|\bopossum|\braccoon|\bbear\b|\balligator|\bfrog|\bpronghorn|\bantelope|\bturtle\b/],
  ["duck-goose", /\bduck\b|\bgoose\b|\bgeese\b|\bquail\b|\bpheasant|\bemu\b|\bostrich|\bpartridge|\bsquab|\bgame bird|\bgrouse|\bpigeon|\bguinea|\bcornish hen|\bdove\b|\bowl\b/],
  ["beef-ground", /\bground\b|\bmince\b|\bminced\b|\bpatty\b|\bpatties\b|\bmeatballs?\b|\bhamburger\b/],
  ["chicken-drumstick", /\bchicken\b|\bturkey\b|\bpoultry\b|\bdrumsticks?\b|\bthighs?\b|\bwings?\b|\bhen\b|\bbroilers?\b|\bfryers?\b|\bdrumettes?/],
  ["lamb-chop", /\blamb\b|\bmutton\b|\bgoat\b|\bchevon/],
  ["pork-chop", /\bpork\b|\bpig\b|\bhock\b|\bpulled pork|\bcarnitas|\bspare ribs?\b|\bpork chops?\b/],
  ["beef-steak", /\bbeef\b|\bveal\b|\bsteak|\bbrisket|\broast\b|\btenderloin|\brib ?eye|\bsirloin|\bchuck\b|\bflank\b|\boxtail|\bribs?\b|\bloin\b|\bshoulder\b|\bmeats?\b/],
  // Anything left is a plated dish or a generic meal.
  ["meal-plate", /\bmeals?\b|\bdinner|\bentr[eé]e|\bfrozen meal|\bsalisbury|\bpot roast|\brestaurant\b|\bfast foods?\b|\bschool lunch|\bplate\b|\bbowl\b|\bbibimbap|\bbreakfast|\blunch\b|\bsnacks?\b|\bdesserts?\b|\bmixed dish/],
];;

// Compile once. Each rule's regex is tested against the lowercased name.
const COMPILED = RULES.map(([icon, re]) => {
  if (!ICON_IDS.has(icon)) throw new Error(`rule points at unknown icon: ${icon}`);
  return { icon, re };
});

// Icons whose words only count in the food's head (its first real comma
// segment), so "Chicken, with barbecue sauce" is chicken, not a sauce, and
// "Pork, cured, ham with natural juices" is not a juice.
const ANCHORED: ReadonlySet<FoodIconId> = new Set<FoodIconId>([
  "water", "coffee", "tea", "juice", "soda", "beer", "wine", "smoothie",
  "honey-syrup", "herb-spice", "oil", "sauce", "cheese-slice", "cheese-fresh",
  "cheese-soft", "cheese-hard", "cream-pot", "butter", "milk-glass", "yogurt-cup",
  "egg", "plant-milk", "popcorn", "cake",
  // "with peanuts" or "with seeds" in a name is an ingredient, not the food.
  "peanut", "seeds",
  "sandwich", "burger", "pizza", "taco", "pancake", "dumpling", "fries", "salad", "soup",
]);
// Dish icons that may still match anywhere in the name when the head has no food word.
const DISH: ReadonlySet<FoodIconId> = new Set<FoodIconId>(["smoothie", "plant-milk", "sandwich", "burger", "pizza", "taco", "pancake", "dumpling", "fries", "salad", "soup"]);
// Category words that head USDA and restaurant names, never the food itself.
const CATEGORY_HEADS = /^(?:cheese|spices?|herbs?|seasonings?|nuts?|cereals?|candies|milk|butter|oil|margarine-like)$/;
const GENERIC_SEGMENT = /^(?:beverages?|alcoholic beverages?|fast foods?|fast food|restaurant|school lunch|snacks?|chinese|mexican|italian|japanese|thai|indian|french)$/;

export function iconForFood(name: string | null | undefined): { icon: FoodIconId; fallback: boolean } {
  const full = (name ?? "").toLowerCase().trim();
  const segments = full.split(",").map((s) => s.trim()).filter(Boolean);
  // "Beverages, ZEVIA, cola": the drink is what follows the category word.
  const drink = /^(?:alcoholic |carbonated )?beverages?$/.test(segments[0] ?? "");
  const kept = drink ? segments.slice(1, 4) : segments.filter((s) => !GENERIC_SEGMENT.test(s));
  // "Cheese, ricotta": a category word keeps its variety. Other heads keep one segment.
  const parts = !drink && CATEGORY_HEADS.test(kept[0] ?? "") && kept[1]
    ? kept.slice(0, 2)
    : kept.slice(0, drink ? 3 : 1);
  // "Spaghetti with meat sauce": the head stops at the first connecting word.
  const head = parts.map((p) => p.replace(/\s+(?:with|and|in|on|from|made|cooked|prepared)\b.*$/, "")).join(", ");
  for (const rule of COMPILED) {
    if (rule.icon === "meal-plate") continue;
    const hay = ANCHORED.has(rule.icon) ? head : full;
    if (rule.re.test(hay)) return { icon: rule.icon, fallback: false };
  }
  // Second pass: dish words anywhere in the name ("McDONALD'S, McChicken Sandwich").
  for (const rule of COMPILED) {
    if (DISH.has(rule.icon) && rule.re.test(full)) return { icon: rule.icon, fallback: false };
  }
  const meal = COMPILED.find((rule) => rule.icon === "meal-plate");
  if (meal?.re.test(full)) return { icon: "meal-plate", fallback: false };
  return { icon: "meal-plate", fallback: true };
}

