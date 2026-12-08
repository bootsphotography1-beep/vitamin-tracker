/** On-device Apple Intelligence bridge (native plugin: `MikeFoundationModels`).
 *
 *  This is the web-side contract only — the Swift plugin lives in
 *  `native/ios/App/App/MikeFoundationModelsPlugin.swift`.
 *  Like `appleHealth.ts` and `onlineFoodSearch.ts`, it reaches the plugin
 *  through the Capacitor global the native shell injects, with no dependency
 *  on `@capacitor/core` in the web build.
 *
 *  Promises are deliberately honest:
 *   - Outside native iOS, or without a registered plugin, availability is
 *     `"web"` and generation resolves to `null`. Nothing is invented.
 *   - Nothing is cached: a check or a generation is always a fresh question.
 *   - Any native failure returns `null` so callers fall through seamlessly.
 *     A caller-initiated abort is the one exception and is re-thrown.
 *   - When the JS side gives up (abort or timeout) it asks the native plugin
 *     to cancel the in-flight inference, so the on-device model really stops.
 *   - Results are sanitized and validated before reaching the UI.
 */

import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import type { NutrientId } from "../data/nutrients";
import type { MikeChatContext } from "./mikeChat";
import type { RecipeCandidate } from "./mikeRecipeAssistant";
import type { MealSlot } from "./nutrition";

export const APPLE_INTELLIGENCE_PLUGIN_NAME = "MikeFoundationModels";

export type AppleIntelligenceUnavailableReason =
  | "available"
  | "deviceNotEligible"
  | "appleIntelligenceNotEnabled"
  | "modelNotReady"
  | "osUnsupported"
  | "frameworkUnavailable"
  | "web";

export interface AppleIntelligenceAvailability {
  available: boolean;
  reason: AppleIntelligenceUnavailableReason;
}

export interface AppleIntelligenceHistoryTurn {
  role: "user" | "mike";
  text: string;
  lookingFor?: string;
}

export interface AppleIntelligenceCustomRecipe {
  title: string;
  prepMinutes: number;
  ingredients: string[];
  steps: string[];
  /** Optional native hint; when present it is validated before use. */
  mealSlot?: MealSlot;
}

export interface AppleIntelligenceSuggestedRecipe {
  title: string;
  prepMinutes?: number;
  ingredients?: string[];
  steps?: string[];
  mealSlot?: MealSlot;
}

export interface AppleIntelligenceRecipeResult {
  reply: string;
  wantsRecipes?: boolean;
  searchTerms: string[];
  suggestedRecipes?: AppleIntelligenceSuggestedRecipe[];
  mealSlot?: MealSlot;
  customRecipe?: AppleIntelligenceCustomRecipe;
}

export interface GenerateAppleIntelligenceChatReplyParams {
  prompt: string;
  history?: readonly AppleIntelligenceHistoryTurn[];
  signal?: AbortSignal;
  diet?: DietPattern;
  exclusions?: readonly ExclusionTag[];
  context?: MikeChatContext;
}

export interface GenerateAppleIntelligenceRecipeReplyParams {
  prompt: string;
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  focusNutrients: readonly NutrientId[];
  lookingFor?: string;
  previousLookingFor?: string;
  modeSwitched?: boolean;
  history?: readonly AppleIntelligenceHistoryTurn[];
  context?: MikeChatContext;
  candidateRecipes?: readonly RecipeCandidate[];
  signal?: AbortSignal;
}

/** Native methods. `availability` and `generateRecipeReply` are the canonical
 *  names exported by `MikeFoundationModelsPlugin.swift`; aliases stay as fallbacks. */
const AVAILABILITY_METHODS = ["availability", "checkAvailability", "getAvailability"] as const;
const GENERATION_METHODS = ["generateRecipeReply", "generate", "respond"] as const;
/** General chat route: plain text/markdown, no recipe framing. */
const CHAT_METHODS = ["generateChatReply"] as const;
/** Native cancellation method — tells the plugin to stop the running Task. */
const CANCEL_METHOD = "cancelGeneration";

