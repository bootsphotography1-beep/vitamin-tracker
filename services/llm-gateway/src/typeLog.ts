/** /type-log cloud fallback: the app tries its recent-food cache, exact
 *  templates and Apple's on-device model first. Only lines those miss reach
 *  here. The model splits the line; USDA grounds every food; exercises go
 *  back to the app to match against Mike's exercise library. */

import { scaleMacros, type GroundedFood, type Macros } from "./shared/macros";
import type { ModelRoute } from "./shared/policy";
import {
  TYPE_LOG_JSON_SCHEMA,
  TYPE_LOG_MAX_CHARS,
  TYPE_LOG_SYSTEM_PROMPT,
  validateTypeLogJson,
  type TypedExercise,
  type TypedFood,
} from "./shared/typeLog";
import type { JsonRequest, JsonResult, Usage } from "./providers";
import { groundAll } from "./grounding";

/** Gemini schema twin of TYPE_LOG_JSON_SCHEMA. */
const TYPE_LOG_GEMINI_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      kind: { type: "STRING", enum: ["food", "exercise"] },
      name: { type: "STRING" },
      quantity: { type: "NUMBER" },
      unit: { type: "STRING" },
      estimated_grams: { type: "NUMBER" },
      usda_query: { type: "STRING" },
      packaged: { type: "BOOLEAN" },
      sets: { type: "NUMBER" },
      reps: { type: "NUMBER" },
      weight_kg: { type: "NUMBER" },
    },
    required: ["kind", "name"],
  },
};

export interface TypeLogResult {
  foods: Array<TypedFood & { food: GroundedFood | null; macros: Macros | null }>;
  exercises: TypedExercise[];
  model: string;
  provider: JsonResult["provider"];
  usage: Usage;
  ms: number;
}

export class UnreadableLineError extends Error {
  constructor() {
    super("Type-log reply failed validation");
    this.name = "UnreadableLineError";
  }
}

export function cleanLine(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, TYPE_LOG_MAX_CHARS);
}

export async function runTypeLog(
  text: string,
  route: ModelRoute,
  deps: {
    callModel: (route: ModelRoute, request: JsonRequest) => Promise<JsonResult>;
    ground: (query: string, options: { packaged?: boolean }) => Promise<GroundedFood | null>;
  },
): Promise<TypeLogResult> {
  const result = await deps.callModel(route, {
    system: TYPE_LOG_SYSTEM_PROMPT,
    text: `Line: "${text.replace(/"/g, "'")}"`,
    geminiSchema: TYPE_LOG_GEMINI_SCHEMA,
    jsonSchema: TYPE_LOG_JSON_SCHEMA,
    maxOutputTokens: 600,
    workersMaxOutputTokens: 900,
    temperature: 0,
  });
  const validation = validateTypeLogJson(result.text);
  if (!validation.ok) throw new UnreadableLineError();
  const foods = validation.items.filter((item): item is TypedFood => item.kind === "food");
  const exercises = validation.items.filter((item): item is TypedExercise => item.kind === "exercise");
  const grounded = await groundAll(foods, (food) => deps.ground(food.usda_query, { packaged: food.packaged }).catch(() => null), 3);
  return {
    foods: foods.map((food, index) => ({
      ...food,
      food: grounded[index],
      macros: grounded[index] ? scaleMacros(grounded[index]!.per100g, food.estimated_grams) : null,
    })),
    exercises,
    model: result.model,
    provider: result.provider,
    usage: result.usage,
    ms: result.ms,
  };
}
