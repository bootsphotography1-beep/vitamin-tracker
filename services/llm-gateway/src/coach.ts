/** /coach: Mike chat with tool calling, rolling memory and wellness guardrails.
 *
 *  - Paid Gemini 2.5 Flash-Lite (streamed); Workers AI Gemma (re-streamed) only
 *    when a Gemini round fails to start.
 *  - Read-only lifting advice uses recent workouts from the app.
 *  - Memory: a rolling summary + the last 8 turns + a compact profile in
 *    `coach_memory`, read and written with the person's token.
 *  - Text streams sentence by sentence through a guard that retracts any
 *    diagnosis or dosing sentence and replaces it with a safe referral. */

import type { FetchLike } from "./auth";
import {
  COACH_SYSTEM_PROMPT,
  COACH_TOOLS,
  FOOD_HANDOFF,
  guardModelReply,
  guardUserMessage,
  type CoachEvent,
  type CoachToolName,
} from "./shared/coach";
import type { ModelRoute } from "./shared/policy";
import { streamGeminiChat, workersAiChat, type ChatTurn, type ProviderDeps, type StreamChunk, type Usage } from "./providers";

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_MEMORY_TURNS = 8;
const MAX_ROUNDS = 3;

export interface CoachSnapshot {
  workouts?: Array<{ date: string; name: string; sets: number; top_weight_kg: number }>;
  profile?: { units?: "kg" | "lb" };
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

/** Strict request validation: a short message, a date, and a numeric snapshot. Nothing else survives. */
export function normalizeCoachRequest(body: Record<string, unknown>): CoachRequest | null {
  const message = typeof body.message === "string" ? body.message.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE_CHARS) : "";
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : "";
  if (!message || !date) return null;
  const raw = (body.snapshot ?? {}) as Record<string, unknown>;
  const snapshot: CoachSnapshot = {};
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

function recentWorkouts(args: unknown, request: CoachRequest) {
  const days = Math.min(14, Math.max(1, Number((args as { days?: number })?.days) || 7));
  const since = new Date(Date.parse(request.date + "T00:00:00Z") - days * 86_400_000).toISOString().slice(0, 10);
  return { workouts: (request.snapshot.workouts ?? []).filter(w => w.date >= since && w.date <= request.date) };
}

/* ------------------------------- Conversation ------------------------------- */

export interface CoachDeps {
  route: ModelRoute;
  provider: "gemini" | "workers-ai";
  /** Runs a round when the main model's call fails before it streams anything. */
  fallback?: { route: ModelRoute; provider: "gemini" | "workers-ai" };
  providerDeps: ProviderDeps;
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

  for (let round = 0; round < MAX_ROUNDS && !retracted; round += 1) {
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
  deps.defer(rollMemory(memory, [{ role: "user", text: request.message }, { role: "model", text: reply }], deps.summarize)
    .then((next) => deps.memory.save({ ...next, profile: { ...next.profile, ...(request.snapshot.profile ?? {}) } })));
  return { usage, blocked: false, model: active.route.model, provider: active.provider };
}
