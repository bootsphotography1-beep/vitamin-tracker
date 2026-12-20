/** /label-scan pipeline, shared by the Worker and the tests.
 *
 *  1. Vision model transcribes the nutrition panel (and the package front
 *     when sent) at high resolution: labels are small print.
 *  2. Confidence-gated escalation to the stronger model when the reply fails
 *     validation, is under 0.6 confidence, or carries no energy value; the
 *     better (valid, higher confidence) answer wins.
 *  3. The fallback route answers when every Gemini reply is unusable.
 *  All unit conversion happens deterministically in validateLabelJson. */

import type { JsonRequest, JsonResult } from "./providers";
import { ESCALATION_TIMEOUT_MS, NoUsableRouteError, type Attempt } from "./photoLog";
import type { ModelRoute } from "./shared/policy";
import {
  LABEL_SCAN_JSON_SCHEMA,
  LABEL_SCAN_RESPONSE_SCHEMA,
  LABEL_SCAN_SYSTEM_PROMPT,
  labelEscalationNeeded,
  labelScanUserPrompt,
  validateLabelJson,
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
  escalation: ModelRoute;
  /** Used when the primary route is unusable or fails (error, or an unreadable reply after escalation). */
  fallback?: ModelRoute;
}

export interface LabelScanInput {
  /** The nutrition facts panel. Sent first. */
  label: { mime: string; base64: string };
  /** The front of the package, for the name, brand and category. */
  front?: { mime: string; base64: string };
}

function request(input: LabelScanInput, resolution: "medium" | "high"): JsonRequest {
  return {
    system: LABEL_SCAN_SYSTEM_PROMPT,
    text: labelScanUserPrompt(input.front !== undefined),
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
  const fallback = routes.fallback && deps.routeUsable(routes.fallback) ? routes.fallback : null;
  const primary = deps.routeUsable(routes.primary) ? routes.primary : fallback;
  if (!primary) throw new NoUsableRouteError();
  let usedFallback = primary === fallback;

  let first: JsonResult;
  try {
    first = await deps.callModel(primary, request(input, "high"));
  } catch (error) {
    // Gemini errored or timed out: the fallback model answers instead.
    if (!fallback || usedFallback) throw error;
    usedFallback = true;
    first = await deps.callModel(fallback, request(input, "high"));
  }
  let validation = validateLabelJson(first.text);
  attempts.push({ model: first.model, provider: first.provider, ms: first.ms, usage: first.usage, valid: validation.ok, resolution: "high" });
  let model = first.model;
  let escalated = false;

  if (labelEscalationNeeded(validation) && !usedFallback && deps.routeUsable(routes.escalation)) {
    try {
      const second = await deps.callModel(routes.escalation, { ...request(input, "high"), timeoutMs: ESCALATION_TIMEOUT_MS });
      const secondValidation = validateLabelJson(second.text);
      attempts.push({ model: second.model, provider: second.provider, ms: second.ms, usage: second.usage, valid: secondValidation.ok, resolution: "high" });
      // Keep the better answer: a valid reply beats an invalid one; between valid replies, higher confidence wins.
      if (secondValidation.ok && (!validation.ok || secondValidation.reply.confidence > validation.reply.confidence)) {
        validation = secondValidation;
        model = second.model;
        escalated = true;
      }
    } catch {
      // Keep the primary answer when the escalation call fails.
    }
  }
  if (!validation.ok && fallback && !usedFallback) {
    try {
      const third = await deps.callModel(fallback, request(input, "high"));
      const thirdValidation = validateLabelJson(third.text);
      attempts.push({ model: third.model, provider: third.provider, ms: third.ms, usage: third.usage, valid: thirdValidation.ok, resolution: "high" });
      if (thirdValidation.ok) {
        validation = thirdValidation;
        model = third.model;
      }
    } catch {
      // Nothing readable from any model: answered as unreadable below.
    }
  }
  if (!validation.ok) throw new UnreadableLabelError(attempts);
  return { reply: validation.reply, model, escalated, attempts };
}
