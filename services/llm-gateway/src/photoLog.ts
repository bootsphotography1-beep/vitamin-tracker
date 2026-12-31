/** /photo-log pipeline, shared by the Worker and the stress-test harness.
 *
 *  1. Vision model -> strict JSON items (names, preparation, grams, portion
 *     hint, confidence, USDA query). Never macros.
 *  2. Deterministic macro grounding for every item, the person's stated fats
 *     and the hidden-ingredient prompts. */

import { referenceImage, referenceLegend, weighedPortions } from "../../../references/food-portions/visualReferences";
import { HIDDEN_LIBRARY, parseCaptionIngredients, suggestHiddenIngredients, type CaptionIngredient, type HiddenSuggestion } from "./shared/hidden";
import { scaleMacros, sumMacros, type GroundedFood, type Macros } from "./shared/macros";
import type { ModelRoute } from "./shared/policy";
import {
  VISION_JSON_SCHEMA,
  VISION_RESPONSE_SCHEMA,
  visionSystemPrompt,
  escalationReasons,
  sanitizeCaption,
  validateVisionJson,
  visionUserPrompt,
  type EscalationReason,
  type VisionItem,
} from "./shared/vision";
import type { JsonRequest, JsonResult, Usage } from "./providers";
import { groundAll } from "./grounding";

export interface GroundedItem extends VisionItem {
  food: GroundedFood | null;
  macros: Macros | null;
  /** True when the person's note set this item's amount. */
  fromCaption?: boolean;
}

export interface GroundedCaptionItem extends CaptionIngredient {
  food: GroundedFood | null;
  macros: Macros | null;
}

export interface GroundedSuggestion extends HiddenSuggestion {
  food: GroundedFood | null;
  macros: Macros | null;
}

export interface Attempt {
  model: string;
  provider: string;
  ms: number;
  usage: Usage;
  valid: boolean;
  resolution: "medium" | "high";
}

export interface PhotoLogResult {
  items: GroundedItem[];
  captionItems: GroundedCaptionItem[];
  hidden: GroundedSuggestion[];
  totals: Macros;
  model: string;
  escalated: boolean;
  escalationReasons: EscalationReason[];
  attempts: Attempt[];
}

export interface PhotoPipelineDeps {
  /** Internal benchmark control. Never taken from the HTTP request. */
  textOnlyReferences?: boolean;
  callModel: (route: ModelRoute, request: JsonRequest) => Promise<JsonResult>;
  ground: (query: string, options: { packaged?: boolean }) => Promise<GroundedFood | null>;
  /** False when policy or configuration rules the route out. */
  routeUsable: (route: ModelRoute) => boolean;
}

export interface PhotoPipelineRoutes {
  primary: ModelRoute;
}

export class UnreadablePhotoError extends Error {
  constructor(readonly attempts: Attempt[]) {
    super("Vision reply failed validation");
    this.name = "UnreadablePhotoError";
  }
}

export class NoUsableRouteError extends Error {
  constructor() {
    super("No vision route passes the provider policy");
    this.name = "NoUsableRouteError";
  }
}

function request(caption: string, mealSlot: string, image: { mime: string; base64: string }, resolution: "medium" | "high", framed: boolean): JsonRequest {
  return {
    system: visionSystemPrompt(framed),
    text: visionUserPrompt(caption, mealSlot),
    image,
    geminiSchema: VISION_RESPONSE_SCHEMA,
    jsonSchema: VISION_JSON_SCHEMA,
    resolution,
    maxOutputTokens: 900,
    temperature: 0.1,
  };
}

function macrosFor(food: GroundedFood | null, grams: number): Macros | null {
  return food ? scaleMacros(food.per100g, grams) : null;
}

