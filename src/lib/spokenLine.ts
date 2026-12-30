import { respellFoods } from "./spokenSound";
import { MEASURE_WORD, readAmount, writeAmounts } from "./spokenAmount";

/**
 * Turns what a phone heard into a plain list of foods, before `parseFoodLogLocally` splits it: "um so for lunch I had like
 * three tacos no wait two and a coke from the truck" is "two tacos and a coke". Everything here is words about the telling
 * (fillers, corrections, where and when) and never about the food.
 */

const NUMBER = String.raw`(?:\d[\d./]*|½|¼|¾|⅓|⅔|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|half|quarter|couple|few|several|dozen)`;
const MEAL = String.raw`(?:breakfast|brunch|lunch|dinner|supper|dessert|(?:an?\s+)?(?:(?:late|midnight|afternoon|morning|quick)\s+)*snacks?)`;

/** Sounds and throat-clearing, wherever they are. */
const FILLER = /(?:^|(?<=[\s,]))(?:u+[mh]+|erm?|h+m+|you\s+know|i\s+(?:think|guess|believe)|let(?:'?s|\s+us|\s+me)\s+see|to\s+be\s+honest|honestly|basically|obviously)(?=[\s,.]|$)[,.]*\s*/gi;
/** Words a sentence starts with that say nothing: "so", "oh and", "yeah". */
const OPENER = /^(?:so|oh|ok(?:ay)?|well|and|yeah|yep|yes|like|alright|all\s+right|right|then|also|just|hey|hi)\b[,\s]+/i;
/** "I had", "we split", "I packed", "I finished off". */
const ATE = String.raw`(?:had|have|ate|eat|drank|drink|got|get|grabbed|made|packed|finished(?:\s+(?:off|up))?|ordered|picked\s+up|split|shared|cooked|tried|snacked\s+on|munched\s+on|weighed(?:\s+out)?|meal[\s-]*prepped|prepped|chugged|downed|inhaled|bought|did|went\s+with|treated\s+myself\s+to)`;
const TOLD = new RegExp(String.raw`^(?:(?:i|we)(?:'ve|\s+have|\s+did)?\s+)?(?:(?:just|also|only|then|actually|kinda|probably|already)\s+)*(?:${ATE}|was\s+(?:eating|having|drinking)|(?:i'm|i\s+am|we're)\s+(?:having|eating|drinking))\b[:,]?\s+(?=\S)`, "i");
/** "It was 1/3 cup of cashews", but not "it was a long day". */
const IT_WAS = /^it\s+was\s+(?=(?:(?:about|like|around|maybe)\s+)?(?:\d|half\b|an?\s+(?:can|cup|bowl|slice|glass|bag|piece|handful|bottle)\s+of\b))/i;
/** "I'll log two eggs", "I want to add a banana". */
const WILL_LOG = /^(?:i(?:'ll|\s+will|'m\s+(?:going\s+to|gonna)|\s+want\s+to|\s+need\s+to|'d\s+like\s+to)|let(?:'s|\s+me)|(?:can|could)\s+you)\s+(?:please\s+)?(?:log|add|record|track|have|put\s+down)\s+(?=\S)/i;
/** "Dinner:", "night shift snack:", "for breakfast at 6 am". */
const LABEL = new RegExp(String.raw`^${MEAL}\b[^:,;]{0,30}:\s*|^(?:[a-z'-]+\s+){0,4}(?:${MEAL}|meal\s*prep|meal|today|log|note|snack|workout)\s*:\s*|^(?:for|at)\s+(?:my\s+|a\s+)?${MEAL}\b(?:\s+at\s+\d+(?::\d+)?\s*(?:am|pm)?)?(?:\s+(?:today|tonight|yesterday))?[,\s]+(?:(?:it\s+)?was\s+)?|^(?:my\s+)?${MEAL}\s+(?:today\s+)?was\s+|^(?:today|tonight|this\s+morning|this\s+afternoon|last\s+night|earlier)[,\s]+`, "i");

/** "While I was watching tv and studying": what follows the "and" is more of the telling, not a food. */
const DOING = String.raw`(?:(?!(?:pudding|stuffing|icing|frosting|dressing|string|spring|herring|king)\b)[a-z]+ing|i|we|he|she|they|it|my|the|his|her|our|their|got|went|was|were|had|came|did|then|before|after|while|friends|family|kids|mom|mum|dad|school|work|gym|bed|tv)\b`;
/** Where, when and why. A food never starts with these. */
const ASIDE = new RegExp([
  String.raw`\s+(?:right\s+now|just\s+now|earlier|today|tonight|yesterday|last\s+night|this\s+(?:morning|afternoon|evening)|as\s+usual|again|on\s+(?:the|my|a|our)\s+(?:way|road|go|run|drive|bus|train|couch|side|top|break|walk|walk\s+home|porch|patio|deck|plane|trail|beach|boat|hike|trip|job|subway|ferry|lunch\s+break)(?:\s+(?:to|home|back|over|out)\b[^,;.]*)?|by\s+the\s+[a-z]+|(?:straight|right)\s+(?:from|out\s+of)\s+(?:the|a)\s+[a-z]+|out\s+of\s+the\s+[a-z]+|blended(?:\s+(?:up|in|together))?|(?:(?:sprinkled|melted|spread|poured|stirred|mixed|grated)\s+)?(?:on\s+top|on\s+it|in\s+it|over\s+it|in)|(?:sprinkled|stirred)|for\s+(?:me|now|tomorrow|tonight|later))(?=\s*(?:$|[,;.]|(?:and|with|plus)\b))`,
  String.raw`\s+for\s+(?:my\s+|a\s+)?${MEAL}(?:\s+at\s+\d+\s*(?:am|pm)?)?(?=\s*(?:$|[,;.]|(?:and|with|plus)\b))`,
  String.raw`\s+during\s+[a-z]+(?=\s*(?:$|[,;.]|(?:and|with|plus)\b))`,
  String.raw`\s+(?:while|because|since|before|after|during|when)\s+(?:i|i'm|we|he|she|they|my|the|a)\b[^,;.]*?(?=\s*(?:$|[,;.]|\b(?:and|with|plus|then)\s+(?:some\s+)?(?:${NUMBER}|some)\b|\b(?:and|plus|then)\s+(?!${DOING})))`,
  String.raw`\s+(?:while|because|since|before|after|during|when)\s+(?:work|bed|school|class|church|practice|training|intervals|yoga|soccer|hockey|swimming|lunch|dinner|breakfast|noon|studying|working|watching|packing|running|lifting|driving|cooking|mowing|cleaning|walking)\b[^,;.]*?(?=\s*(?:$|[,;.]|\b(?:and|with|plus|then)\b))`,
  String.raw`\s+(?:at|in)\s+(?:the|my|a|our)\s+(?!side)[a-z' -]*?(?=\s*(?:$|[,;.]|\b(?:and|with|plus)\b))`,
  String.raw`\s+(?:at|down\s+at)\s+(?!\d|noon|midnight|the\b|my\b|a\b|our\b)[a-z][a-z'& -]*?(?=\s*(?:$|[,;.]|\b(?:and|with|plus|then)\b))`,
  String.raw`\s+(?:too|as\s+well)(?=\s*(?:$|[,;.]|\b(?:and|with|plus)\b))`,
  String.raw`\s+at\s+(?:\d+(?::\d+)?\s*(?:am|pm)|noon|midnight|work|home|school)\b`,
  String.raw`,?\s+(?:pre|meal[\s-]*)?prepped\b[^,;.]*`,
  String.raw`\s+(?:from|off)\s+(?!scratch)[a-z0-9'’&.\s-]*?(?=\s*(?:$|[,;]|\b(?:and|with|plus|then)\b))`,
].join("|"), "gi");

/** "No dressing", "without sugar", "hold the mayo": what was not eaten. */
const WITHOUT = /[,\s]+(?:(?:with\s+)?no(?!\s+(?:wait|make|sorry|actually|i\b|an?\b|it\b|that\b))|without(?:\s+any)?|hold\s+the)\s+(?!\d)[a-z' -]+?(?=\s*(?:$|[,;.]|\b(?:and|with|plus)\b))/gi;

/** "No wait", "make that", "I mean", or a bare "no" or "actually" between commas. */
const CORRECTION = new RegExp(String.raw`[,;.\s]+(?:(?:no|oh)[,\s]+)?(?:no\s+actually|(?:wait|sorry|scratch\s+that|i\s+mean|or\s+rather|correction)(?:[,\s]+no)?|make\s+(?:that|it)|(?<=,\s*)actually|actually(?=\s+(?:no\b|make\b|it\s+was\b))|(?<=,\s*)no(?=\s*,|\s+(?:it\s+was|an?|${NUMBER})\b)|(?<=\w\s)no(?=\s+(?:it\s+was|i\s+(?:only\s+)?(?:had|ate))\b))[,\s]+(?:(?:no|actually|wait|sorry)[,\s]+)*(?:(?:it\s+was|(?:make|call)\s+(?:that|it)|i\s+(?:only\s+|just\s+)?(?:had|ate|meant))\s+)?(?:(?:only|just|more\s+like)\s+)?`, "i");
/** "A sub, so half a turkey sub": the second time is the amount. */
const SAID_TWICE = new RegExp(String.raw`(?:^|(?<=(?:,|\band|\bwith)\s*))(?:an?|some|the)\s+(?:(?:bunch|bowl|bag|plate|lot)\s+of\s+)?([a-z]+)[,\s]+(?:so|actually|well)\s+(?:(?:about|like|around|maybe|just|only)\s+)*(?=${NUMBER}\s+(?:an?\s+)?(?:[a-z]+\s+){0,2}\1s?\b)`, "gi");
const CLAUSE_BREAK = /(?:,|;|\band\b|\bwith\b|\bplus\b|\bthen\b)\s*/gi;
const SIZE = /\b(?:small|medium|large|big|tall|grande|venti|regular|extra\s+large)\b/i;

/** "Two cups of popcorn, sorry, three cups". */
const ONLY_MEASURE = new RegExp(String.raw`^${MEASURE_WORD}(?:\s+of)?\s+\u0002$`, "i");
const LEADING_MEASURE = new RegExp(String.raw`^${MEASURE_WORD}\s+(?:of\s+)?`, "i");

function correct(line: string): string {
  let text = line;
  for (let round = 0; round < 3; round += 1) {
    const marker = CORRECTION.exec(text);
    if (!marker || !marker.index) return text;
    const before = text.slice(0, marker.index);
    const after = text.slice(marker.index + marker[0].length);
    const cut = [...before.matchAll(CLAUSE_BREAK)].at(-1);
    const from = cut ? cut.index + cut[0].length : 0;
    CLAUSE_BREAK.lastIndex = 0;
    const next = CLAUSE_BREAK.exec(after);
    CLAUSE_BREAK.lastIndex = 0;
    const said = (next ? after.slice(0, next.index) : after).trim();
    const tail = next ? after.slice(next.index) : "";
    if (!said) return `${before}${next ? `, ${tail.replace(/^,\s*/, "")}` : ""}`;
    const wrong = before.slice(from).trim();
    const amount = readAmount(writeAmounts(`${said} \u0002`));
    const size = new RegExp(String.raw`^(?:an?\s+|the\s+)?(${SIZE.source})(?:\s+one)?$`, "i").exec(said);
    let fixed = said;
    if (size) fixed = SIZE.test(wrong) ? wrong.replace(SIZE, size[1]!) : `${size[1]} ${wrong}`;
    // "Three nuggets, no, six" keeps the nuggets.
    else if (amount.stated && ONLY_MEASURE.test(amount.rest)) fixed = `${said.replace(/\s+of$/i, "")} of ${readAmount(writeAmounts(wrong)).rest.replace(LEADING_MEASURE, "")}`;
    else if (amount.stated && amount.rest === "\u0002") fixed = `${said} ${readAmount(writeAmounts(wrong)).rest}`;
    text = `${before.slice(0, from)}${fixed}${tail ? ` ${tail}` : ""}`.replace(/\s+,/g, ",");
  }
  return text;
}

/** What phones write for food words that sound the same. */
const HEARD: readonly [RegExp, string][] = [
  [/\b(?:peace|peas)\s+of\b/gi, "piece of"],
  [/\bserial\b/gi, "cereal"],
  [/\bflower\s+(?=tortillas?|wraps?)/gi, "flour "],
  [/\b(?:cesar|ceasar|cesear|seizer|seasar)\s+(?=salads?|wraps?|dressing|chicken)/gi, "caesar "],
  [/\bcold\s+slaw\b/gi, "coleslaw"],
  [/\bcatch\s*up\b|\bcatsup\b/gi, "ketchup"],
  [/\b(?:sir|sear)\s+up\b/gi, "syrup"],
  [/\bexpresso\b/gi, "espresso"],
  [/\bhumus\b|\bhummis\b/gi, "hummus"],
  [/\bchilly\b/gi, "chili"],
  [/\bmayo\b/gi, "mayonnaise"],
  [/\bguac\b/gi, "guacamole"],
  [/\bmash(?:ed)?\s+(?:potatos?|potatoe)\b|\bmash\s+potatoes\b/gi, "mashed potatoes"],
  [/\b(?:sammich(?:es)?|sammie|sando|sandwhich|sandwitch)\b/gi, "sandwich"],
  [/\bp\s*b\s*(?:&|and|n)\s*j(?:elly)?\b/gi, "peanut butter and jelly sandwich"],
  [/\bbro(?:c|k|ck)?ol+(?:i|y|ie)\b|\bbrok+ol+i\b|\bbroccol(?:y|ie)\b/gi, "broccoli"],
  [/\b(?:zoo|zu|zuc|zuch)[ck]+[eiy]+n+[eiy]+s?\b/gi, "zucchini"],
  [/\b(?:keen|kin|quin)[\s-]?w?(?:ah?|oah?)\b/gi, "quinoa"],
  [/\b(?:no+[ck]*q?[ck]?(?:ui|i|ey|y)|n[iy]o?[ck]+[iy]|gnocc?hi|nyokk?i)\b/gi, "gnocchi"],
  [/\b(?:[ck]as+a|case\s+a|[ck]es+a|queso|quesa)[\s-]?d+(?:il+|e|i|ee)[ey]?ah?(s?)\b/gi, "quesadilla$1"],
  [/\btoona\b/gi, "tuna"],
  [/\b[ckq][aeuiw]{0,3}h?y?[\s-]?s+[uae]{0,2}h?[\s-]?d+[iey]{1,3}h?[\s-]?(?:y|l)[ae]*h?(s?)\b/gi, "quesadilla$1"],
  [/\b(?:or|hor|oar|ore)[\s-]?chata\b/gi, "horchata"],
  [/\bsmoo?[vf](?:ie|y)(s?)\b/gi, "smoothie$1"],
  [/\b(?:oh|oat|old)[\s-]?(?:meal|mill)\b(?=\s*(?:$|[,.]|(?:and|with|for|plus)\b))|\boat[\s-]?meal\b/gi, "oatmeal"],
  [/\b(?:locks|lax|lochs)\b/gi, "lox"], [/\bsch?h?mea?r\b/gi, "cream cheese"],
  [/\bcross[\s-]?(?:on|ant|aunt)(s?)\b/gi, "croissant$1"],
  [/\b(?:pat|pad|pod)[\s-]?(?:tie|thigh|tai)\b/gi, "pad thai"],
  [/\bbul[\s-]?go+[\s-]?g(?:ee|i|y)\b/gi, "bulgogi"],
  [/\b(?:nah|nan|na)[\s-]?(?:nye|nai|ny|nigh)[\s-]?mo[eh]?\b/gi, "nanaimo"],
  [/\bsk?[ck]?amp(?:ee|y|ie|i)\b/gi, "scampi"],
  [/\bveggies\b/gi, "vegetables"],
  [/\bspag(?:h?et+i|heti+)\b/gi, "spaghetti"],
  [/\b(?:one|won|wan|want)[\s-]?tons?\b/gi, "wontons"],
  [/\b(bowl|cup|order)\s+of\s+(?:foe|fuh|faux)\b/gi, "$1 of pho"],
  [/\b(?:year\s+oh|yee?ro|euro|hero)(?=\s*(?:$|,|(?:and|with|plate|wrap)\b))/gi, "gyro"],
  [/\b(chicken|fish|lamb|beef|vegetable|green|red|yellow)\s+(?:quarry|query|carry|courier)\b/gi, "$1 curry"],
  [/\b(green|iced|milk|black|herbal|bubble|chai)\s+tee\b/gi, "$1 tea"],
  [/\b[ck][ou]m+b(?:u|oo)[\s-]?cha\b/gi, "kombucha"],
  [/\b(?:wok|walk|gwa[ck]|gua[ck]|what)[\s-]*a[\s-]*mol[eyi]+\b/gi, "guacamole"],
  // A number in the name is not an amount.
  [/\b(?:7|seven)[\s-]?up\b/gi, "lemon-lime soda"],
  [/\b(?:3|three)\s+musketeers\b(?:\s+bars?)?/gi, "musketeers bar"],
  [/\b(?:pierog(?:y|ie|i|ies)|pero(?:gy|gie|gies|gi)|per\s?o(?:gies|gees)|pur?oh?gies)\b/gi, "perogies"],
  [/\b(?:poo+[\s-]?teen|pou?tin|putin|poutin)\b/gi, "poutine"],
  [/\btim[\s-]bits\b/gi, "timbits"],
  [/\bkit\s*cat\b/gi, "kit kat"],
  [/\bsir[\s-]?loin\b|\bsir\s+lion\b/gi, "sirloin"],
  [/\bsore\s+dough\b|\bsour\s+dough\b/gi, "sourdough"],
  [/\bavacado(s?)\b/gi, "avocado$1"],
  [/\b(?:you|yo|yoh)\s?gurt\b|\byogh?ourt\b/gi, "yogurt"],
  [/\bbrussels?\s+sprouts?\b/gi, "brussels sprouts"],
  [/\b(?:su(?:e)?\s?she|sooshi)\b/gi, "sushi"],
  [/\b(chicken|turkey|veggie|caesar|tuna|ham)\s+rap\b/gi, "$1 wrap"],
  [/\b(dinner|egg|spring|california|cinnamon|sushi|pizza)\s+role(s?)\b/gi, "$1 roll$2"],
  [/\bbagle(s?)\b/gi, "bagel$1"],
  [/\bbred\b/gi, "bread"],
  [/\b(?:karats?|carets?|carats?)\b/gi, "carrots"],
  [/\bbetter\b(?=\s*(?:$|,|and\b))/gi, "butter"],
  [/\b(?:jalape(?:n|ñ)o|halapeno|jalepeno)(s?)\b/gi, "jalapeno$1"],
  [/\bmac(?:aroni)?\s*(?:'?n'?|&)\s*cheese\b/gi, "mac and cheese"],
  [/\bdr\.\s*(?=pepper)/gi, "dr "],
  [/\bmash\b(?=\s*(?:$|,|and\b))/gi, "mashed potatoes"],
  [/\b(?:four|4)[\s-]piece\b/gi, "4 piece"], [/\bsix[\s-]piece\b/gi, "6 piece"], [/\bten[\s-]piece\b/gi, "10 piece"], [/\btwenty[\s-]piece\b/gi, "20 piece"],
  [/\bstake\b/gi, "steak"],
  [/\bsammon\b/gi, "salmon"], [/\bs[iy]r+[iu]p\b/gi, "syrup"], [/\bgat[eo]r[\s-]?aid\b/gi, "gatorade"], [/\bryce\b/gi, "rice"], [/\blow?\s+(?:main|mane|mein|mine)\b/gi, "lo mein"], [/\bminn?[ie]e?\s+strone\b/gi, "minestrone"], [/\btick[ae]?\s+a\s+(?=masala)/gi, "tikka "],
  [/\brise\s+(?=cakes?\b|and\s+beans\b|pudding\b|bowls?\b|noodles?\b)/gi, "rice "], [/\b(white|brown|fried|jasmine|basmati|of)\s+rise\b/gi, "$1 rice"],
  [/\b(tomato|chicken|noodle|lentil|vegetable|mushroom|pea|onion|bean|miso|potato|squash|barley|of)\s+soap\b/gi, "$1 soup"],
  [/\bleaks?\b(?=\s+(?:and\s+potato|soup|quiche)\b)/gi, "leek"], [/\b(?:earl\s+(?:grey|gray))\s+tee\b/gi, "earl grey tea"], [/\b(cup|mug)\s+of\s+tee\b/gi, "$1 of tea"],
  [/\bb[ao][hn]n?\s+(?:me|mee|mi)\b/gi, "banh mi"], [/\b(?:con|kon|cun)[\s-]?(?:gee|jee|ji|gy)\b/gi, "congee"], [/\b(whole|cream\s+of)\s+we[ae]?t\b/gi, "$1 wheat"], [/\bweat\s+(?=bread|toast|thins?|bagel)/gi, "wheat "],
  [/\b(?:way|weigh)\s+(?=(?:protein|powder|isolate)\b)/gi, "whey "], [/\b(ripe|green|juicy|bartlett|asian|an?)\s+pair\b(?!\s+of\b)/gi, "$1 pear"], [/\bpairs\b(?=\s*(?:$|,|and\b))/gi, "pears"],
  [/\b(?:meat|meet)\s*bawls?\b/gi, "meatballs"],
  [/\bbeen\s+(?=burritos?|soup|dip|and\s+cheese|tacos?)/gi, "bean "],
  [/\bbury\s*toe?s?\b|\bbrito\b/gi, "burrito"],
  [/\bbear\b(?=\s*(?:$|,|and\b))/gi, "beer"],
  [/\b(?:doughnut|donut)\s+holes?\b/gi, "doughnut holes"],
];
/** "To eggs" and "for strips of bacon" at the start of a food are counts. */
const HEARD_COUNT: readonly [RegExp, string][] = [
  [/(^|,\s*|\b(?:and|with|plus|had|ate)\s+)(?:to|too)\s+(?=(?:[a-z'-]+\s+){0,2}[a-z'-]+s\b)/gi, "$1two "],
  [/(^|,\s*|\b(?:and|with|plus|had|ate)\s+)for\s+(?=(?!breakfast|brunch|lunch|dinner|supper|snacks?|dessert)(?:[a-z'-]+\s+){0,2}[a-z'-]+s\b)/gi, "$1four "],
  [/(^|,\s*|\b(?:and|with|plus|had)\s+)won\s+(?=[a-z])/gi, "$1one "],
  // "A flour tortilla too eggs", but not "a salad too and a coke".
  [/(?<=[a-z]{3,})\s+too\s+(?=(?!(?:and|with|plus|as)\b)(?:[a-z'-]+\s+)?[a-z'-]+s\b)/gi, ", two "],
];

const MEASURED = String.raw`(?:(?:about|around|like|maybe|roughly|probably|only|just)\s+){0,2}(\d[\d./]*(?:\s+\d+\/\d+)?|${NUMBER}(?:\s+(?:and\s+a\s+half|an?(?=\s+(?:kilo|pound|cup|lit))|hundred(?:\s+(?:and\s+)?(?:twenty|fifty|seventy[\s-]five))?))?)\s*-?\s*(${MEASURE_WORD})`;
/** "Chicken breast, 150 grams", "broccoli 1 cup": the amount after the food. */
const AMOUNT_LAST = new RegExp(String.raw`(^|,\s*|;\s*|\b(?:and|with|plus)\s+)((?:(?!(?:and|with|plus|of)\b)[a-z0-9%'’/_-]+\s+){0,5}?(?!(?:and|with|plus|of|about|around|like|maybe)\b)[a-z%'’_-]+)(?:,\s*(?:weighed(?:\s+out)?,?\s*)?|\s+)${MEASURED}(?=\s*(?:$|[,;.]|(?:and|with|plus|total|cooked|raw)\b))(?!\s+of\b)`, "gi");
/** "Grilled 6 ounces of salmon". */
const GRILLED_FIRST = new RegExp(String.raw`(^|,\s*|\b(?:and|with|plus)\s+)(grilled|baked|steamed|roasted|fried|boiled|cooked|smoked)\s+(\d[\d./]*\s*${MEASURE_WORD})\s+of\s+`, "gi");
/** "A handful of cashews, 40 grams": the weight is the better of two amounts. */
const WEIGHED_TOO = new RegExp(String.raw`(^|,\s*|\b(?:and|with|plus)\s+)(?:an?|some|the)\s+(?:(?:big|large|small|huge)\s+)?(?:handful|bowl|plate|piece|cup|scoop|serving|glass|bag|side|can|bottle)\s+of\s+([a-z][a-z' -]*?),?\s*,\s*(?:(?:weighed(?:\s+out)?(?:\s+at)?|about|maybe|like|around|roughly|probably),?\s*)*(\d[\d.]*)\s*(g|grams?|oz|ounces?|ml|millilit(?:er|re)s?|fl\s*oz)\b(?!\s+of\b)`, "gi");
/** One word of description after a comma: "steak, grilled", "a latte, grande". */
const AFTERTHOUGHT = /(?:,\s*|\s+(?=the\s+[a-z\s]*size\b))(?:weighed(?:\s+(?:out|after|before|without|with)\b[^,;.]*)?|drained|peeled|heated(?:\s+up)?|warmed(?:\s+up)?|microwaved|sliced|chopped|unsweetened|the\s+(?:[a-z]+\s+){0,3}size|re-?heated|cooked|raw|grilled|baked|black|plain|firm|grande|venti|tall|large|small|medium|homemade|toasted|iced|hot|cold|(?<=\b(?:shakes?|milkshakes?|smoothies?|bars?|milk|ice\s+cream|yogurt|pudding|powder|cake|muffins?|cookies?|doughnuts?|donuts?|frosty|blizzard|protein)\s*,\s*)(?:chocolate|vanilla|strawberry)|leftovers?|please|fried|roasted|steamed|oven[\s-]baked|pan[\s-]fried|(?:the\s+|a\s+)?(?:big|small|large)\s+one|cut\s+in\s+half|the\s+works|i\s+was\s+starving)(?=\s*(?:$|[,;.]))/gi;
/** A kind said after the food: "ground beef, raw", "a cup of milk, chocolate". It changes what the food is, so it goes in front. */
const KIND_LAST = /^(raw|uncooked|unsweetened|fried)(?=$|\s+(?:and|with|plus)\b)/i;
const FLAVOUR_LAST = /^(chocolate|vanilla|strawberry)(?=$|\s+(?:and|with|plus)\b)/i;
const FLAVOURED = /\b(?:shakes?|milkshakes?|smoothies?|bars?|milk|ice\s+cream|yogurt|pudding|powder|cake|muffins?|cookies?|doughnuts?|donuts?|frosty|blizzard|protein)$/i;
/** "Two eggs and 150 g of " in "two eggs and 150 g of chicken breast". */
const BEFORE_FOOD = new RegExp(String.raw`^(?:.*\b(?:and|with|plus)\s+)?(?:(?:about|around|like|maybe|roughly|some|the|${NUMBER})\s+)*(?:\d[\d./]*\s*)?(?:${MEASURE_WORD}\s*)?(?:(?:big|large|small|tall)\s+)?(?:(?:glass(?:es)?|bowls?|cans?|bottles?|bags?|plates?|handfuls?|servings?|cartons?|tubs?)\s+)?(?:of\s+)?`, "i");

function kindFirst(line: string): string {
  // "1,5 cups" is one amount.
  const parts = line.split(/\s*,(?!\d)\s*/);
  for (let at = 1; at < parts.length; at += 1) {
    let food = at - 1;
    // "Ground beef, 150 grams, raw".
    while (food > 0 && !parts[food]!.replace(BEFORE_FOOD, "")) food -= 1;
    const kind = KIND_LAST.exec(parts[at]!) ?? (FLAVOURED.test(parts[food]!) ? FLAVOUR_LAST.exec(parts[at]!) : null);
    const before = BEFORE_FOOD.exec(parts[food]!)?.[0] ?? "";
    const named = parts[food]!.slice(before.length);
    if (!kind || !named) continue;
    if (!named.toLowerCase().includes(kind[1]!.toLowerCase())) parts[food] = `${before}${kind[1]} ${named}`;
    parts[at] = parts[at]!.slice(kind[0].length).trim();
  }
  return parts.filter(Boolean).join(", ");
}
/** "A latte, grande" is a grande latte. */
const SIZE_LAST = /(^|,\s*|\b(?:and|with|plus)\s+)(an?\s+)?((?:[a-z]+\s+){0,3}(?:coffee|latte|cappuccino|tea|mocha|americano|frappuccino|coke|pop|soda|fries|poutine|smoothie|shake)),\s*(grande|venti|tall|large|small|medium)(?=\s*(?:$|[,;.]))/gi;
const EXTRA = /\b(with|and)\s+(?:(?:lots|a\s+lot|plenty)\s+of\s+)?(?:extra|double|tons\s+of)\s+(?!large\b)(?=[a-z])/gi;
/** Said about the day, not the food: "I'm running late", "not proud of it". */
const CHATTER = /[,;]\s*(?:(?:so|but|and|which|cause|because|cuz)\s+)?(?:i(?:'m|'ve|'ll)?|it(?:'s)?|that(?:'s)?|he|she|they|we(?:'re)?|you|not|barely|don't|didn't|kinda|super|very|no\s+idea|cut\s+in|everything|which|but|because|cuz)\s+(?![^,;]*\b(?:\d|had|ate|drank)\b)[^,;]*(?=[,;]|$)/gi;
/** Leaves on a sandwich are part of it: "a turkey wrap with lettuce and tomato". */
const GARNISH = /\b((?:sandwich|wrap|burger|sub|hoagie|taco|burrito|bagel|bowl|sammich)(?:es|s)?)\s+with\s+(?:(?:lettuce|tomato(?:es)?|onions?|sprouts|everything(?:\s+on\s+it)?|the\s+works)(?:\s*,\s*and\s+|\s*,\s*|\s+and\s+)?)+(?=\s*(?:$|[,;.]|[a-z]))/gi;
/** "Mom made perogies". */
const COOK = /^(?:my\s+)?(?:mom|mum|dad|wife|husband|partner|grandma|nana|grandpa|roommate|friend|sister|brother|boyfriend|girlfriend)\s+(?:made|cooked|bought|brought|gave|got|baked)\s+(?:me\s+|us\s+)?/i;
/** "Perogies, I had like six of them": the count of what was just named. */
const OF_THEM = new RegExp(String.raw`(^|,\s*|\b(?:and|with|plus)\s+)((?:(?!(?:and|with|plus)\b)[a-z'_-]+\s+){0,4}(?!(?:and|with|plus)\b)[a-z'_-]+)(?:,\s*[^,;0-9]*?)??,\s*(?:(?:so|but|and|i\s+(?:only\s+)?(?:had|ate)|like|about|maybe|around|probably)\s+)*(${NUMBER}(?:\s+an?\s+half)?)(?:\s+(?:of\s+)?(?:them|those|it|these))\b`, "gi");
const LEFTOVER = /(^|,\s*|\b(?:and|with|plus|a|an|the|some|of|my)\s+)left[\s-]?over\s+(?=[a-z])/gi;
/** "Some of his fries", "the rest of my rice": it was the food, and how much was not said. */
const SOME_OF = /(^|,\s*|\b(?:and|with|plus)\s+)(?:(?:some|most|the\s+rest|all|a\s+(?:little|bit))\s+of\s+(?:the|his|her|their|my|our)|(?:his|her|their|my|our))\s+(?=[a-z])/gi;

/** An eaten-on-something food is two foods: "eggs on toast", "curry over rice". */
const SERVED_ON = new RegExp(String.raw`\s+(?:on|over|onto)\s+(?:top\s+of\s+)?(?=(?:${NUMBER}\s+(?!(?:bun|roll|stick|side|plate|kaiser)\b)|(?:[a-z]+\s+)?(?:toast|rice|noodles|crackers|rice\s+cakes?|pasta|quinoa)\b))`, "gi");
const JOINED_BY = /\s*,?\s+(?:along\s+with|together\s+with|followed\s+by|as\s+well\s+as|and\s+(?:also|then)|then|plus)\s+/gi;

/**
 * A list said without a pause has no commas: "two eggs bacon a piece of toast". A new amount after a food starts a new food,
 * and so does a food after one that is finished ("hash browns", "burrito").
 */
const NEW_AMOUNT = new RegExp(String.raw`(?<=[a-z]{3,})(?<!\b(?:of|in|on|at|to|for|with|and|plus|from|over|about|around|like|maybe|than|the|had|ate|half|quarter|third|hundred|dozen|couple|few|or|per|by|into|as|have|got|point|${"one|two|three|four|five|six|seven|eight|nine|ten|twelve"}))\s+(?=(?:(?:an?|some|half\s+an?)\s+(?!half\b|quarter\b|bit\b|little\b|lot\b|day\b|week\b|time\b|few\s+(?:minutes|hours)\b)|(?:two|three|four|five|six|seven|eight|nine|ten|\d+(?!\s*%))\s+(?!(?:grain|cheese|bean|piece|inch|pack|alarm|layer|minute|hour|star|percent)\b))(?!${MEASURE_WORD})[a-z])`, "gi");
const NEW_MEASURE = new RegExp(String.raw`(?<=[a-z]{3,})(?<!\b(?:of|in|on|at|to|for|with|and|plus|from|over|about|around|like|maybe|than|the|half|hundred|dozen))\s+(?=(?:an?|one|two|three|four|\d+|\d\/\d|(?:an?\s+)?half(?:\s+an?)?|(?:an?\s+)?(?:quarter|third)(?:\s+of\s+a)?)\s+(?:cups?|slices?|pieces?|scoops?|tbsp|tablespoons?|glass|bowl|handful|can|bottle|bag|side|plate|order)\s+of\s)`, "gi");
const FINISHED = "(?:tomato|lettuce|pickles|onions?|back bacon|lox|scrambled eggs|fried eggs|eggs|hash browns?|grilled cheese|burrito|burger|cheeseburger|sandwich|wrap|taco|quesadilla|omelette|fries|onion rings|pancakes|waffles|toast|bagel|croissant|muffin|nuggets|wings|salad|soup|poutine|double double|coffee|latte|orange juice|oatmeal(?! (?:raisin |chocolate chip )?(?:cookies?|squares?|bars?))|yogurt|banana|apple|orange|broccoli|bacon|sausages?|salmon|steak|pizza|hot dogs?|spaghetti|lasagna|mac_and_cheese|chicken breast|mashed potatoes|baked potato|coleslaw|garlic bread|milk)";
const ANOTHER = "(?:mustard|home fries|cream cheese|scrambled eggs|eggs|bacon|sausages?|toast|hash browns?|fries|french fries|onion rings|coleslaw|tomato soup|chicken noodle soup|garlic bread|broccoli|asparagus|green beans|mashed potatoes|baked potato|sweet potatoes|brown rice|white rice|side salad|garden salad|caesar salad|orange juice|apple juice|black coffee|coffee|latte|double double|coke|diet coke|pepsi|sprite|lemonade|iced tea|beer|water|yogurt|banana|apple|grapes|strawberries|blueberries|cookies?|ice cream|timbits|pickle|hot dog|chips)";
const TWO_FOODS = new RegExp(String.raw`(^|,\s*|\b(?:and|with|plus)\s+)((?:[a-z0-9_/.-]+\s+){0,3}?${FINISHED})(?<!\b(?:banana|apple|orange|coffee|milk|oatmeal|steak|pizza|bacon|yogurt|broccoli)(?=\s+(?:chips|cookies?|ice\s+cream|fries|yogurt)))(?<!\b(?:potato|bagel|toast|onions?|pickles|tomato)(?=\s+chips))\s+(?=${ANOTHER}(?:\s*(?:$|[,;.])|\s+(?:and|with|plus|${FINISHED}|${ANOTHER})\b))`, "gi");
const PLAIN_FOOD = "(?:chicken|beef|fish|salmon|steak|pork|turkey|rice|beans|eggs|bacon|toast|broccoli|potatoes|salad|corn|peas|carrots|spinach|pasta|cheese|fruit|soup|crackers|avocado|tofu|quinoa|vegetables|coffee|juice|milk|yogurt|banana|apple|oatmeal)";
/** "Chicken rice beans": three plain foods in a row are a list. */
const THREE_FOODS = new RegExp(String.raw`(^|,\s*|\b(?:and|with|plus)\s+)(${PLAIN_FOOD}(?:\s+${PLAIN_FOOD}){1,5})(?=\s*(?:$|[,;.]|(?:and|with|plus)\b))`, "gi");

function splitUnmarked(line: string): string {
  let text = line.replace(NEW_MEASURE, ", ").replace(NEW_AMOUNT, ", ");
  text = text.replace(THREE_FOODS, (all, lead: string, foods: string, at: number) => {
    const words = foods.split(/\s+/);
    const goesOn = /^\s*and\s/i.test(text.slice(at + all.length));
    return words.length > 2 || (goesOn && /^(?:chicken|eggs|fish|salmon|steak|bacon)$/i.test(words[0]!) && !/^(?:salad|soup|pasta|cheese|rice)$/i.test(words[1]!)) ? lead + words.join(", ") : all;
  });
  for (let round = 0; round < 3; round += 1) text = text.replace(TWO_FOODS, "$1$2, ");
  return text;
}

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const digit = (word: string) => { const at = DIGITS.indexOf(word.toLowerCase()); return at < 0 ? word : String(at); };

export function tidySpoken(raw: string): string {
  let text = ` ${raw.trim().replace(/\s*\n\s*/g, ", ")} `.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().replace(/[.!?\s]+$/, "");
  const strip = () => {
    for (let last = ""; last !== text; ) {
      last = text;
      text = text.replace(OPENER, "").replace(WILL_LOG, "").replace(LABEL, "").replace(TOLD, "").replace(IT_WAS, "").trim();
    }
  };
  // One food with an "and" in it stays whole.
  text = text.replace(/\bmac(?:aroni)?\s*(?:and|'?n'?|&)\s*che+a?(?:se|ts|s)\b/gi, "mac_and_cheese").replace(/\bpeanut\s+butter\s+(?:and|n|&)\s+(jelly|jam)\b(?=\s*(?:sandwich|sammich|toast|$|[,.]))/gi, "peanut butter_and_$1").replace(/\b(zero|one|two|three|\d+)\s+point\s+(one|two|three|four|five|six|seven|eight|nine|\d)\b/gi, (_all, whole: string, part: string) => `${digit(whole)}.${digit(part)}`);
  text = text.replace(/[,\s]+(?:(?:oh|so|um+|uh+|and|then|i\s+(?:had|think|guess)|you\s+know)[,\s]*)+$/i, "").replace(/,\s*oh[,\s]+(?=and\b)/gi, " ");
  text = text.replace(FILLER, "").replace(/\s'?em\b/gi, " them");
  strip();
  // "Like" before an amount is a filler; "tastes like" never comes before one.
  text = text.replace(new RegExp(String.raw`(^|[\s,])like[,\s]+(?=(?:about|maybe|around|${NUMBER})\b)`, "gi"), "$1");
  for (const [heard, meant] of HEARD) text = text.replace(heard, meant);
  text = respellFoods(text);
  text = correct(text.replace(SAID_TWICE, ""));
  strip();
  for (const [heard, meant] of HEARD_COUNT) text = text.replace(heard, meant);
  text = text.replace(/\b(half|quarter|third|most|some|rest)\s+of\s+(?:his|her|their|my|our)\s+/gi, "$1 of the ").replace(SIZE_LAST, "$1$2$4 $3").replace(EXTRA, "$1 ").replace(COOK, "")
    .replace(OF_THEM, (_all, lead: string, food: string, amount: string) => `${lead}${amount} ${readAmount(food).rest}`).replace(/^(.*[a-z])\s+((?:\d+|one|two|three|four|five|six|eight|ten)\s+of\s+them)\b/i, "$1, $2").replace(OF_THEM, (_all, lead: string, food: string, amount: string) => `${lead}${amount} ${readAmount(food).rest}`)
    .replace(/\s+(?:were|was)\s+(?:left|there|leftover)\b[^,;]*/gi, "").replace(/\s+in\s+an?\s+((?:big|small|large|side|green|garden)\s+)?salad\b/gi, ", a $1salad").replace(CHATTER, "").replace(GARNISH, "$1, ");
  // A sub is sold by its length.
  text = text.replace(/\b(?:6|six)[\s-]*inch(?:es)?\s+(?=[a-z])/gi, "small ").replace(/\b(?:(?:12|twelve)[\s-]*inch(?:es)?|foot[\s-]?long)\s+(?=(?:[a-z]+\s+){0,4}subs?\b)/gi, "footlong ");
  text = text.replace(/\b(?:an?\s+)?(?:drizzle|side|order|dab|dash|squirt|bit)\s+of\s+/gi, "").replace(/\s+(?:drizzled?|on\s+the\s+side)(?=\s*(?:$|[,;.]))/gi, "");
  text = kindFirst(text).replace(GRILLED_FIRST, "$1$3 $2 ").replace(WEIGHED_TOO, "$1$3 $4 $2").replace(WITHOUT, "").replace(AFTERTHOUGHT, "").replace(ASIDE, "").replace(AFTERTHOUGHT, "");
  text = text.replace(LEFTOVER, "$1").replace(SOME_OF, "$1").replace(JOINED_BY, ", ").replace(SERVED_ON, ", ");
  text = text.replace(AMOUNT_LAST, (_all, lead: string, food: string, amount: string, unit: string) => {
    const known = readAmount(food);
    return `${lead}${amount} ${unit} ${known.stated ? known.rest.replace(/^(?:can|bottle|glass|cup|bag|bowl|piece|plate)s?\s+of\s+/i, "") : food}`;
  });
  text = splitUnmarked(text);
  return text.replace(/_and_/g, " and ").replace(/\s+/g, " ").replace(/\s+,/g, ",").replace(/^[,\s]+|[,\s]+$/g, "");
}