/** How long the availability check may take before we report "not ready". */
const AVAILABILITY_TIMEOUT_MS = 2_500;
/** Hard deadline for one on-device generation (native side also races 10s). */
const AI_TIMEOUT_MS = 10_500;
/** Hard deadline for one on-device chat reply (native side also races 25s). */
const CHAT_AI_TIMEOUT_MS = 26_500;
/** Chat bounds (mirror the Swift side; the on-device context window is small). */
const CHAT_PROMPT_MAX_CHARS = 2_000;
const CHAT_HISTORY_MAX_TURNS = 6;
const CHAT_HISTORY_MAX_CHARS = 800;
const CHAT_REPLY_MAX_CHARS = 4_000;
/** Conversation context kept for multi-turn replies (matches the Swift side). */
const HISTORY_MAX_TURNS = 4;
const HISTORY_MAX_CHARS = 240;
/** A draft needs at least this much detail to be worth showing. */
const MIN_CUSTOM_INGREDIENTS = 2;
const MIN_CUSTOM_STEPS = 2;

type UnknownRecord = Record<string, unknown>;
type PluginMethod = (options?: UnknownRecord) => Promise<unknown>;

interface CapacitorBridge {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: UnknownRecord) => Promise<unknown>;
  Plugins?: Record<string, unknown>;
}

interface PluginBridge {
  invoke(method: string, options: UnknownRecord): Promise<unknown>;
}

function capacitorGlobal(): CapacitorBridge | null {
  const cap = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  return cap && typeof cap === "object" ? cap : null;
}

/** A bridge that does not report a platform is treated as native iOS (the same
 * convention `appleHealth.ts` uses). Explicit web/android is never iOS. */
function isNativeIos(cap: CapacitorBridge): boolean {
  if (typeof cap.getPlatform === "function") {
    try {
      const platform = cap.getPlatform();
      if (platform === "web" || platform === "android") return false;
      if (typeof platform === "string" && platform.length > 0) return platform === "ios";
    } catch {
      // Fall through to the other bridge signals.
    }
  }
  if (typeof cap.isNativePlatform === "function") {
    try {
      return cap.isNativePlatform() === true;
    } catch {
      return false;
    }
  }
  return true;
}

/** Prefer `nativePromise` when the shell exposes it, otherwise use the
 *  registered plugin object — the same dual path as `onlineFoodSearch.ts`. */
function bridgeFor(cap: CapacitorBridge): PluginBridge | null {
  if (typeof cap.nativePromise === "function") {
    return {
      invoke: (method, options) => cap.nativePromise!(APPLE_INTELLIGENCE_PLUGIN_NAME, method, options),
    };
  }
  const candidate = cap.Plugins?.[APPLE_INTELLIGENCE_PLUGIN_NAME];
  if (candidate && typeof candidate === "object") {
    const plugin = candidate as UnknownRecord;
    return {
      invoke: (method, options) => {
        const fn = plugin[method];
        if (typeof fn !== "function") return Promise.reject(new Error(`No MikeFoundationModels.${method}`));
        return (fn as PluginMethod).call(plugin, options);
      },
    };
  }
  return null;
}

/** Markers that mean "this method does not exist on this plugin" — the only
 *  reason to try the next alias. Real errors are re-thrown immediately so we
 *  never fire four useless bridge round trips for one failure. */
const MISSING_METHOD_MARKERS = ["UNIMPLEMENTED", "not implemented", "No MikeFoundationModels.", "does not have"];

function isMissingMethodError(err: unknown): boolean {
  let message = "";
  let code = "";
  if (err instanceof Error) {
    message = err.message;
    code = (err as { code?: string }).code ?? "";
  } else if (typeof err === "string") {
    message = err;
  } else if (err && typeof err === "object") {
    message = String((err as { message?: unknown }).message ?? "");
    code = String((err as { code?: unknown }).code ?? "");
  }
  const haystack = `${code} ${message}`;
  return MISSING_METHOD_MARKERS.some((marker) => haystack.includes(marker));
}

async function invokeFirst(bridge: PluginBridge, methods: readonly string[], options: UnknownRecord): Promise<unknown> {
  let lastError: unknown;
  for (const method of methods) {
    try {
      return await bridge.invoke(method, options);
    } catch (err) {
      lastError = err;
      // Only a missing method justifies trying the next alias. Any real error
      // (UNAVAILABLE, GENERATION_FAILED, INVALID_PROMPT …) is re-thrown now.
      if (!isMissingMethodError(err)) throw err;
    }
  }
  throw lastError ?? new Error("No compatible MikeFoundationModels method");
}

const REASONS: ReadonlySet<AppleIntelligenceUnavailableReason> = new Set([
  "available", "deviceNotEligible", "appleIntelligenceNotEnabled", "modelNotReady",
  "osUnsupported", "frameworkUnavailable", "web",
]);

