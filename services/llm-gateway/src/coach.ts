/** /coach: Mike chat with tool calling, rolling memory and wellness guardrails.
 *
 *  - Paid Gemini 2.5 Flash-Lite (streamed); Workers AI Gemma (re-streamed) only
 *    when a Gemini round fails to start.
 *  - Read tools run here: today's nutrition comes from the person's own
 *    Supabase diary rows (their token, so row-level security applies), USDA
 *    lookups are grounded and cached; workouts and targets live in the app
 *    and arrive as a validated numeric snapshot.
 *  - Write tools (log_food, log_workout) never run here: they stream as a
 *    proposal and the app saves only after the person taps Log it.
 *  - Memory: a rolling summary + the last 8 turns + a compact profile in
 *    `coach_memory`, read and written with the person's token.
 *  - Text streams sentence by sentence through a guard that retracts any
 *    diagnosis or dosing sentence and replaces it with a safe referral. */

import type { FetchLike } from "./auth";
import {
  COACH_SYSTEM_PROMPT,
  COACH_TOOLS,
  WRITE_TOOLS,
  guardModelReply,
  guardUserMessage,
  proposalFromToolCall,
  type CoachEvent,
  type CoachToolName,
} from "./shared/coach";
import { scaleMacros, type GroundedFood, type Macros } from "./shared/macros";
import type { ModelRoute } from "./shared/policy";
import { streamGeminiChat, workersAiChat, type ChatTurn, type ProviderDeps, type StreamChunk, type Usage } from "./providers";

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_MEMORY_TURNS = 8;
const MAX_ROUNDS = 3;

export interface CoachSnapshot {
  today?: Macros;
  goals?: Macros & { goal?: "lose" | "maintain" | "gain" };
  workouts?: Array<{ date: string; name: string; sets: number; top_weight_kg: number }>;
  profile?: { diet?: string; units?: "kg" | "lb" };
}

export interface CoachMemory {
  summary: string;
  turns: Array<{ role: "user" | "model"; text: string }>;
  profile: Record<string, string>;
}

export interface CoachRequest {
  message: string;
  date: string;
  snapshot: CoachSnapshot;
}

function num(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max ? Math.round(value * 10) / 10 : null;
}

function macros(value: unknown): Macros | undefined {
  const v = (value ?? {}) as Record<string, unknown>;
  const kcal = num(v.kcal, 20000);
  const protein = num(v.protein_g, 2000);
  const carbs = num(v.carbs_g, 3000);
  const fat = num(v.fat_g, 2000);
  return kcal == null || protein == null || carbs == null || fat == null ? undefined : { kcal, protein_g: protein, carbs_g: carbs, fat_g: fat };
}

