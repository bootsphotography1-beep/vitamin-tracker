/**
 * Dictation writes a food it does not know as something that sounds the same: "case a dill a", "zookini", "chick in". Words
 * that are not foods are compared with the foods below by their consonants, and only a close match is replaced.
 */
const FOOD_WORDS = `almond americano apple apricot artichoke arugula asparagus avocado bacon bagel baguette baklava banana barley basmati
beans beef beer biryani biscotti biscuit blueberries bologna bread brioche brisket broccoli brownie bruschetta bulgur burger burrito butter
cabbage caesar cake calamari cantaloupe cappuccino caprese carne asada carrots cashews casserole cauliflower celery cereal ceviche cheddar
cheese cheeseburger cheesecake cheetos chicken chickpeas chili chimichanga chips chocolate chorizo chowder churros cilantro cinnamon
clementine coconut coffee coleslaw cookies corn couscous crackers cranberries croissant croutons cucumber curry danish dates donair doritos
doughnut dumplings edamame eggplant enchilada espresso falafel fajitas feta fettuccine flautas frappuccino fries gelato gnocchi goulash
granola grapefruit grapes gravy guacamole gyro halibut hamburger hazelnuts honey horchata hummus jalapeno jambalaya ketchup kielbasa kimchi
kiwi kombucha korma kubasa lasagna latte lemonade lentils lettuce linguine macaroni macchiato mango marinara mayonnaise meatballs meatloaf
menudo milkshake mortadella mozzarella muffin mushrooms mustard naan nachos nectarine noodles nuggets oatmeal omelette onion orange oysters
paella paneer pancakes papaya parmesan pasta pastrami pecans penne peperoncini pepperoni peppers perogies pesto pickles pierogi pineapple
pistachios pizza pomegranate popcorn porridge potato poutine pozole pretzels prosciutto protein provolone pumpkin quesadilla quiche quinoa
raisins ramen ranch raspberries ravioli rice ricotta rigatoni risotto roti salad salami salmon salsa samosa sandwich sardines sauerkraut
sausage sashimi scone shawarma shrimp sirloin smoothie souvlaki spaghetti spinach sriracha steak strawberries strudel sushi tabbouleh
tamales tandoori tapioca taquitos teriyaki tilapia tiramisu toast tofu tomato tortellini tortilla tostada tourtiere turkey tuna tzatziki
vermicelli vinaigrette waffles walnuts watermelon wontons yogurt zucchini`.split(/\s+/);

/** Ordinary words around food, so they are never "corrected" into one. */
const OTHER_WORDS = new Set(`about after again all also and another any around asada at baked balls bar bars bbq before big black blue boiled bottle bowl box
brand bread breakfast brown buttered can canned caramel cherry clam cold cooked cream creamy crisp crispy crunchy cup cut dark deep diet dinner
double dried dry each egg eggs extra fat fish for free fresh fried from frozen full garlic glass gold golden gram grams greek green grilled
ground had half ham handful hard home homemade hot ice iced in is italian juice kids large lean leftover lemon light like lime little loaded
low lunch made maple mashed medium milk mini mixed my no nut nuts of oil old on one ounce ounces out over peach peanut pear pears peroni quorn pie piece pieces
pink plain plate plum plums pop pork pound pudding purple raw real red regular roast roasted roll rolls salt salted sauce scoop scrambled
serving short side skim slice slices small smoked snack soda some soup sour spicy steamed stew strips sub sugar super sweet syrup taco tacos
tall tart tea tender tenders thai the thick thin tins to toasted topped total triple two vanilla vegan veggie veggies water wheat white whole
wild wine with wrap yellow cocoa cola coke chops chop paste pastry spread spreads bone bones base batter bitter barbecue bran branch brine
crusted crust crusts curds curd cured dates diced dill duck fruit fruits gluten goat grape grain grains lamb links loin mint mints oats olive
olives omega pack pat pats pita pitas pot pots puffs roe rye sage seeds sesame shake shakes shell shells spice sprouts squash steaks stick
sticks style thigh thighs tins tots turnip veal zero solid solids table flat breaded post american applesauce brewed barrel mung solid granules smooth pepperidge
turtle slim stock stack twists browns roman romaine romano colossal smith macaroon macaroons buttery capers kaiser omelet lasagne caribou soy silk butt tip
tri rump head broad brisk black best toasty borage lemonada toasts maybe morning meal later little made make bought board bored bird birds pasted posted butted button
buttons bottom bitten baby body buddy been being plus place please press pressed praised crossed crust cross grass gross guess goes gets course cause because case
kitchen counter corner center canteen cottage college classic coach couch catch cake cook cooks cooking cooker cracked crack course curried carried sample simple single
smell small salty silly solo sale sales slaw slow sleep stand sundae sunday saturday friday monday tuesday thursday truck trick track train tried trade traded
turned toned tuned town tiny tin tone wasabi waffle office half-time party pretty potty puddle paddle people pickled pocket pockets packet packets peas pea fryer fryers cherries cheerios buns bun croaker crocker pan pans pint pound pounds mango mangos lettuce burnt ben done dine dinners dining donut donuts donor doner cocktail chain chair chew china chinese church choice cheer cheap cheat chocolatey coconuts cookie curries berry berries burned barrels bears bare barn boat boats beet beets cretons chana ghee methi paratha metro shrimps shrimpy steam steamy stuck station state stays sting string strong stringy sweets`.split(/\s+/));