function normalizeReason(raw: unknown): AppleIntelligenceUnavailableReason | null {
  if (typeof raw !== "string") return null;
  const key = raw.replace(/[^a-z0-9]/gi, "").toLowerCase();
  for (const reason of REASONS) {
    if (reason.replace(/[^a-z0-9]/gi, "").toLowerCase() === key) return reason;
  }
  if (key === "noteligible" || key === "unsupporteddevice") return "deviceNotEligible";
  if (key === "notenabled" || key === "disabled" || key === "off") return "appleIntelligenceNotEnabled";
  if (key === "notready" || key === "loading" || key === "downloading") return "modelNotReady";
  if (key === "unsupported" || key === "osnotsupported") return "osUnsupported";
  if (key === "unavailable" || key === "notavailable" || key === "error") return "frameworkUnavailable";
  return null;
}

function parseAvailability(raw: unknown): AppleIntelligenceAvailability {
  if (raw && typeof raw === "object") {
    const result = raw as UnknownRecord;
    if (result.available === true) {
      const explicit = normalizeReason(result.reason ?? result.availability ?? result.status);
      if (explicit && explicit !== "available") return { available: false, reason: explicit };
      return { available: true, reason: "available" };
    }
    for (const key of [result.reason, result.availability, result.status]) {
      const reason = normalizeReason(key);
      if (reason) {
        return reason === "available"
          ? { available: true, reason: "available" }
          : { available: false, reason };
      }
    }
    if (result.available === false) return { available: false, reason: "frameworkUnavailable" };
  }
  const reason = normalizeReason(raw);
  if (reason === "available") return { available: true, reason: "available" };
  if (reason) return { available: false, reason };
  return { available: false, reason: "frameworkUnavailable" };
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError";
}

function timeoutError(): DOMException {
  return new DOMException("Apple Intelligence request timed out", "TimeoutError");
}

function isTimeoutError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "TimeoutError") return true;
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "TimeoutError";
}

/** Whether Apple Intelligence can be offered on this device. Never throws —
 *  except for a caller-initiated abort, which is re-thrown. */
export async function checkAppleIntelligenceAvailability(
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<AppleIntelligenceAvailability> {
  const { signal, timeoutMs = AVAILABILITY_TIMEOUT_MS } = options;
  if (signal?.aborted) throw abortError();
  const cap = capacitorGlobal();
  if (!cap || !isNativeIos(cap)) return { available: false, reason: "web" };
  const bridge = bridgeFor(cap);
  if (!bridge) return { available: false, reason: "web" };
  try {
    const raw = await raceWithAbortAndTimeout(invokeFirst(bridge, AVAILABILITY_METHODS, {}), signal, timeoutMs);
    return parseAvailability(raw);
  } catch (err) {
    if (isAbortError(err)) throw err;
    // A slow/unresponsive bridge means the model is not ready yet — not a crash.
    if (isTimeoutError(err)) return { available: false, reason: "modelNotReady" };
    return { available: false, reason: "frameworkUnavailable" };
  }
}

/** Race a native promise against a caller abort and a hard deadline. */
function raceWithAbortAndTimeout<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  timeoutMs: number = AI_TIMEOUT_MS,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let onAbort: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      if (timer !== undefined) clearTimeout(timer);
    };
    onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(timeoutError());
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLength).trim();
}

/** Chat text keeps newlines and indentation (drafts, poems and code survive);
 *  only control characters and runs of blank lines are removed. */
function cleanChatText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLength).trim();
}

/** The diary facts the native side may see. Shared by recipe and chat requests. */
function buildContextOption(context: MikeChatContext): UnknownRecord {
  const macroIds = ["energy", "protein", "carbohydrates", "totalFat"] as const;
  return {
    foodNames: [...new Set(context.foodNames)].slice(0, 12).map((name) => cleanText(name, 80)).filter(Boolean),
    totals: Object.fromEntries(macroIds.map((id) => {
      const { sum, complete, unit } = context.totals[id];
      return [id, { sum, complete, unit }];
    })),
    targets: context.energyBasis === "none" ? null : context.targets,
    lowNutrients: [...context.lowNutrients],
    ...(context.energyBasis ? { energyBasis: context.energyBasis } : {}),
  };
}

function cleanSearchTerms(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    const term = cleanText(raw, 40)?.toLowerCase();
    if (!term || !/[a-z0-9]/.test(term) || seen.has(term)) continue;
    seen.add(term);
    out.push(term);
    if (out.length >= 6) break;
  }
  return out;
}

const MEAL_SLOTS: ReadonlySet<string> = new Set(["breakfast", "lunch", "dinner", "snacks"]);

