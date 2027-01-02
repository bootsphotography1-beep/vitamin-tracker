/** /coach: Mike chat with tool calling, rolling memory and wellness guardrails.
 *
 *  - Paid Gemini 3.5 Flash-Lite (streamed); Workers AI Gemma (re-streamed) only
 *    when a Gemini round fails to start.
 *  - Read-only lifting advice uses a compact snapshot from the app.
 *  - Memory: a rolling summary + the last 8 turns + a compact profile in
 *    `coach_memory`, read and written with the person's token.
 *  - Text streams sentence by sentence through a guard that retracts any
 *    diagnosis or dosing sentence and replaces it with a safe referral. */

import type { FetchLike } from "./auth";
import {
  COACH_SYSTEM_PROMPT,
  MAX_COACH_LIFTS,
  coachLabel, sensitiveCoachText, macroLimits, mealSlots, microKeys, weeklyContext, type Macros,
  type CoachSnapshot,
  type CoachDay,
  COACH_TOOLS,
  FOOD_HANDOFF,
  guardModelReply,
  guardUserMessage,
  type CoachEvent,
  type CoachToolName,
} from "./shared/coach";
import type { ModelRoute } from "./shared/policy";
import { isOutage, streamGeminiChat, workersAiChat, type ChatTurn, type ProviderDeps, type StreamChunk, type Usage } from "./providers";

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_MEMORY_TURNS = 8;
const MAX_ROUNDS = 3;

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

function num(value: unknown, max: number, min = 0): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? Math.round(value * 10) / 10 : null;
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function readMacros(row: Record<string, unknown>): Macros {
  const values: Macros = {};
  for (const key of Object.keys(macroLimits) as (keyof Macros)[]) {
    const value = num(row[key], macroLimits[key]);
    if (value != null) values[key] = value;
  }
  return values;
}