/** The consonants of a word as they sound. */
export function soundOf(raw: string): string {
  let word = raw.toLowerCase().replace(/[^a-z]/g, "").replace(/^h(?=[aeiou])/, "");
  word = word.replace(/^(?:kn|gn|pn)/, "n").replace(/ph|gh(?=t)/g, (x) => (x === "ph" ? "f" : "")).replace(/cch/g, "k").replace(/t?ch/g, "C").replace(/sh/g, "S").replace(/ck/g, "k")
    .replace(/c(?=[eiy])/g, "s").replace(/[cq]/g, "k").replace(/x/g, "ks").replace(/tz/g, "s").replace(/z+/g, "s").replace(/dg(?=[ei])|g(?=[eiy])/g, "j").replace(/gh/g, "g");
  const first = /^[aeiou]/.test(word) ? "A" : "";
  const rest = word.replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
  return first + (rest.length > 3 ? rest.replace(/s$/, "") : rest);
}

const letters = (word: string) => word.toLowerCase().replace(/[^a-z]/g, "");
/** How alike two spellings are, from 0 to 1. */
function alike(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}

const known = new Set(FOOD_WORDS.flatMap((word) => [word, `${word}s`, `${word}es`, word.replace(/s$/, ""), word.replace(/ies$/, "y")]));
const bySound = new Map<string, string[]>();
for (const word of FOOD_WORDS) bySound.set(soundOf(word), [...(bySound.get(soundOf(word)) ?? []), word]);

/** The food that sounds like this, or null. */
function foodThatSoundsLike(heard: string, atLeast: number): string | null {
  const sound = soundOf(heard);
  if (sound.length < 3) return null;
  const spelled = letters(heard);
  const [best] = (bySound.get(sound) ?? []).map((word) => ({ word, score: alike(spelled, word) })).sort((a, b) => b.score - a.score);
  if (!best || best.score < atLeast) return null;
  return !/\s/.test(heard) && /[^s]s$/.test(spelled) && !/s$/.test(best.word) ? `${best.word}s` : best.word;
}

const plain = (word: string) => known.has(word) || OTHER_WORDS.has(word);
const CANNOT_START = /^(?:a|an|and|with|of|or|the|some|my|had|one|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|few|couple|half|\d.*)$/;

export function respellFoods(line: string): string {
  const words = line.split(/(\s+)/);
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let used = 0;
    const bare = (at: number) => (words[at] ?? "").toLowerCase().replace(/[^a-z']/g, "");
    if (/^[a-z-]+[,.]?$/i.test(words[i]!) && !CANNOT_START.test(bare(i))) {
      // Up to four words: "case a dill a". Each step is a word and the space after it.
      for (let count = 4; count >= 1 && !used; count -= 1) {
        const parts = Array.from({ length: count }, (_, n) => i + n * 2);
        if (parts.at(-1)! >= words.length || parts.slice(0, -1).some((at) => /[,.;:]$/.test(words[at]!)) || parts.some((at) => !/^[a-z'-]+[,.;]?$/i.test(words[at]!))) continue;
        if (parts.some((at) => known.has(bare(at)) || (count === 1 && plain(bare(at))) || /^(?:and|with|of|or|plus)$/.test(bare(at)))) continue;
        // "Hash browns a banana": an article after a real word starts the next food.
        const real = parts.filter((at) => !/^an?$/.test(bare(at)));
        if (count > 1 && (parts.every((at) => OTHER_WORDS.has(bare(at))) || (real.length === 1 && OTHER_WORDS.has(bare(real[0]!))))) continue;
        const food = foodThatSoundsLike(parts.map(bare).join(" "), count === 1 ? 0.6 : 0.5);
        if (!food) continue;
        out.push(food + (/[,.;]$/.exec(words[parts.at(-1)!]!)?.[0] ?? ""));
        used = count * 2 - 1;
      }
    }
    if (!used) {
      out.push(words[i]!);
      used = 1;
    }
    i += used;
  }
  return out.join("");
}