export async function runPhotoPipeline(
  /** framed: the image is the square crop the person framed on their plate (see VISION_FRAMING_NOTE). */
  input: { image: { mime: string; base64: string }; caption?: string; mealSlot?: string; framed?: boolean },
  routes: PhotoPipelineRoutes,
  deps: PhotoPipelineDeps,
): Promise<PhotoLogResult> {
  const caption = sanitizeCaption(input.caption);
  const mealSlot = typeof input.mealSlot === "string" ? input.mealSlot.replace(/[^a-z ]/gi, "").slice(0, 20) : "";
  const framed = input.framed === true;
  const attempts: Attempt[] = [];
  if (!deps.routeUsable(routes.primary)) throw new NoUsableRouteError();
  const vision = request(caption, mealSlot, input.image, "medium", framed);
  // Both vision models sometimes log the reference tiles. Keep their verified
  // weights in the prompt, and reserve the second image for benchmark controls.
  vision.system += "\nWeighed Nutrition5k examples for scale only: " +
    weighedPortions.map(p => p.food + " " + p.grams + "g").join(", ") +
    ". Never list an example unless visible. Do not copy its weight.";
  if (routes.primary.provider === "gemini" && deps.textOnlyReferences === false) {
    vision.images = [referenceImage];
    vision.system += "\nAnalyze only image 1. Image 2 is a calibration sheet. Exclude every tile from the JSON, even as side dishes. Never output nutrients.\n" + referenceLegend;
  }
  const first = await deps.callModel(routes.primary, vision);
  const validation = validateVisionJson(first.text);
  attempts.push({ model: first.model, provider: first.provider, ms: first.ms, usage: first.usage, valid: validation.ok, resolution: "medium" });
  if (!validation.ok) throw new UnreadablePhotoError(attempts);

  // The person's note wins over the model's guess for the fats they named.
  const stated = parseCaptionIngredients(caption);
  const items: VisionItem[] = validation.items.map((item) => ({ ...item }));
  const fromCaption = new Set<number>();
  const extra: CaptionIngredient[] = [];
  for (const ingredient of stated) {
    const index = items.findIndex((item) => HIDDEN_LIBRARY[ingredient.key].aliases.test(item.name));
    if (index >= 0) {
      items[index] = { ...items[index], estimated_grams: Math.round(ingredient.grams), portion_hint: ingredient.portion };
      fromCaption.add(index);
    } else {
      extra.push(ingredient);
    }
  }
  // Only the plate the photo is framed on: a shared dish at the edge doesn't get fat questions.
  const hidden = suggestHiddenIngredients(items.filter((item) => item.main), caption);

  // One lookup per distinct query, three at a time, so a busy plate cannot burst the USDA budget.
  const queries = [...new Set([...items.map((i) => i.usda_query), ...extra.map((i) => i.usdaQuery), ...hidden.map((i) => i.usdaQuery)])];
  const found = await groundAll(queries, (query) => deps.ground(query, {}).catch(() => null), 3);
  const byQuery = new Map(queries.map((query, index) => [query, found[index]]));
  const itemFoods = items.map((item) => byQuery.get(item.usda_query) ?? null);
  const captionFoods = extra.map((item) => byQuery.get(item.usdaQuery) ?? null);
  const hiddenFoods = hidden.map((item) => byQuery.get(item.usdaQuery) ?? null);

  const groundedItems: GroundedItem[] = items.map((item, index) => ({
    ...item,
    food: itemFoods[index],
    macros: macrosFor(itemFoods[index], item.estimated_grams),
    ...(fromCaption.has(index) ? { fromCaption: true } : {}),
  }));
  const captionItems: GroundedCaptionItem[] = extra.map((item, index) => ({
    ...item, food: captionFoods[index], macros: macrosFor(captionFoods[index], item.grams),
  }));
  const groundedHidden: GroundedSuggestion[] = hidden.map((item, index) => ({
    ...item, food: hiddenFoods[index], macros: macrosFor(hiddenFoods[index], item.grams),
  }));
  const totals = sumMacros([
    ...groundedItems.filter((item) => item.main).map((item) => item.macros).filter((m): m is Macros => m != null),
    ...captionItems.map((item) => item.macros).filter((m): m is Macros => m != null),
  ]);
  return {
    items: groundedItems,
    captionItems,
    hidden: groundedHidden,
    totals,
    model: first.model,
    escalated: false, // Legacy response field. Confidence is informational only.
    escalationReasons: escalationReasons(validation),
    attempts,
  };
}