function cleanMealSlot(value: unknown): MealSlot | undefined {
  if (typeof value !== "string") return undefined;
  const slot = value.trim().toLowerCase();
  return MEAL_SLOTS.has(slot) ? (slot as MealSlot) : undefined;
}

function cleanNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim()) return Number(value);
  return NaN;
}

function cleanCustomRecipe(value: unknown): AppleIntelligenceCustomRecipe | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as UnknownRecord;
  const title = cleanText(raw.title, 120);
  const prepMinutes = cleanNumber(raw.prepMinutes);
  if (!title || !Number.isFinite(prepMinutes) || prepMinutes < 1 || prepMinutes > 480) return undefined;

  const ingredients = Array.isArray(raw.ingredients)
    ? raw.ingredients.map((i) => cleanText(i, 120)).filter((i): i is string => Boolean(i)).slice(0, 30)
    : [];
  const steps = Array.isArray(raw.steps)
    ? raw.steps.map((s) => cleanText(s, 400)).filter((s): s is string => Boolean(s)).slice(0, 20)
    : [];
  // Matches the Swift side exactly: a draft needs at least 2 ingredients and
  // 2 steps to be worth showing.
  if (ingredients.length < MIN_CUSTOM_INGREDIENTS || steps.length < MIN_CUSTOM_STEPS) return undefined;

  const mealSlot = cleanMealSlot(raw.mealSlot);
  return {
    title,
    prepMinutes: Math.round(prepMinutes),
    ingredients,
    steps,
    ...(mealSlot ? { mealSlot } : {}),
  };
}

function cleanSuggestedRecipes(value: unknown): AppleIntelligenceSuggestedRecipe[] {
  if (!Array.isArray(value)) return [];
  const out: AppleIntelligenceSuggestedRecipe[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as UnknownRecord;
    const title = cleanText(r.title ?? r.name, 120);
    if (!title) continue;
    const prep = cleanNumber(r.prepMinutes ?? r.prep_minutes);
    const ingredients = Array.isArray(r.ingredients)
      ? r.ingredients.map((i) => cleanText(i, 120)).filter((i): i is string => Boolean(i)).slice(0, 30)
      : undefined;
    const steps = Array.isArray(r.steps)
      ? r.steps.map((s) => cleanText(s, 400)).filter((s): s is string => Boolean(s)).slice(0, 20)
      : undefined;
    const mealSlot = cleanMealSlot(r.mealSlot ?? r.meal_slot);
    out.push({
      title,
      ...(Number.isFinite(prep) && prep >= 1 ? { prepMinutes: Math.round(prep) } : {}),
      ...(ingredients && ingredients.length ? { ingredients } : {}),
      ...(steps && steps.length ? { steps } : {}),
      ...(mealSlot ? { mealSlot } : {}),
    });
    if (out.length >= 6) break;
  }
  return out;
}

function sanitizeResult(raw: unknown): AppleIntelligenceRecipeResult | null {
  if (!raw || typeof raw !== "object") return null;
  const result = raw as UnknownRecord;
  const reply = cleanText(result.reply ?? result.text ?? result.answer, 1400);
  const suggestedRecipes = cleanSuggestedRecipes(result.suggestedRecipes ?? result.suggested_recipes ?? result.recipes);
  const customRecipe = cleanCustomRecipe(result.customRecipe ?? result.custom_recipe ?? suggestedRecipes[0]);
  if (!reply && !customRecipe && suggestedRecipes.length === 0) return null;
  const mealSlot = cleanMealSlot(result.mealSlot ?? result.meal_slot);
  const wantsRecipesRaw = result.wantsRecipes ?? result.wants_recipes;
  const wantsRecipes = typeof wantsRecipesRaw === "boolean"
    ? wantsRecipesRaw
    : suggestedRecipes.length > 0 || cleanSearchTerms(result.searchTerms ?? result.search_terms).length > 0;
  return {
    reply: reply ?? `Here is a ${customRecipe?.title ?? "recipe"} idea drafted for your preferences.`,
    wantsRecipes,
    searchTerms: cleanSearchTerms(result.searchTerms ?? result.search_terms),
    ...(suggestedRecipes.length ? { suggestedRecipes } : {}),
    ...(mealSlot ? { mealSlot } : {}),
    ...(customRecipe ? { customRecipe } : {}),
  };
}

/** Ask the native plugin to stop the running inference. Best effort: the
 *  caller never waits for it and never fails because of it. */
function requestNativeCancellation(bridge: PluginBridge): void {
  try {
    void Promise.resolve(bridge.invoke(CANCEL_METHOD, {})).catch(() => undefined);
  } catch {
    // The plugin may not implement cancellation — nothing to do.
  }
}