/** Rebuild each nested object. Never forward arbitrary profile or diary fields. */
export function normalizeCoachRequest(body: Record<string, unknown>): CoachRequest | null {
  const message = typeof body.message === "string" ? body.message.replace(/\s+/g, " ").trim() : "";
  const date = body.date;
  if (!message || message.length > MAX_MESSAGE_CHARS || !validDate(date)) return null;
  const start = new Date(Date.parse(date) - 13 * 86_400_000).toISOString().slice(0, 10);
  const recent = (day: unknown): day is string => validDate(day) && day >= start && day <= date;
  const raw = (body.snapshot ?? {}) as Record<string, unknown>;
  const snapshot: CoachSnapshot = {};
  if (raw.targets && typeof raw.targets === "object") {
    snapshot.targets = readMacros(raw.targets as Record<string, unknown>);
  }
  if (Array.isArray(raw.meals_today)) {
    snapshot.meals_today = raw.meals_today.slice(0, 6).flatMap(row => {
      if (!mealSlots.includes(row?.slot) || !Array.isArray(row.foods)) return [];
      const foods = row.foods.slice(0, 5).map(coachLabel).filter(Boolean);
      return [{ slot: row.slot, foods, ...readMacros(row) }];
    });
  }
  const micros = raw.today_pct_dv as Record<string, unknown> | undefined;
  for (const key of microKeys) {
    const pct = num(micros?.[key], 10000);
    if (pct != null) (snapshot.today_pct_dv ??= {})[key] = pct;
  }
  if (Array.isArray(raw.days)) {
    const days = new Map<string, CoachDay>();
    for (const row of raw.days.slice(0, 14)) {
      if (!recent(row?.date)) continue;
      const day: CoachDay = { date: row.date };
      const limits = { ...macroLimits, sessions: 50, weight_kg: 450, working_sets: 500, hard_sets: 500, volume_kg: 1_000_000 };
      for (const key of Object.keys(limits) as Array<keyof typeof limits>) {
        const value = num(row[key], limits[key], key === "weight_kg" ? 15 : 0);
        if (value != null) day[key] = value;
      }
      if (Object.keys(day).length > 1) days.set(day.date, day);
    }
    if (days.size) snapshot.days = [...days.values()];
  }
  Object.assign(snapshot, weeklyContext(date, snapshot.days ?? [], snapshot.targets));
  const change = num(raw.weight_change_kg, 435, -435);
  if (change != null) snapshot.weight_change_kg = change;
  const rest = num(raw.recovery_days_since_lift, 13);
  if (rest != null) snapshot.recovery_days_since_lift = rest;
  if (Array.isArray(raw.workouts)) {
    snapshot.workouts = raw.workouts.slice(0, MAX_COACH_LIFTS).flatMap((entry) => {
      const w = (entry ?? {}) as Record<string, unknown>;
      const name = coachLabel(w.name);
      const pr = w.pr === "load" || w.pr === "set" || w.pr === "session" ? w.pr : undefined;
      const sets = num(w.sets, 200, 1);
      if (!name || !recent(w.date) || sets == null) return [];
      const reps = num(w.reps, 1000, 1);
      const rir = num(w.avg_rir, 10);
      const best = num(w.e1rm_kg, 1000, 0.1);
      return [{ date: w.date, name, sets, top_weight_kg: num(w.top_weight_kg, 600) ?? 0,
        ...(pr ? { pr } : {}), ...(reps != null ? { reps } : {}), ...(rir != null ? { avg_rir: rir } : {}), ...(best != null ? { e1rm_kg: best } : {}) }];
    });
  }
  const profile = (raw.profile ?? {}) as Record<string, unknown>;
  const units = profile.units === "kg" || profile.units === "lb" ? profile.units : undefined;
  if (units) snapshot.profile = { units };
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
        const response = await fetcher(`${supabaseUrl}/rest/v1/coach_memory?user_id=eq.${userId}&select=summary,turns,profile&limit=1`, { headers, redirect: "manual" });
        if (!response.ok) return { summary: "", turns: [], profile: {} };
        const row = ((await response.json()) as CoachMemory[])[0];
        return {
          summary: typeof row?.summary === "string" && !sensitiveCoachText(row.summary) ? row.summary.slice(0, 1200) : "",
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
        redirect: "manual",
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

function recentWorkouts(args: unknown, request: CoachRequest) {
  const days = Math.min(14, Math.max(1, Math.floor(Number((args as { days?: number })?.days) || 7)));
  const since = new Date(Date.parse(request.date + "T00:00:00Z") - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return { workouts: (request.snapshot.workouts ?? []).filter(w => w.date >= since && w.date <= request.date) };
}

/* ------------------------------- Conversation ------------------------------- */

export interface CoachDeps {
  route: ModelRoute;
  provider: "gemini" | "workers-ai";
  /** Runs a round when the main model's call fails before it streams anything. */
  fallback?: { route: ModelRoute; provider: "gemini" | "workers-ai" };
  providerDeps: ProviderDeps;
  meter: (model: string, usage: Usage) => void;
  memory: MemoryStore;
  summarize: (previous: string, folded: Array<{ role: string; text: string }>) => Promise<string>;
  defer: (work: Promise<unknown>) => void;
}

export interface CoachOutcome {
  usage: Usage;
  blocked: boolean;
  /** The model that answered (the fallback's after a switch). */
  model: string;
  provider: "gemini" | "workers-ai";
}

function contextTurns(memory: CoachMemory, { date, snapshot }: CoachRequest): ChatTurn[] {
  const { workouts, profile: units, ...metrics } = snapshot;
  const profile = { ...memory.profile, ...units };
  const lines: string[] = [];
  if (Object.keys(profile).length) lines.push(`Profile: ${JSON.stringify(profile)}`);
  if (Object.keys(metrics).length || workouts?.length) {
    lines.push(`Last 14 days through ${date}: ${JSON.stringify({ ...metrics, recent_lifts: workouts?.slice(0, 6) })}`);
  }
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
  // Old rows predate today's schema. Project before both chat and summarization.
  const stored = await deps.memory.load();
  const units = stored.profile.units;
  const memory: CoachMemory = {
    profile: units === "kg" || units === "lb" ? { units } : {},
    summary: sensitiveCoachText(stored.summary) ? "" : stored.summary,
    turns: stored.turns.flatMap(turn =>
      (turn?.role === "user" || turn?.role === "model") && typeof turn.text === "string" && !sensitiveCoachText(turn.text)
        ? [{ role: turn.role, text: turn.text.slice(0, 600) }] : []),
  };
  const turns: ChatTurn[] = [
    ...contextTurns(memory, request),
    ...memory.turns.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] }) as ChatTurn),
    { role: "user", parts: [{ text: request.message }] },
  ];
  const gate = new SentenceGate();
  let reply = "";
  let retracted = false;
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
    : [await workersAiChat(target.route.model, COACH_SYSTEM_PROMPT, turns, COACH_TOOLS, deps.providerDeps.ai!, deps.providerDeps.timeoutMs)];

  for (let round = 0; round < MAX_ROUNDS && !retracted; round += 1) {
    const calls: StreamChunk["calls"] = [];
    let roundText = "";
    // Gemini repeats cumulative usage on each chunk: keep the last value for the round.
    const consume = async () => {
      let roundUsage: Usage = { inputTokens: 0, outputTokens: 0 };
      try {
        for await (const chunk of await openRound(active)) {
          if (chunk.text) {
            roundText += chunk.text;
            release(gate.push(chunk.text));
          }
          calls.push(...chunk.calls);
          if (chunk.usage) roundUsage = chunk.usage;
        }
      } finally {
        deps.meter(active.route.model, roundUsage);
        usage.inputTokens += roundUsage.inputTokens;
        usage.outputTokens += roundUsage.outputTokens;
      }
    };
    try {
      await consume();
    } catch (error) {
      // Never replay a partially streamed round or route an invalid response to another provider.
      if (roundText || calls.length || !deps.fallback || active === deps.fallback || !isOutage(error)) throw error;
      active = deps.fallback;
      await consume();
    }
    if (!calls.length || sensitiveCoachText(roundText) || sensitiveCoachText(JSON.stringify(calls.map(({ name, args }) => ({ name, args }))))) break;
    turns.push({ role: "model", parts: [...(roundText ? [{ text: roundText }] : []), ...calls.map(({ thoughtSignature, ...functionCall }) =>
      ({ functionCall, ...(thoughtSignature ? { thoughtSignature } : {}) }))] });
    const responses: ChatTurn["parts"] = [];
    for (const call of calls.slice(0, 4)) {
      const name = call.name as CoachToolName;
      if (call.name === "log_food" || call.name === "log_workout") {
        retracted = true;
        reply = call.name === "log_food" ? FOOD_HANDOFF : "Open Train to log a workout.";
        emit({ type: "retract", text: reply });
        break;
      }
      if (!COACH_TOOLS.some((tool) => tool.name === name)) continue;
      emit({ type: "tool", name });
      responses.push({ functionResponse: { name, response: recentWorkouts(call.args, request) } });
    }
    if (retracted || !responses.length) break;
    turns.push({ role: "user", parts: responses });
  }
  if (!retracted) release([gate.flush()].filter(Boolean));
  if (!reply.trim()) {
    reply = "I couldn’t put that together. Try asking another way.";
    emit({ type: "delta", text: reply });
  }
  emit({ type: "done", model: active.route.model });
  if (!sensitiveCoachText(reply)) deps.defer(rollMemory(memory, [{ role: "user", text: request.message }, { role: "model", text: reply }], deps.summarize)
    .then((next) => deps.memory.save({ ...next, profile: { ...next.profile, ...(request.snapshot.profile ?? {}) } })));
  return { usage, blocked: false, model: active.route.model, provider: active.provider };
}