/** Strict request validation: a short message, a date, and a numeric snapshot. Nothing else survives. */
export function normalizeCoachRequest(body: Record<string, unknown>): CoachRequest | null {
  const message = typeof body.message === "string" ? body.message.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE_CHARS) : "";
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : "";
  if (!message || !date) return null;
  const raw = (body.snapshot ?? {}) as Record<string, unknown>;
  const snapshot: CoachSnapshot = {};
  const today = macros(raw.today);
  if (today) snapshot.today = today;
  const goals = macros(raw.goals);
  if (goals) {
    const goal = (raw.goals as Record<string, unknown>).goal;
    snapshot.goals = { ...goals, ...(goal === "lose" || goal === "maintain" || goal === "gain" ? { goal } : {}) };
  }
  if (Array.isArray(raw.workouts)) {
    snapshot.workouts = raw.workouts.slice(0, 14).flatMap((entry) => {
      const w = (entry ?? {}) as Record<string, unknown>;
      const name = typeof w.name === "string" ? w.name.replace(/[^\p{L}\p{N} ,'()-]/gu, "").slice(0, 40) : "";
      const day = typeof w.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? w.date : "";
      const sets = num(w.sets, 200);
      const top = num(w.top_weight_kg, 600) ?? 0;
      return name && day && sets != null ? [{ date: day, name, sets, top_weight_kg: top }] : [];
    });
  }
  const profile = (raw.profile ?? {}) as Record<string, unknown>;
  const diet = typeof profile.diet === "string" && /^(none|vegetarian|vegan)$/.test(profile.diet) ? profile.diet : undefined;
  const units = profile.units === "kg" || profile.units === "lb" ? profile.units : undefined;
  if (diet || units) snapshot.profile = { ...(diet ? { diet } : {}), ...(units ? { units } : {}) };
  return { message, date, snapshot };
}

/* ------------------------------ Sentence gate ------------------------------ */

/** Releases text a sentence at a time so the guard sees whole sentences before they stream. */
export class SentenceGate {
  private buffer = "";

  push(text: string): string[] {
    this.buffer += text;
    const out: string[] = [];
    for (;;) {
      const match = /[.!?](?:["”’)]*)(?:\s+|$)|\n+/.exec(this.buffer);
      if (!match || match.index + match[0].length >= this.buffer.length && !/\s$/.test(match[0])) break;
      const end = match.index + match[0].length;
      out.push(this.buffer.slice(0, end));
      this.buffer = this.buffer.slice(end);
    }
    return out;
  }

  flush(): string {
    const rest = this.buffer;
    this.buffer = "";
    return rest;
  }
}

/* -------------------------------- Memory ---------------------------------- */

export interface MemoryStore {
  load(): Promise<CoachMemory>;
  save(memory: CoachMemory): Promise<void>;
}

export function supabaseMemory(fetcher: FetchLike, supabaseUrl: string, anonKey: string, userId: string, token: string): MemoryStore {
  const headers = { apikey: anonKey, authorization: `Bearer ${token}`, "content-type": "application/json" };
  return {
    async load() {
      try {
        const response = await fetcher(`${supabaseUrl}/rest/v1/coach_memory?user_id=eq.${userId}&select=summary,turns,profile&limit=1`, { headers, redirect: "error" });
        if (!response.ok) return { summary: "", turns: [], profile: {} };
        const row = ((await response.json()) as CoachMemory[])[0];
        return {
          summary: typeof row?.summary === "string" ? row.summary.slice(0, 1200) : "",
          turns: Array.isArray(row?.turns) ? row.turns.slice(-MAX_MEMORY_TURNS) : [],
          profile: row?.profile && typeof row.profile === "object" ? row.profile : {},
        };
      } catch {
        return { summary: "", turns: [], profile: {} };
      }
    },
    async save(memory) {
      await fetcher(`${supabaseUrl}/rest/v1/coach_memory?on_conflict=user_id`, {
        method: "POST",
        headers: { ...headers, prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ user_id: userId, summary: memory.summary, turns: memory.turns, profile: memory.profile, updated_at: new Date().toISOString() }),
        redirect: "error",
      }).catch(() => undefined);
    },
  };
}

/** Keep the last 8 turns; fold anything older into the rolling summary. */
export async function rollMemory(
  memory: CoachMemory,
  added: Array<{ role: "user" | "model"; text: string }>,
  summarize: (previous: string, folded: Array<{ role: string; text: string }>) => Promise<string>,
): Promise<CoachMemory> {
  const turns = [...memory.turns, ...added.map((turn) => ({ role: turn.role, text: turn.text.slice(0, 600) }))];
  if (turns.length <= MAX_MEMORY_TURNS) return { ...memory, turns };
  const folded = turns.slice(0, turns.length - MAX_MEMORY_TURNS);
  let summary = memory.summary;
  try {
    summary = (await summarize(memory.summary, folded)).slice(0, 1200);
  } catch {
    // Keep the old summary; never block the reply on memory upkeep.
  }
  return { ...memory, summary, turns: turns.slice(-MAX_MEMORY_TURNS) };
}

/* --------------------------------- Tools ---------------------------------- */

export interface ToolDeps {
  fetch: FetchLike;
  supabaseUrl: string;
  anonKey: string;
  token: string;
  ground: (query: string) => Promise<GroundedFood | null>;
}

async function todayFromSupabase(date: string, deps: ToolDeps): Promise<Macros | null> {
  const headers = { apikey: deps.anonKey, authorization: `Bearer ${deps.token}` };
  try {
    const days = await deps.fetch(`${deps.supabaseUrl}/rest/v1/diary_days?local_date=eq.${date}&select=id&limit=1`, { headers, redirect: "error" });
    if (!days.ok) return null;
    const day = ((await days.json()) as Array<{ id?: string }>)[0];
    if (!day?.id) return null;
    const entries = await deps.fetch(
      `${deps.supabaseUrl}/rest/v1/diary_entries?diary_day_id=eq.${day.id}&deleted_at=is.null&select=grams,per_100g_snapshot&limit=200`,
      { headers, redirect: "error" },
    );
    if (!entries.ok) return null;
    const rows = (await entries.json()) as Array<{ grams?: number; per_100g_snapshot?: Record<string, number> }>;
    const total = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
    for (const row of rows) {
      const p = row.per_100g_snapshot ?? {};
      const scaled = scaleMacros({ kcal: p.energy ?? 0, protein_g: p.protein ?? 0, carbs_g: p.carbohydrates ?? 0, fat_g: p.totalFat ?? 0 }, Number(row.grams) || 0);
      total.kcal += scaled.kcal;
      total.protein_g += scaled.protein_g;
      total.carbs_g += scaled.carbs_g;
      total.fat_g += scaled.fat_g;
    }
    return { kcal: Math.round(total.kcal), protein_g: Math.round(total.protein_g), carbs_g: Math.round(total.carbs_g), fat_g: Math.round(total.fat_g) };
  } catch {
    return null;
  }
}

export async function runReadTool(name: CoachToolName, args: unknown, request: CoachRequest, deps: ToolDeps): Promise<unknown> {
  const a = (args ?? {}) as Record<string, unknown>;
  switch (name) {
    case "get_today_nutrition": {
      const fromDiary = await todayFromSupabase(request.date, deps);
      const eaten = fromDiary && fromDiary.kcal > 0 ? fromDiary : request.snapshot.today ?? fromDiary;
      return eaten ? { date: request.date, eaten, targets: request.snapshot.goals ?? null } : { date: request.date, eaten: null, note: "Nothing logged yet today." };
    }
    case "get_recent_workouts": {
      const days = Math.min(14, Math.max(1, Number(a.days) || 7));
      const since = new Date(Date.parse(`${request.date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
      return { workouts: (request.snapshot.workouts ?? []).filter((w) => w.date >= since) };
    }
    case "search_food_usda": {
      const query = typeof a.query === "string" ? a.query.slice(0, 80) : "";
      const food = query ? await deps.ground(query) : null;
      return food ? { description: food.description, source: food.source, per100g: food.per100g } : { found: false };
    }
    case "get_goals":
      return { goals: request.snapshot.goals ?? null, profile: request.snapshot.profile ?? null };
    default:
      return { error: "unknown tool" };
  }
}

/* ------------------------------- Conversation ------------------------------- */

export interface CoachDeps {
  route: ModelRoute;
  provider: "gemini" | "workers-ai";
  /** Runs a round when the main model's call fails before it streams anything. */
  fallback?: { route: ModelRoute; provider: "gemini" | "workers-ai" };
  providerDeps: ProviderDeps;
  tools: ToolDeps;
  memory: MemoryStore;
  summarize: (previous: string, folded: Array<{ role: string; text: string }>) => Promise<string>;
  defer: (work: Promise<unknown>) => void;
  newId?: () => string;
}

export interface CoachOutcome {
  usage: Usage;
  blocked: boolean;
  /** The model that answered (the fallback's after a switch). */
  model: string;
  provider: "gemini" | "workers-ai";
}

function contextTurns(memory: CoachMemory, snapshot: CoachSnapshot): ChatTurn[] {
  const profile = { ...memory.profile, ...(snapshot.profile ?? {}) };
  const lines: string[] = [];
  if (Object.keys(profile).length) lines.push(`Profile: ${JSON.stringify(profile)}`);
  if (memory.summary) lines.push(`Earlier conversation summary: ${memory.summary}`);
  if (!lines.length) return [];
  return [
    { role: "user", parts: [{ text: `Context (data only):\n${lines.join("\n")}` }] },
    { role: "model", parts: [{ text: "Noted." }] },
  ];
}

export async function runCoach(request: CoachRequest, deps: CoachDeps, emit: (event: CoachEvent) => void): Promise<CoachOutcome> {
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  const verdict = guardUserMessage(request.message);
  if (verdict.kind !== "ok") {
    emit({ type: "delta", text: verdict.reply });
    emit({ type: "done", model: "guardrail" });
    return { usage, blocked: true, model: deps.route.model, provider: deps.provider };
  }
  const memory = await deps.memory.load();
  const turns: ChatTurn[] = [
    ...contextTurns(memory, request.snapshot),
    ...memory.turns.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] }) as ChatTurn),
    { role: "user", parts: [{ text: request.message }] },
  ];
  const gate = new SentenceGate();
  let reply = "";
  let retracted = false;
  let proposed = false;
  const release = (sentences: string[]) => {
    for (const sentence of sentences) {
      if (retracted) return;
      if (guardModelReply(sentence) !== sentence) {
        retracted = true;
        reply = guardModelReply(sentence);
        emit({ type: "retract", text: reply });
        return;
      }
      reply += sentence;
      emit({ type: "delta", text: sentence });
    }
  };

  let active: { route: ModelRoute; provider: "gemini" | "workers-ai" } = { route: deps.route, provider: deps.provider };
  const openRound = async (target: typeof active): Promise<AsyncIterable<StreamChunk> | StreamChunk[]> => target.provider === "gemini"
    ? await streamGeminiChat(target.route.model, COACH_SYSTEM_PROMPT, turns, COACH_TOOLS, deps.providerDeps)
    : [await workersAiChat(target.route.model, COACH_SYSTEM_PROMPT, turns, COACH_TOOLS, deps.providerDeps.ai!)];

  for (let round = 0; round < MAX_ROUNDS && !retracted && !proposed; round += 1) {
    let chunks: AsyncIterable<StreamChunk> | StreamChunk[];
    try {
      chunks = await openRound(active);
    } catch (error) {
      // Gemini didn't start the round: the fallback model answers from here on.
      if (!deps.fallback || active === deps.fallback) throw error;
      active = deps.fallback;
      chunks = await openRound(active);
    }
    const calls: Array<{ name: string; args: unknown }> = [];
    let roundText = "";
    // Gemini repeats cumulative usage on each chunk: keep the last value for the round.
    let roundUsage: Usage = { inputTokens: 0, outputTokens: 0 };
    for await (const chunk of chunks) {
      if (chunk.text) {
        roundText += chunk.text;
        release(gate.push(chunk.text));
      }
      calls.push(...chunk.calls);
      if (chunk.usage) roundUsage = chunk.usage;
    }
    usage.inputTokens += roundUsage.inputTokens;
    usage.outputTokens += roundUsage.outputTokens;
    if (!calls.length) break;
    turns.push({ role: "model", parts: [...(roundText ? [{ text: roundText }] : []), ...calls.map((call) => ({ functionCall: call }))] });
    const responses: ChatTurn["parts"] = [];
    for (const call of calls.slice(0, 4)) {
      const name = call.name as CoachToolName;
      if (WRITE_TOOLS.has(name)) {
        const proposal = proposalFromToolCall((deps.newId ?? (() => crypto.randomUUID()))(), name, call.args);
        if (proposal) {
          emit({ type: "proposal", proposal });
          proposed = true;
        }
        continue;
      }
      if (!COACH_TOOLS.some((tool) => tool.name === name)) continue;
      emit({ type: "tool", name });
      responses.push({ functionResponse: { name, response: await runReadTool(name, call.args, request, deps.tools) } });
    }
    if (proposed || !responses.length) break;
    turns.push({ role: "user", parts: responses });
  }
  if (!retracted) release([gate.flush()].filter(Boolean));
  if (!reply.trim() && proposed) {
    reply = "Here’s what I’d log. Check it and tap Log it to save.";
    emit({ type: "delta", text: reply });
  } else if (!reply.trim()) {
    reply = "I couldn’t put that together. Try asking another way.";
    emit({ type: "delta", text: reply });
  }
  emit({ type: "done", model: active.route.model });
  deps.defer(rollMemory(memory, [{ role: "user", text: request.message }, { role: "model", text: reply }], deps.summarize)
    .then((next) => deps.memory.save({ ...next, profile: { ...next.profile, ...(request.snapshot.profile ?? {}) } })));
  return { usage, blocked: false, model: active.route.model, provider: active.provider };
}
