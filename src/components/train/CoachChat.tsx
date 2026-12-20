import { useEffect, useMemo, useRef, useState } from "react";
import { useAppState } from "../../state/AppStateContext";
import { useTraining } from "./TrainingContext";
import { Coach } from "./shared";
import { Icon } from "../ui/Icon";
import { haptic } from "../../lib/haptics";
import { computeTotals } from "../../lib/nutrition";
import { getFoodResolver } from "../../lib/foods";
import { defaultLogMeal, getMealConfig, isLogTarget, type MealId } from "../../lib/diaryMeals";
import { mealEntries, type Portion } from "../../lib/localMeal";
import { foodFromGateway, localFoodFor, persistFoods } from "../../lib/gatewayFoods";
import { coachStream, GatewayError, typeLog, type CoachProposal, type CoachSnapshot } from "../../lib/llmGateway";
import { parseTypedWorkout } from "../../lib/train/typedWorkout";
import { finishDraft } from "../../lib/train/workout";
import "./coachChat.css";

type Status = "open" | "saving" | "logged" | "dismissed";

interface Turn {
  id: string;
  role: "me" | "coach";
  text: string;
  tools: string[];
  proposals: Array<{ proposal: CoachProposal; status: Status; note?: string }>;
  streaming?: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  get_today_nutrition: "Checked today’s food",
  get_recent_workouts: "Checked recent workouts",
  search_food_usda: "Looked up USDA data",
  get_goals: "Checked your goals",
  log_food: "Drafted a food log",
  log_workout: "Drafted a workout",
};

const STARTERS = [
  "How much protein have I had today?",
  "Log 2 eggs and toast for breakfast",
  "What should I train today?",
];

const MEAL_NAMES: Record<string, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };

let nextId = 0;
const id = () => "turn-" + ++nextId;

