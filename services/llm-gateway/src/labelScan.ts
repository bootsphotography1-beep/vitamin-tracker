/** /label-scan pipeline, shared by the Worker and the tests.
 *
 *  1. Vision model transcribes the nutrition panel (and the package front
 *     when sent) at high resolution: labels are small print.
 *  All unit conversion happens deterministically in validateLabelJson. */

import type { JsonRequest, JsonResult } from "./providers";
import { NoUsableRouteError, type Attempt } from "./photoLog";
import type { ModelRoute } from "./shared/policy";
import {
  LABEL_SCAN_JSON_SCHEMA,
  LABEL_SCAN_RESPONSE_SCHEMA,
  LABEL_SCAN_SYSTEM_PROMPT,
  labelScanUserPrompt,
  validateLabelJson,
  type LabelRegion,
  type LabelScanReplyCore,
} from "./shared/labelScan";

export class UnreadableLabelError extends Error {
  constructor(readonly attempts: Attempt[]) {
    super("Label reply failed validation");
    this.name = "UnreadableLabelError";
  }
}

export interface LabelScanResult {
  reply: LabelScanReplyCore;
  model: string;
  escalated: boolean;
  attempts: Attempt[];
}

export interface LabelScanDeps {
  callModel: (route: ModelRoute, request: JsonRequest) => Promise<JsonResult>;
  /** False when policy or configuration rules the route out. */
  routeUsable: (route: ModelRoute) => boolean;
}

export interface LabelScanRoutes {
  primary: ModelRoute;
}

export interface LabelScanInput {
  /** The nutrition facts panel. Sent first. */
  label: { mime: string; base64: string };
  /** The front of the package, for the name, brand and category. */
  front?: { mime: string; base64: string };
  /** Fallback only; printed evidence recognized by the model takes precedence. */
  region?: LabelRegion;
}

function request(input: LabelScanInput, resolution: "medium" | "high"): JsonRequest {
  return {
    system: LABEL_SCAN_SYSTEM_PROMPT,
    text: labelScanUserPrompt(input.front !== undefined, input.region),
    images: [input.label, ...(input.front ? [input.front] : [])],
    geminiSchema: LABEL_SCAN_RESPONSE_SCHEMA,
    jsonSchema: LABEL_SCAN_JSON_SCHEMA,
    resolution,
    maxOutputTokens: 1200,
    temperature: 0,
  };
}

export async function runLabelScan(
  input: LabelScanInput,
  routes: LabelScanRoutes,
  deps: LabelScanDeps,
): Promise<LabelScanResult> {
  const attempts: Attempt[] = [];
  if (!deps.routeUsable(routes.primary)) throw new NoUsableRouteError();
  const first = await deps.callModel(routes.primary, request(input, "high"));
  const validation = validateLabelJson(first.text, input.region);
  attempts.push({ model: first.model, provider: first.provider, ms: first.ms, usage: first.usage, valid: validation.ok, resolution: "high" });
  if (!validation.ok) throw new UnreadableLabelError(attempts);
  return { reply: validation.reply, model: first.model, escalated: false, attempts };
}