/** Ask the on-device model for a reply, search terms and an optional draft
 *  recipe. Returns `null` on any failure (unavailable, malformed, timeout or
 *  native error); only an `AbortError` is re-thrown to the caller. */
export async function generateAppleIntelligenceRecipeReply(
  params: GenerateAppleIntelligenceRecipeReplyParams,
): Promise<AppleIntelligenceRecipeResult | null> {
  const {
    prompt,
    diet,
    exclusions,
    focusNutrients,
    lookingFor,
    previousLookingFor,
    modeSwitched,
    history,
    context,
    candidateRecipes,
    signal,
  } = params;
  if (signal?.aborted) throw abortError();
  const cap = capacitorGlobal();
  if (!cap || !isNativeIos(cap)) return null;
  const bridge = bridgeFor(cap);
  if (!bridge) return null;

  const options: UnknownRecord = {
    prompt: prompt.trim(),
    diet,
    exclusions: [...exclusions],
    focusNutrients: [...focusNutrients],
    // Keep the prompt compact and identical to the Swift contract.
    history: (history ?? [])
      .map((turn) => ({ role: turn.role, text: cleanText(turn.text, HISTORY_MAX_CHARS) ?? "" }))
      .filter((turn) => turn.text.length > 0)
      .slice(-HISTORY_MAX_TURNS),
  };
  const cleanMode = cleanText(lookingFor, 40)?.toLowerCase();
  if (cleanMode) options.lookingFor = cleanMode;
  const cleanPrevMode = cleanText(previousLookingFor, 40)?.toLowerCase();
  if (cleanPrevMode) options.previousLookingFor = cleanPrevMode;
  if (modeSwitched) options.modeSwitched = true;
  if (candidateRecipes?.length) options.candidateRecipes = candidateRecipes.slice(0, 8);
  if (context) options.context = buildContextOption(context);

  try {
    const raw = await raceWithAbortAndTimeout(
      invokeFirst(bridge, GENERATION_METHODS, options),
      signal,
      AI_TIMEOUT_MS,
    );
    return sanitizeResult(raw);
  } catch (err) {
    // An aborted or timed-out generation must stop on-device, not just in JS.
    if (isAbortError(err) || isTimeoutError(err)) {
      requestNativeCancellation(bridge);
    }
    if (isAbortError(err)) throw err;
    return null;
  }
}

/** Ask the on-device model for a general conversational reply (a draft, an
 *  answer, code) as plain text or markdown. Newlines are kept and no digits are
 *  stripped. Returns `null` on any failure (unavailable, no chat method on this
 *  build, malformed, timeout or native error); only an `AbortError` is
 *  re-thrown to the caller. */
export async function generateAppleIntelligenceChatReply(
  params: GenerateAppleIntelligenceChatReplyParams,
): Promise<string | null> {
  const { prompt, history, signal, diet, exclusions, context } = params;
  if (signal?.aborted) throw abortError();
  const cap = capacitorGlobal();
  if (!cap || !isNativeIos(cap)) return null;
  const bridge = bridgeFor(cap);
  if (!bridge) return null;

  const cleanPrompt = cleanChatText(prompt, CHAT_PROMPT_MAX_CHARS);
  if (!cleanPrompt) return null;

  const options: UnknownRecord = {
    prompt: cleanPrompt,
    history: (history ?? [])
      .map((turn) => ({ role: turn.role, text: cleanChatText(turn.text, CHAT_HISTORY_MAX_CHARS) ?? "" }))
      .filter((turn) => turn.text.length > 0)
      .slice(-CHAT_HISTORY_MAX_TURNS),
  };
  if (diet) options.diet = diet;
  if (exclusions?.length) options.exclusions = [...exclusions];
  if (context) options.context = buildContextOption(context);

  try {
    const raw = await raceWithAbortAndTimeout(
      invokeFirst(bridge, CHAT_METHODS, options),
      signal,
      CHAT_AI_TIMEOUT_MS,
    );
    const text = typeof raw === "string"
      ? raw
      : raw && typeof raw === "object"
        ? ((raw as UnknownRecord).reply ?? (raw as UnknownRecord).text ?? (raw as UnknownRecord).answer)
        : null;
    return cleanChatText(text, CHAT_REPLY_MAX_CHARS);
  } catch (err) {
    // An aborted or timed-out generation must stop on-device, not just in JS.
    if (isAbortError(err) || isTimeoutError(err)) {
      requestNativeCancellation(bridge);
    }
    if (isAbortError(err)) throw err;
    return null;
  }
}