export function CoachChat() {
  const { data, show, today, saveSession } = useTraining();
  const { state, dispatch } = useAppState();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController>();
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    end.current?.scrollIntoView?.({ block: "end", behavior: reduce ? "auto" : "smooth" });
  }, [turns]);

  const snapshot = useMemo<CoachSnapshot>(() => {
    const totals = computeTotals(state.diary.filter(e => e.date === today), getFoodResolver(state.customFoods)).totals;
    const round = (n: number | null) => Math.round(n ?? 0);
    const workouts = data.sessions
      .filter(s => s.endedAt && !s.deletedAt)
      .slice(-14)
      .map(s => ({ date: s.date, name: s.name || "Workout", sets: s.exercises.reduce((n, e) => n + e.sets.length, 0), top_weight_kg: 0 }));
    return {
      today: { kcal: round(totals.energy.sum), protein_g: round(totals.protein.sum), carbs_g: round(totals.carbohydrates.sum), fat_g: round(totals.totalFat.sum) },
      workouts,
      profile: { units: data.settings.unit === "lb" ? "lb" : "kg" },
    };
  }, [state.diary, state.customFoods, data.sessions, data.settings.unit, today]);

  function patch(turnId: string, change: (turn: Turn) => Turn) {
    setTurns(list => list.map(t => (t.id === turnId ? change(t) : t)));
  }

  async function send(text = value) {
    const message = text.replace(/\s+/g, " ").trim();
    if (!message || busy) return;
    setError("");
    setValue("");
    setBusy(true);
    haptic("selection");
    const reply: Turn = { id: id(), role: "coach", text: "", tools: [], proposals: [], streaming: true };
    setTurns(list => [...list, { id: id(), role: "me", text: message, tools: [], proposals: [] }, reply]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const stream = await coachStream(message, today, snapshot, controller.signal);
      if (!stream) {
        setTurns(list => list.filter(t => t.id !== reply.id));
        setError("Coach needs you signed in with cloud AI on. You can turn it on in More › Privacy.");
        return;
      }
      for await (const event of stream) {
        if (event.type === "delta") patch(reply.id, t => ({ ...t, text: t.text + event.text }));
        else if (event.type === "retract") patch(reply.id, t => ({ ...t, text: event.text }));
        else if (event.type === "tool") patch(reply.id, t => ({ ...t, tools: t.tools.includes(event.name) ? t.tools : [...t.tools, event.name] }));
        else if (event.type === "proposal") patch(reply.id, t => ({ ...t, proposals: [...t.proposals, { proposal: event.proposal, status: "open" }] }));
        else if (event.type === "error") setError(event.message);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof GatewayError ? err.message : "Coach couldn’t answer. Try again.");
    } finally {
      patch(reply.id, t => ({ ...t, streaming: false }));
      setTurns(list => list.filter(t => t.role === "me" || t.text || t.proposals.length || t.streaming));
      setBusy(false);
    }
  }

  async function foodsFor(items: Extract<CoachProposal, { tool: "log_food" }>["items"]): Promise<Portion[] | null> {
    const rows: Portion[] = [];
    for (const item of items) {
      let food = await localFoodFor(item.usda_query || item.name);
      if (!food) {
        const grounded = await typeLog(`${item.grams} g ${item.name}`).catch(() => null);
        const match = grounded?.foods.find(f => f.food)?.food;
        food = match ? foodFromGateway(match, item.name) : null;
      }
      if (!food) return null;
      rows.push({ food, grams: String(item.grams), selected: true });
    }
    return rows;
  }

  async function accept(turnId: string, index: number) {
    const turn = turns.find(t => t.id === turnId);
    const entry = turn?.proposals[index];
    if (!entry || entry.status !== "open") return;
    const set = (status: Status, note?: string) =>
      patch(turnId, t => ({ ...t, proposals: t.proposals.map((p, i) => (i === index ? { ...p, status, note } : p)) }));
    set("saving");
    const proposal = entry.proposal;
    if (proposal.tool === "log_food") {
      const rows = await foodsFor(proposal.items);
      const meal: MealId = proposal.meal && isLogTarget(getMealConfig(), proposal.meal) ? proposal.meal : defaultLogMeal();
      const entries = rows ? mealEntries(rows, { date: today, time: "", meal }) : [];
      if (!rows || !entries.length || !persistFoods(rows.map(r => r.food))) {
        set("open", "Couldn’t match every food. Log it from Today instead.");
        return;
      }
      // No Undo toast after logging: the card itself confirms.
      dispatch({ type: "saveEntries", entries });
      haptic("success");
      set("logged", "Logged to " + (MEAL_NAMES[meal] ?? "today"));
    } else {
      const lines = proposal.exercises.map(e => e.name + (e.weight_kg > 0 ? " " + e.weight_kg + "kg" : "") + " " + e.sets + "x" + e.reps);
      const parsed = parseTypedWorkout(lines.join("\n"), data.settings.unit);
      const session = parsed.draft ? finishDraft(parsed.draft) : null;
      if (!session || !saveSession(session)) {
        set("open", parsed.errors[0] ?? "Couldn’t save this workout. Try again.");
        return;
      }
      haptic("success");
      set("logged", "Workout logged");
    }
  }

  function dismiss(turnId: string, index: number) {
    patch(turnId, t => ({ ...t, proposals: t.proposals.map((p, i) => (i === index ? { ...p, status: "dismissed" } : p)) }));
  }

  return <div className="tr tr-full tr-editor coach-chat" role="dialog" aria-modal="true" aria-label="Coach">
    <div className="tr-between">
      <button className="tr-back" onClick={() => show(null)} aria-label="Back">
        <Icon name="chevronLeft"/><Coach size={38}/><span>Coach<small>Mike, your lifting coach</small></span>
      </button>
    </div>
    <div className="coach-log" aria-live="polite">
      {!turns.length && <div className="coach-empty">
        <p>Ask about today’s food, your lifts or what to log. Coach can draft a log, and nothing saves until you tap Log it.</p>
        <div className="coach-starters">
          {STARTERS.map(text => <button key={text} onClick={() => void send(text)} disabled={busy}>{text}</button>)}
        </div>
      </div>}
      {turns.map(turn => <div key={turn.id} className={"coach-turn coach-" + turn.role}>
        {turn.tools.length > 0 && <div className="coach-tools">
          {turn.tools.map(tool => <span key={tool}><Icon name="check" size={16}/>{TOOL_LABELS[tool] ?? "Checked your data"}</span>)}
        </div>}
        {(turn.text || turn.streaming) && <div className="coach-bubble">
          {turn.text}
          {turn.streaming && <span className="coach-typing" aria-label="Coach is typing"><i/><i/><i/></span>}
        </div>}
        {turn.proposals.map(({ proposal, status, note }, index) => status === "dismissed" ? null :
          <div key={proposal.id} className="coach-proposal tr-card" data-status={status}>
            <strong>{proposal.tool === "log_food" ? (proposal.meal ? MEAL_NAMES[proposal.meal] : "Food") + " to log" : "Workout to log"}</strong>
            <ul>
              {proposal.tool === "log_food"
                ? proposal.items.map(item => <li key={item.name + item.grams}>{item.name}<span>{item.grams} g</span></li>)
                : proposal.exercises.map(e => <li key={e.name}>{e.name}<span>{e.sets} × {e.reps}{e.weight_kg > 0 ? " · " + e.weight_kg + " kg" : ""}</span></li>)}
            </ul>
            {note && <p role={status === "logged" ? "status" : "alert"}>{status === "logged" && <Icon name="check" size={16}/>}{note}</p>}
            {status !== "logged" && <div className="coach-actions">
              <button className="coach-secondary" disabled={status === "saving"} onClick={() => dismiss(turn.id, index)}>Not now</button>
              <button className="coach-primary" disabled={status === "saving"} onClick={() => void accept(turn.id, index)}>
                {status === "saving" ? "Logging…" : "Log it"}
              </button>
            </div>}
          </div>)}
      </div>)}
      {error && <p className="coach-error" role="alert">{error}</p>}
      <div ref={end}/>
    </div>
    <small className="coach-note">Coach gives general wellness tips, not medical advice.</small>
    <div className="tr-message">
      <textarea ref={field} aria-label="Message Coach" placeholder="Ask Coach" value={value} maxLength={1000}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}/>
      <button aria-label="Send" className="tr-send" disabled={!value.trim() || busy} onClick={() => void send()}><Icon name="arrowUp"/></button>
    </div>
  </div>;
}
