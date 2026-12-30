/**
 * Two small tables for foods as people say them: what the food list calls them, and what one weighs when nobody said.
 */

/** "Two beers" are looked up as "beers", then as "beer". */
function find<T>(table: readonly [RegExp, T][], said: string): T | null {
  const one = said.replace(/([^s])s$/, "$1");
  return (table.find(([re]) => re.test(said)) ?? table.find(([re]) => re.test(one)))?.[1] ?? null;
}

/** Said → the food list's words. USDA has no "Coke", "guac" or "hot dog". The first pattern that fits is searched before the words
 *  themselves, and only for the food at the end of what was said: "coke zero" is a cola, "coke chicken" is not. */
const LISTED_AS: readonly [RegExp, string][] = [
  // The kind that was said comes before the plain one further down.
  [/\bturkey bacon$/, "bacon turkey microwaved"], [/\bturkey wings?$/, "turkey all classes wing meat and skin cooked roasted"], [/\bsalmon nuggets?$/, "salmon nuggets breaded frozen heated"],
  [/\bbanana chips$/, "snacks banana chips"], [/\bvanilla pudding$/, "puddings vanilla ready-to-eat"], [/\brice pudding$/, "puddings rice ready-to-eat"], [/\btapioca(?: pudding)?$/, "puddings tapioca ready-to-eat"],
  [/\bchocolate (?:syrup|sauce)$/, "syrups chocolate fudge-type"], [/\bcorn syrup$/, "syrups corn light"], [/\b(?:light|lite|low[- ]?fat|diet|reduced[- ]fat) mayonnaise$/, "salad dressing mayonnaise light"],
  [/\b(?:light|lite) beer$|\b(?:bud|coors|miller|molson|sleeman) light$/, "alcoholic beverage beer light"], [/\b(?:sweet|dessert) wine$/, "alcoholic beverage wine dessert sweet"], [/\b(?:whole[- ]?)?(?:wheat|grain) naan$/, "bread naan whole wheat"],
  [/(?<!\b(?:sweet|sweetened|arizona)(?: iced)? )\bgreen tea$/, "beverages tea green brewed regular"], [/\bunsweetened (?:iced |black )?tea$|\b(?:iced |black )?tea unsweetened$/, "beverages tea black brewed prepared with tap water"],
  [/\bchicken burger$/, "chick-fil-a chicken sandwich"], [/\bfish (?:burger|sandwich)$/, "mcdonald's filet-o-fish"], [/\bsoy protein(?: powder)?$/, "beverages protein powder soy based"],
  [/^(?:toasted )?rye$/, "bread rye"], [/^(?:mixed|baby|spring|salad|leafy) greens$|^spring mix$/, "lettuce green leaf raw"], [/\b(?:caramel (?:pop)?corn|kettle corn)$/, "snacks popcorn caramel-coated without peanuts"],
  [/^(?:ripe |yellow |white )?peach(?:es)?$/, "peaches yellow raw"], [/\b(?:monterey )?jack(?: cheese)?$/, "cheese monterey"], [/\bflax(?: ?seeds?)?(?: meal)?$|^ground flax(?: ?seeds?)?$/, "flaxseed ground"],
  [/^(?:fresh |pink )?lemonade$/, "lemonade frozen concentrate white prepared with water"], [/\bpulled pork$/, "pulled pork in barbecue sauce"], [/^(?:cooked )?(?:penne|rigatoni|fusilli|rotini|linguine|fettuccine|farfalle|macaroni)(?: pasta| noodles)?$/, "pasta cooked enriched"],
  [/^(?:yellow |red |moong |masoor |toor )?da(?:a)?l$/, "lentils cooked"], [/\bbean ?sprouts$/, "mung beans mature seeds sprouted raw"], [/\bsunflower (?:seed )?butter$/, "seeds sunflower seed butter"],
  // Mostly milk: brewed coffee would be 2 kcal.
  [/\b(?:latte|cappuccino|flat white|mocha|macchiato|caf[eé] au lait|cortado)s?$/, "beverages coffee ready to drink milk based sweetened"],
  [/^fish and chips$/, "restaurant family style fish fillet battered or breaded fried"], [/\bpop[- ]?tarts?$/, "toaster pastries fruit frosted"], [/^(?:cheese )?danish$/, "danish pastry cheese"], [/\bfruit danish$/, "danish pastry fruit enriched"],
  [/\b(?:philly )?cheese ?steak$/, "fast foods submarine sandwich steak and cheese"], [/\bmc ?double$/, "mcdonald's double cheeseburger"], [/^(?:(?:roasted|mixed|steamed|grilled|stir[- ]fried) )*vegetables$/, "vegetables mixed frozen cooked boiled drained without salt"],
  [/^(?:chick[- ]fil[- ]a )?(?:crispy |fried |grilled |spicy )*chicken sandwich$/, "chick-fil-a chicken sandwich"], [/^(?:[a-z']+ )?turkey sandwich$/, "fast foods submarine sandwich turkey breast on white bread"], [/^fried plantains?$/, "plantains yellow fried"],
  [/^(?:(?:white|basmati|jasmine|jeera|steamed|plain|fluffy) )*rice$/, "rice white long-grain regular enriched cooked"],
  [/\bblack beans$/, "beans black turtle canned"], [/\bpinto beans$/, "beans pinto mature seeds cooked boiled without salt"], [/\bkidney beans$/, "beans kidney red mature seeds cooked boiled without salt"], [/\bgreen beans$/, "beans snap green cooked boiled drained without salt"],
  [/\bchicken noodle soup$/, "soup chicken noodle canned prepared with equal volume water"], [/\bvegetable soup$/, "soup chunky vegetable canned ready-to-serve"], [/\blentil soup$/, "soup lentil with ham canned"],
  [/\bfalafel(?: plate| balls)?$/, "falafel home-prepared"], [/\bedamame$/, "edamame frozen prepared"], [/\b(?:fish|shrimp|chicken) tacos?$/, "taco bell soft taco with chicken"], [/\b(?:soft|street|carne asada|carnitas|steak) tacos?$/, "taco bell soft taco with steak"], [/\b(?:hard shell |crunchy |beef |ground beef )*tacos?$/, "fast foods taco with beef cheese and lettuce hard shell"],
  [/^(?:plain |toasted |everything |sesame |poppy ?seed |onion )*bagel$/, "bagels plain enriched with calcium propionate"], [/^(?:breakfast |tim hortons )?muffin$/, "muffins blueberry commercially prepared"], [/\bbran muffin$/, "muffins oat bran"], [/\bspinach salad$/, "spinach raw"],
  [/^(?:dinner |bread |white )?roll$/, "rolls dinner plain commercially prepared"], [/\bcorn ?dogs?$/, "corn dogs frozen prepared"], [/\bveggie burger$/, "veggie burgers or soyburgers unprepared"], [/^(?:white )?(?:bread|toast)$/, "bread white commercially prepared toasted"],
  [/\b(?:enchiladas?)$/, "restaurant mexican cheese enchilada"], [/\b(?:pork )?tamales?$/, "restaurant latino tamale pork"], [/\bspaghetti (?:and|with) meat ?balls$/, "restaurant family style spaghetti and meatballs"], [/\b(?:cheese|bean) quesadilla$/, "restaurant mexican cheese quesadilla"],
  [/\bbaguettes?$/, "bread french or vienna"], [/\b(?:kubasa|kielbasa)(?: sausage)?$/, "kielbasa fully cooked grilled"], [/\btacos? (?:al pastor|de [a-z ]+)$/, "taco bell soft taco with steak"], [/\bfortune cookies?$/, "cookies fortune"], [/^(?:chocolate chip )?cookies?$|\bchocolate chip cookies?$/, "cookies chocolate chip commercially prepared regular"], [/\boatmeal cookies?$/, "cookies oatmeal commercially prepared regular"],
  [/\bprime rib$/, "beef rib whole prime cooked roasted"], [/\b(?:strawberry|chocolate|vanilla|unflavou?red) (?:whey|protein)(?: protein)?(?: powder)?$/, "beverages whey protein powder isolate"],
  [/\b(?:diet|zero|light|sugar[- ]free)\s+(?:coke|pepsi|cola|pop|soda|sprite|dr\.? pepper|7[- ]?up|root beer|ginger ale)$|\b(?:coke|pepsi|sprite)\s+zero(?:\s+sugar)?$/, "beverages carbonated low calorie cola"],
  [/\b(?:coke|coca[- ]cola|pepsi|cola|pop|soda|soft drink|fountain drink)$/, "beverages carbonated cola regular"],
  [/\b(?:sprite|7[- ]?up|seven up|starry|sierra mist|lemon[- ]lime soda)$/, "carbonated lemon-lime soda"],
  [/\b(?:dr\.?|doctor)\s+pepper$/, "beverages carbonated pepper-type"],
  [/\b(?:mountain|mtn)\s+dew$|\bbaja blast$/, "beverages carbonated lemon-lime soda"],
  [/\broot beer$/, "beverages carbonated root beer"],
  [/\bginger ale$/, "beverages carbonated ginger ale"],
  [/\bfanta$|\borange (?:pop|soda|crush)$|\bcrush$/, "beverages carbonated orange"],
  [/\bred ?bull$/, "beverages energy drink red bull"],
  [/\bmonster(?: energy)?(?: drink)?$/, "beverages energy drink monster"],
  [/\b(?:celsius|rockstar|energy drink)$/, "beverages energy drink sugar free"],
  [/\b(?:sparkling|soda|seltzer|fizzy)\s+water$|\b(?:seltzer|perrier|la ?croix|bubly|club soda)$/, "beverages carbonated club soda"],
  [/\b(?:beer|lager|ale|ipa|stout|pint|budweiser|coors|molson(?: canadian)?|labatt(?: blue)?|corona|heineken|modelo)$/, "alcoholic beverage beer regular all"],
  [/\bred wine$/, "alcoholic beverage wine table red"], [/\bwhite wine$/, "alcoholic beverage wine table white"],
  [/\b(?:wine|prosecco|champagne|ros[eé])$/, "alcoholic beverage wine table all"],
  [/\b(?:vodka|whisk(?:e)?y|rum|gin|tequila|bourbon|scotch)$/, "alcoholic beverage distilled all 80 proof"],
  [/\b(?:iced|sweet|sweetened|arizona iced|nestea)\s+tea$/, "tea black ready-to-drink lemon sweetened"],
  [/\bhot (?:chocolate|cocoa)$/, "hot cocoa homemade"],
  [/\b(?:milk ?shake|chocolate shake|frosty|blizzard|mc ?flurry)$/, "milk shakes thick chocolate"], [/\bvanilla (?:milk ?)?shake$/, "milk shakes thick vanilla"],
  [/\b(?:frappuccino|frapp[eé]|iced capp(?:uccino)?)$/, "beverages coffee ready to drink milk based sweetened"],
  [/\b(?:double[- ]double|triple[- ]triple|regular coffee)$/, "beverages coffee ready to drink milk based sweetened"],
  [/\b(?:americano|black coffee|cold brew|drip coffee|decaf|filter coffee|iced coffee)$/, "beverages coffee brewed prepared with tap water"],
  [/\bespresso(?: shot)?$/, "beverages coffee brewed espresso restaurant-prepared"],
  [/\b(?:chai|steeped tea|black tea|cup of tea)$/, "beverages tea black brewed prepared with tap water"], [/\bherbal tea$/, "beverages tea herb other than chamomile brewed"],
  [/\b(?:green |fruit |berry |mango |pink |strawberry |banana )*smoothie$/, "fruit juice smoothie strawberry banana"],
  [/^(?:tap |bottled |ice |cold )?water$/, "beverages water tap drinking"],
  [/\boj$|^orange juice$/, "orange juice chilled includes from concentrate"], [/\b(?:juice (?:box|pouch)|capri sun)$/, "apple juice canned or bottled unsweetened"],
  [/\b(?:whey|protein|casein|isolate)\s+(?:protein\s+)?(?:powder|isolate)?$|\b(?:whey|casein|protein powder)$/, "beverages whey protein powder isolate"],
  [/\b(?:protein shake|premier protein|muscle milk|fairlife|boost|ensure)(?: shake)?$/, "high protein shake ready-to-drink"],
  [/\bhot ?dogs?$|\b(?:wieners?|street ?meat)$/, "frankfurter beef"],
  [/\b(?:guacamole|avocado (?:toast|mash))$/, "avocado raw"],
  [/\b(?:doritos|nacho chips)$/, "snacks tortilla chips nacho cheese"], [/\b(?:hot )?cheetos$|\bcheesies$|\bcheese puffs$/, "snacks corn-based extruded puffs cheese-flavor"],
  [/\btortilla chips$|\b(?:tostitos|nachos)$/, "snacks tortilla chips plain white corn salted"],
  [/\b(?:lays|lay's|ruffles|pringles|(?:ketchup|all[- ]dressed|bbq|salt and vinegar|kettle|potato) chips|chips|crisps)$/, "snacks potato chips plain salted"],
  [/\b(?:french |curly |steak |waffle |shoestring |large |small |medium )*fries$/, "fast foods potato french fried in vegetable oil"],
  [/\bhash ?browns?$/, "potatoes hash brown home-prepared"], [/\btater tots?$/, "potatoes hash brown frozen plain prepared pan fried"],
  [/\bonion rings$/, "fast foods onion rings breaded and fried"],
  [/\b(?:kraft dinner|kd|mac(?:aroni)?(?: and| n|') cheese|mac n cheese)$/, "restaurant family style macaroni cheese"],
  [/\bmashed potatoes$/, "potatoes mashed home-prepared whole milk and butter added"], [/\bbaked potato(?:es)?$/, "potato baked with skin"],
  [/\bcoleslaw$/, "fast foods coleslaw"], [/^(?:(?:side|garden|green|mixed|house|small|big|large|tossed)\s+)*salad$/, "lettuce green leaf raw"],
  [/\b(?:ranch|ranch dressing|ranch dip)$/, "dressing ranch"], [/\bvinaigrette$/, "salad dressing italian dressing"], [/\bmayonnaise$/, "salad dressing mayonnaise regular"],
  [/\b(?:maple |pancake |table )?syrup$/, "syrups maple"], [/^(?:brown gravy|gravy|beef gravy)$/, "gravy beef canned"], [/^(?:hot sauce|tabasco|frank's|frank's red hot)$/, "sauce ready-to-serve pepper or hot"],
  [/\b(?:marinara|tomato sauce|pasta sauce|spaghetti sauce)$/, "sauce pasta spaghetti marinara ready-to-serve"],
  [/\b(?:lox|smoked salmon)$/, "fish salmon chinook smoked"], [/\btuna salad$/, "fish tuna salad"],
  [/\b(?:back|peameal|canadian) bacon$/, "canadian bacon cooked pan-fried"], [/^(?:turkey |crispy )?bacon$/, "pork cured bacon cooked baked"],
  [/\begg whites?$/, "egg white raw fresh"], [/\bscrambled eggs?$/, "egg whole cooked scrambled"], [/\b(?:fried|over easy|sunny side up) eggs?$|\beggs? over easy$/, "egg whole cooked fried"], [/\bpoached eggs?$/, "egg whole cooked poached"],
  [/\bchicken (?:fingers|tenders|strips)$/, "fast foods chicken tenders"], [/\b(?:mc ?nuggets|chicken nuggets|nuggets)$/, "chicken nuggets dark and white meat precooked"], [/\b(?:chicken )?wings$/, "chicken broilers or fryers wing meat and skin cooked fried"],
  [/\brotisserie chicken$/, "chicken broiler rotisserie bbq breast meat only"], [/\b(?:grilled |baked |roasted )*chicken breasts?$/, "chicken breast roasted"],
  [/\b(?:93\/7|90\/10|lean|extra lean)?\s*ground beef$/, "beef ground 90% lean meat 10% fat patty cooked broiled"], [/\bsirloin(?: steak)?$/, "beef top sirloin steak cooked broiled"], [/\brib ?eye(?: steak)?$/, "beef ribeye steak boneless cooked grilled"], [/^(?:grilled )?steak$/, "beef top sirloin steak cooked broiled"],
  [/\b(?:pierogi(?:es)?|perog(?:y|ies)|pierog(?:y|ies))$/, "dumpling potato- or cheese-filled frozen"], [/\b(?:dumplings?|potstickers?|gyoza|wontons?|momos?)$/, "potsticker or wonton pork and vegetable"],
  [/\b(?:egg|spring|vietnamese|imperial) rolls?$/, "restaurant chinese egg rolls assorted"], [/\bfried rice$/, "restaurant chinese fried rice without meat"], [/\b(?:lo mein|chow mein)$/, "restaurant chinese vegetable lo mein"],
  [/\b(?:instant |cup )?(?:ramen|noodle cup|mr\.? noodles?)(?: noodles)?$/, "soup ramen noodle any flavor dry"],
  [/\b(?:naan|roti|chapati|bhatur[ae]|kulcha)s?$/, "bread naan plain commercially prepared"],
  [/\bchili$/, "restaurant family style chili with meat and beans"], [/^(?:refried beans)$/, "refried beans canned traditional"],
  [/\b(?:timbits?|donut holes?|doughnut holes?)$/, "doughnuts yeast-leavened glazed enriched"], [/\b(?:cruller)s?$/, "doughnuts french crullers glazed"],
  [/\boreos?(?: cookies?)?$/, "cookies chocolate sandwich with creme filling regular"], [/\b(?:clif|cliff) bar$/, "snacks clif bar mixed flavors"], [/\b(?:quest|protein|kind|rx) ?bars?$/, "protein bar"],
  [/\b(?:goldfish)(?: crackers)?$/, "pepperidge farm goldfish baked snack crackers original"],
  [/^(?:chocolate |candy |choc )bar$/, "candies milk chocolate"], [/\bsmarties$|\bm ?(?:and|&) ?m'?s$/, "candies m&m's milk chocolate"],
  [/\bice cream(?: cone| bar)?$/, "ice creams vanilla"], [/\bpudding(?: cup)?$/, "puddings chocolate ready-to-eat"],
  [/\bapple slices$/, "apple with skin"], [/\b(?:back ?bagged|bagged) milk$/, "milk"], [/^(?:cream|coffee cream|creamer|half and half)$/, "cream fluid half and half"],
  [/\bcheese ?(?:stick|string)s?$|\bstring cheese$/, "cheese mozzarella low moisture part-skim"], [/^(?:mixed )?berries$/, "blueberries raw"],
  [/\bcrepes?$/, "pancakes plain prepared from recipe"], [/\bnachos? supreme$/, "taco bell nachos supreme"],
  [/\bturkey sub$/, "fast foods submarine sandwich turkey breast on white bread"], [/\bmeatball sub$/, "fast foods submarine sandwich meatball marinara"], [/\btuna sub$/, "fast foods submarine sandwich tuna"],
  [/\bham sub$/, "fast foods submarine sandwich ham on white bread"], [/\bsteak (?:and cheese )?sub$/, "fast foods submarine sandwich steak and cheese"], [/\bchicken sub$/, "fast foods submarine sandwich oven roasted chicken"],
  [/\b(?:italian|assorted|cold cut|deli) sub$|\bitalian bmt$|\bhoagie$/, "fast foods submarine sandwich cold cut on white bread"],
  [/\bbig mac$/, "mcdonald's big mac"], [/\bwhopper(?: with cheese)?$/, "burger king whopper with cheese"], [/\begg mc ?muffin$/, "mcdonald's egg mcmuffin"],
  [/\bfilet[- ]o[- ]fish$/, "mcdonald's filet-o-fish"], [/\b(?:cheese ?burger)$/, "fast foods cheeseburger single regular patty with condiments"], [/\b(?:hamburger|burger)$/, "fast foods hamburger single regular patty with condiments"],
];

/** The food list's words for what was said, or null when the words themselves should do. */
/** Said of any food, and not part of its name. */
const SAID_OF_IT = /^(?:(?:cold|warm|leftover|homemade|frozen|another|more|fresh|big|small|large|nice|cut up|cheap)\s+(?!(?:dogs?|chocolate|cocoa|brew|cuts?)\b))+/;

/** Kinds the food list has under their own name. */
const OWN_NAME = /\b(?:chocolate|strawberry|mint|caramel|butter pecan|light|low[- ]?fat|fat[- ]free|no sugar added)\b.*\bice cream$|\b(?:corn|soy|rice|vegetable|veggie|chocolate|bagel|baked potato) chips$|\b(?:lemon|coconut|corn|banana) pudding$|\b(?:green|red) chil(?:i|li|e)s?$/;
const NOT_COOKED = /\b(?:raw|uncooked)\b/;

export function listedAs(query: string): string | null {
  const said = query.toLowerCase().replace(/[^a-z0-9%'/&\s-]/g, " ").replace(/\s+/g, " ").trim().replace(SAID_OF_IT, "");
  if (OWN_NAME.test(said)) return null;
  const listed = find(LISTED_AS, said);
  return listed && NOT_COOKED.test(said) && !/\braw\b/.test(listed) ? null : listed;
}

/** Grams of an ordinary helping when no amount, or only "a", was said. Without this a dab of ketchup would be logged as 100 g. */
const HELPING: readonly [RegExp, number][] = [
  [/\b(?:gummy (?:worm|bear)s?|sour patch kids?|swedish fish|jelly beans?)$/, 5], [/^(?:tahini|capers)$/, 15], [/^(?:sharp |old |mild )?(?:cheddar|swiss|provolone|gouda|mozzarella|havarti|brie)$/, 28], [/^(?:shredded |iceberg |romaine )?lettuce$/, 25],
  [/\bfish and chips$/, 400], [/\b(?:reuben|donair|doner|gyro|po'? ?boy|blt|muffuletta)$/, 280], [/\bscampi$/, 220], [/\bbowl$/, 420],
  // Weighed dry, the way the food list has it.
  [/\b(?:ramen|instant noodles|noodle cup|cup noodles?|mr\.? noodles?)(?: noodles)?$/, 85],
  [/\bcoffee crisp$/, 50], [/\b(?:whipped|sour) cream$/, 28],
  // Spooned on.
  [/\b(?:whipped cream|croutons|parmesan|feta|hot sauce|sriracha|tabasco|mustard|vinegar)$/, 10],
  [/\b(?:brown sugar|sugar|cinnamon sugar)$/, 10], [/\b(?:ketchup|mayonnaise|soy sauce|relish|jam|jelly|marmalade|preserves|honey|horseradish|coffee cream|(?<!ice )cream|creamer)$/, 17],
  [/\b(?:sour cream|cream cheese|peanut butter|almond butter|nut butter|nutella|crema|dressing|ranch|vinaigrette|aioli)$/, 28],
  [/\b(?:syrup|salsa|hummus|guacamole|tzatziki|pesto|chutney|pico de gallo|dip|sauce|chocolate sauce|tartar sauce)$/, 35], [/\bgravy$/, 45],
  [/\b(?:shredded|grated|sliced|american|cheddar|swiss|mozzarella|provolone|gouda|goat|string)\s+cheese$|^cheese$|\bcheese (?:stick|string|slice)s?$/, 26],
  // Poured.
  [/\b(?:milk ?shake|shake|frosty|blizzard|smoothie|slush(?:ie|y)?|slurpee|frappuccino|bubble tea|boba|iced capp(?:uccino)?)$/, 400],
  [/\b(?:coke|coca[- ]cola|cola|pepsi|sprite|7[- ]?up|dr\.? pepper|root beer|ginger ale|dew|blast|fanta|crush|pop|soda|soft drink|energy drink|red ?bull|monster(?: energy)?(?: drink)?|celsius|rockstar|white claw|seltzer|sparkling water|club soda|la ?croix|perrier|beer|lager|ale|ipa|stout|cider|cooler|iced tea|sweet tea|lemonade|zero(?: sugar)?)$/, 355],
  [/\b(?:gatorade|powerade|kombucha|coconut water)$/, 420], [/\b(?:juice box|juice pouch|capri sun)$/, 200], [/\bdouble[- ]double$/, 355],
  [/\b(?:juice|water|cocoa|hot chocolate|lassi|horchata|kefir|chai|buttermilk)$/, 245], [/\bespresso(?: shot)?$/, 30], [/\b(?:wine|champagne|prosecco|ros[eé])$/, 148],
  [/\b(?:vodka|whisk(?:e)?y|rum|gin|tequila|bourbon|scotch)$/, 42], [/\b(?:margarita|mojito|cocktail|martini|sangria|caesar)$/, 180],
  // Snacks.
  [/\b(?:chips|crisps|doritos|cheetos|tostitos|goldfish|pretzels|crackers|jerky|popcorn|nuts|almonds|cashews|peanuts|walnuts|pecans|pistachios|trail mix|sunflower seeds|chocolate)$/, 32],
  [/\b(?:cand(?:y|ies)|gummies|gummy bears|smarties|skittles|m ?(?:and|&) ?m'?s)$/, 40],
  // Plates and bowls.
  [/\bspaghetti (?:and|with) meat ?(?:balls|sauce)$/, 350], [/\bprime rib$/, 170],
  [/\bda(?:a)?l\b/, 240], [/\b(?:sambar|rasam|khichdi|kadhi|chole|choley|chana masala|saag|aloo gobi|pav bhaji|bhindi|sarson da saag)$/, 220], [/\braita$/, 70],
  [/\b(?:huevos rancheros|chilaquiles|eggs benedict|fajitas|shakshuka|full english breakfast)$/, 300], [/\bomelett?es?$/, 160], [/\bcroque (?:monsieur|madame)$/, 210],
  [/\b(?:elotes?|tostadas?|dosas?)$/, 130], [/\b(?:chiles? rellenos?|cabbage rolls?|golabki)$/, 160], [/\b(?:idlis?|theplas?|parathas?|gulab jamuns?|vadas?|baos?)$/, 50], [/\b(?:vada pav|bao buns?)$/, 130], [/\bpeking duck$/, 140],
  [/\bbiscotti$/, 28], [/\bbaguettes?$/, 70], [/\bmooncakes?$/, 160], [/\byoutiaos?$/, 60], [/\b(?:tabbouleh|bruschetta)$/, 120], [/\bceviche$/, 180], [/\bcelery(?: sticks)?$/, 45],
  [/\bcheese ?steaks?$/, 300], [/\bpizza$/, 200], [/\bpizza rolls$/, 170], [/\b(?:soup|chowder|bisque|pho|congee|broth|menudo|pozole)$/, 300], [/\b(?:chili|stew|gumbo)$/, 280],
  [/\b(?:burrito bowl|poke bowl|buddha bowl|grain bowl|rice bowl)$/, 420], [/\b(?:poutine|nachos|pad thai|biryani|lo mein|chow mein|stir[- ]?fry)$/, 370],
  [/\b(?:pasta|spaghetti|noodles|penne|macaroni|fettuccine|linguine|alfredo|gnocchi|ravioli|mac(?:aroni)? (?:and|n) cheese|kraft dinner|kd|lasagna|casserole|shepherd's pie|pot pie|risotto|paella|fried rice|jambalaya|hamburger helper)$/, 240],
  [/\b(?:curry|masala|paneer|korma|vindaloo|dal|daal|chole|rajma|butter chicken|general tso'?s chicken|orange chicken|kung pao chicken|sesame chicken|mapo tofu)$/, 270],
  [/\b(?:caesar|chef|cobb|greek|chicken|taco|garden|green|mixed|house) salad$/, 200], [/\b(?:potato|macaroni|pasta|tuna|egg|fruit|chicken) salad$/, 140], [/\b(?:salad|coleslaw|slaw|kimchi|sauerkraut)$/, 110],
  [/\b(?:mashed potatoes|potatoes|sweet potatoes|yams)$/, 190], [/\b(?:fries|tater tots|wedges)$/, 117], [/\b(?:onion rings|hash ?browns?)$/, 90], [/\b(?:quinoa|couscous|bulgur|barley|farro|grits|polenta)$/, 160],
  [/\b(?:beans|lentils|chickpeas|refried beans|edamame)$/, 130], [/\b(?:cereal|cheerios|corn flakes|frosted flakes|raisin bran|special k|granola)$/, 45],
  [/\b(?:asparagus|cauliflower|zucchini|squash|peas|corn|carrots|green beans|brussels sprouts|cabbage|bok choy|mushrooms|peppers|celery|cucumber|cucumbers|tomatoes|vegetables|veggies|beets|eggplant|okra)$/, 95],
  [/\b(?:strawberries|blueberries|raspberries|blackberries|berries|grapes|cherries|pineapple|watermelon|cantaloupe|honeydew|melon|mango|fruit|fruit cup|fruit salad)$/, 130], [/\b(?:apple slices)$/, 70],
  [/\b(?:steak|beef|pork|ham|turkey|lamb|brisket|roast|pork chop|pork chops|tofu|tempeh|shrimp|prawns|tilapia|cod|halibut|trout|sushi|meatloaf|meatballs|chicken (?:tenders|fingers|strips|nuggets|wings)|nuggets|wings|ribs|sausage|sausages|falafel)$/, 115],
  [/\bbacon$/, 24], [/\b(?:prosciutto|salami|pepperoni|deli meat|lox|smoked salmon)$/, 45],
  [/\b(?:cottage cheese|ricotta)$/, 113], [/\b(?:ice cream|gelato|frozen yogurt|sorbet|pudding|pudding cup|jello|custard|flan)$/, 110],
  // One of a thing that is often listed only by the ounce, or as an empty shell.
  [/\b(?:burritos?|sandwich(?:es)?|subs?|wraps?|gyros?|shawarmas?|banh mis?|melts?|clubs?|paninis?|crunchwrap(?: supreme)?)$/, 230], [/\b(?:grilled cheese)$/, 130], [/\b(?:burgers?|cheeseburgers?|hamburgers?)$/, 190], [/\bquesadillas?$/, 190],
  [/\bhot ?dogs?$/, 98], [/\btacos?$/, 95], [/\b(?:enchiladas?|tamales?)$/, 135], [/\b(?:samosas?|egg rolls?|empanadas?)$/, 75], [/\bspring rolls?$/, 45],
  [/\b(?:naans?|pitas?|bhaturas?)$/, 80], [/\b(?:rotis?|chapatis?|tortillas?)$/, 40], [/\bpancakes?$/, 45], [/\bcrepes?$/, 70], [/\bwaffles?$/, 45], [/\bfrench toast$/, 70],
  [/\b(?:butter tarts?|nanaimo bars?|brownies?|squares?)$/, 75], [/\b(?:scones?|muffins?|cinnamon rolls?|cinnamon buns?)$/, 110], [/\bdo(?:ugh)?nuts?$/, 65], [/\btimbits?$|\bdo(?:ugh)?nut holes?$/, 20], [/\bcookies?$/, 20], [/\bcupcakes?$/, 60], [/\b(?:pie|cake|cheesecake)$/, 115],
  [/\b(?:granola|cereal|breakfast) bars?$/, 40], [/\b(?:protein|clif|cliff|quest) bars?$/, 60], [/\b(?:chocolate|candy|snickers|coffee crisp|kit ?kat|twix|mars|hershey'?s) ?(?:bars?)?$/, 47],
  [/\b(?:pickles?)$/, 60], [/\b(?:rice cakes?)$/, 9], [/\begg whites?$/, 33], [/\b(?:dinner rolls?|buns?|biscuits?|breadsticks?|garlic bread|cornbread)$/, 48],
  [/\b(?:dumplings?|potstickers?|gyoza|wontons?|perog(?:y|ies)|pierog(?:y|i|ies))$/, 28], [/\b(?:protein powder|whey|casein|whey protein)$/, 30], [/\bavocado toast$/, 130],
];

/** The same food in the cup or box it is sold in: small, medium, large and extra large. */
const SIZED: readonly [RegExp, readonly [number, number, number, number]][] = [
  [/\b(?:latte|cappuccino|coffee|americano|cold brew|mocha|macchiato|flat white|chai|tea|hot chocolate|hot cocoa|frappuccino|double[- ]double|triple[- ]triple|steamer)s?$/, [300, 415, 475, 590]],
  [/\b(?:coke|cola|pepsi|sprite|7[- ]?up|dr\.? pepper|root beer|ginger ale|dew|blast|fanta|crush|pop|soda|soft drink|iced tea|sweet tea|lemonade|zero(?: sugar)?|slush(?:ie|y)?|slurpee)$/, [475, 620, 890, 950]],
  [/\b(?:shake|frosty|blizzard|smoothie|iced capp(?:uccino)?|bubble tea)$/, [350, 470, 650, 710]],
  [/\bfries$/, [75, 117, 160, 190]], [/\bpoutine$/, [250, 370, 550, 700]], [/\bonion rings$/, [70, 110, 160, 190]], [/\bpopcorn$/, [40, 80, 120, 150]],
  [/\bsubs?$/, [230, 230, 420, 420]],
];
const SIZE_AT = { small: 0, tall: 0, kids: 0, short: 0, medium: 1, regular: 1, grande: 1, large: 2, big: 2, footlong: 2, venti: 3, "extra large": 3, jumbo: 3 } as const;

/** What a "large" of this weighs, or null when a size word says little ("a large apple"). */
export function sizedGrams(query: string, size: string): number | null {
  const at = SIZE_AT[size.toLowerCase().replace(/[\s-]+/g, " ") as keyof typeof SIZE_AT];
  const table = SIZED.find(([re]) => re.test(query.toLowerCase().trim()));
  // Starbucks names its cups for what they hold.
  if (/^(?:tall|grande|venti)$/i.test(size) && table) return { tall: 355, grande: 473, venti: 591 }[size.toLowerCase() as "tall" | "grande" | "venti"];
  return at === undefined || !table ? null : table[1][at];
}

/** What a slice, bowl or handful of this food holds, where the usual guess for the word is far off. */
const MEASURED_AS: readonly [string, RegExp, number][] = [
  ["slice piece", /\bpizza$/, 107], ["slice piece", /\b(?:cake|cheesecake|pie|tourti[eè]re|quiche|tart)$/, 120], ["slice", /\b(?:cheese|cheddar|swiss|provolone|american)$/, 21],
  ["slice strip piece", /\bbacon$/, 9], ["slice", /\b(?:turkey|ham|salami|bologna|roast beef|deli meat|pastrami|prosciutto)$/, 28], ["slice piece", /\b(?:banana|zucchini|pumpkin) bread$|\bloaf$|\bcornbread$|\bbrownies?$/, 60],
  ["slice piece", /\b(?:lasagna|casserole|meatloaf|shepherd's pie)$/, 200], ["slice piece", /\b(?:watermelon|cantaloupe|honeydew|melon)$/, 150], ["slice", /\btomato(?:es)?$/, 20],
  ["piece", /\b(?:chicken|salmon|fish|steak|cod|tilapia|halibut|turkey|pork|beef)$/, 120], ["piece", /\bfruit$/, 130], ["piece", /\bsushi$/, 30], ["piece", /\b(?:candy|gum|chocolate)$/, 8],
  ["cup", /\bpopcorn$/, 8], ["cup", /\b(?:chips|crisps|doritos|cheetos|tostitos)$/, 28], ["cup", /\bpretzels$/, 45], ["cup", /\b(?:crackers|goldfish)$/, 60], ["cup", /\b(?:lettuce|greens|romaine)$/, 40], ["cup", /\b(?:almonds|nuts|cashews|peanuts|walnuts|pecans|pistachios)$/, 135],
  ["cup", /\b(?:grapes|strawberries|berries|cherries|raspberries|blackberries|pineapple|watermelon|cantaloupe|melon|mango|fruit)$/, 150], ["cup", /\bbroccoli$/, 125], ["cup", /\b(?:carrots|vegetables|celery|cucumbers?|peppers|green beans|snap peas|zucchini|cauliflower|asparagus|mushrooms)$/, 125], ["cup", /\bice cream$/, 135],
  ["cup", /\b(?:chicken|turkey|beef|ham|pork|shrimp|tuna|salmon|cheese)$/, 135], ["tbsp", /\b(?:parmesan|(?:shredded|grated|parmesan) cheese)$/, 5], ["cup", /\bparmesan$/, 100],
  ["cup", /\b(?:wine|champagne|prosecco|ros[eé])$/, 148], ["cup", /\b(?:whisk(?:e)?y|bourbon|scotch|rum|vodka)$/, 44], ["bottle", /\b(?:beer|lager|cider|cooler|ale|ipa)$/, 355], ["bottle", /\bwine$/, 740],
  ["can", /\b(?:tuna|salmon|sardines)$/, 120], ["can", /\b(?:soup|chili|beans|corn|chickpeas|ravioli|vegetables|peas|tomatoes)$/, 400],
  ["scoop", /\b(?:ice cream|gelato|sorbet)$/, 66], ["scoop", /\b(?:rice|potatoes|pasta|beans)$/, 100],
  ["handful", /\b(?:blueberries|raspberries|strawberries|berries|grapes|cherries|baby carrots|carrots)$/, 75], ["handful", /\b(?:popcorn)$/, 8], ["handful", /\b(?:spinach|kale|lettuce|greens|arugula)$/, 25],
  ["bowl", /\b(?:salad)$/, 150], ["bowl", /\bpopcorn$/, 30], ["bowl", /\b(?:chips|crisps|pretzels|crackers)$/, 60], ["bowl", /\bice cream$/, 130], ["bowl", /\b(?:soup|chili|stew|chowder|pho|curry)$/, 340], ["bowl", /\b(?:rice|pasta|fruit|grapes|strawberries|berries)$/, 200],
  ["bag", /\bpopcorn$/, 80], ["bag", /\b(?:timbits?|do(?:ugh)?nut holes?)$/, 200],
];
export function measuredGrams(query: string, unit: string): number | null {
  const said = query.toLowerCase().trim();
  return MEASURED_AS.find(([units, re]) => units.split(" ").includes(unit) && re.test(said))?.[2] ?? null;
}

/** What one ordinary helping of this food weighs, or null. */
export function helpingGrams(query: string): number | null {
  const said = query.toLowerCase().replace(/[^a-z0-9'&\s-]/g, " ").replace(/\s+/g, " ").trim();
  return find(HELPING, said);
}
