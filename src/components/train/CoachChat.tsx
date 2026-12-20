import { useEffect, useMemo, useRef, useState } from "react";
import { useTraining } from "./TrainingContext";
import { Coach } from "./shared";
import { Icon } from "../ui/Icon";
import { haptic } from "../../lib/haptics";
import { coachStream, GatewayError, type CoachSnapshot } from "../../lib/llmGateway";
import { FOOD_HANDOFF, guardUserMessage } from "../../../services/llm-gateway/src/shared/coach";
import { toKg } from "../../lib/train/progress";
import "./coachChat.css";

interface Turn {
  id: string;
  role: "me" | "coach";
  text: string;
  checkedWorkouts?: boolean;
  streaming?: boolean;
}

const STARTERS = [
  "What should I train today?",
  "How do I improve my squat form?",
  "When should I add more weight?",
];

let nextId = 0;
const id = () => "turn-" + ++nextId;

export function CoachChat() {
  const { data, show, today } = useTraining();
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
    const workouts = data.sessions
      .filter(s => s.endedAt && !s.deletedAt)
      .slice(-14)
      .map(s => {
        const sets = s.exercises.flatMap(e => e.sets);
        return { date: s.date, name: s.name || "Workout", sets: sets.length,
          top_weight_kg: Math.max(0, ...sets.map(set => set.load ? toKg(set.load) : 0)) };
      });
    return {
      workouts,
      profile: { units: data.settings.unit === "lb" ? "lb" : "kg" },
    };
  }, [data.sessions, data.settings.unit]);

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
    const reply: Turn = { id: id(), role: "coach", text: "", streaming: true };
    setTurns(list => [...list, { id: id(), role: "me", text: message }, reply]);
    const guard = guardUserMessage(message);
    if (guard.kind !== "ok") {
      patch(reply.id, t => ({ ...t, text: guard.reply, streaming: false }));
      setBusy(false);
      return;
    }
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
        else if (event.type === "retract") {
          patch(reply.id, t => ({ ...t, text: event.text }));
          break;
        } else if (event.type === "tool") patch(reply.id, t => ({ ...t, checkedWorkouts: true }));
        else if (event.type === "error") setError(event.message);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof GatewayError ? err.message : "Coach couldn’t answer. Try again.");
    } finally {
      patch(reply.id, t => ({ ...t, streaming: false }));
      setTurns(list => list.filter(t => t.role === "me" || t.text || t.streaming));
      setBusy(false);
    }
  }

  return <div className="tr tr-full tr-editor coach-chat" role="dialog" aria-modal="true" aria-label="Coach">
    <div className="tr-between">
      <button className="tr-back" onClick={() => show(null)} aria-label="Back">
        <Icon name="chevronLeft"/><Coach size={38}/><span>Coach<small>Mike, your lifting coach</small></span>
      </button>
    </div>
    <div className="coach-log" aria-live="polite">
      {!turns.length && <div className="coach-empty">
        <p>Ask me about your lifts, technique or what to train next.</p>
        <div className="coach-starters">
          {STARTERS.map(text => <button key={text} onClick={() => void send(text)} disabled={busy}>{text}</button>)}
        </div>
      </div>}
      {turns.map(turn => <div key={turn.id} className={"coach-turn coach-" + turn.role}>
        {turn.checkedWorkouts && <div className="coach-tools">
          <span><Icon name="check" size={16}/>Checked recent workouts</span>
        </div>}
        {(turn.text || turn.streaming) && <div className="coach-bubble">
          {turn.text}
          {turn.streaming && <span className="coach-typing" aria-label="Coach is typing"><i/><i/><i/></span>}
        </div>}
        {turn.role === "coach" && turn.text.trim() === FOOD_HANDOFF && <button className="coach-handoff" onClick={() => show("mealEntry")}>
          Open Quick log<Icon name="arrow" size={16}/>
        </button>}
      </div>)}
      {error && <p className="coach-error" role="alert">{error}</p>}
      <div ref={end}/>
    </div>
    <small className="coach-note">Coach gives lifting advice. Ask a clinician about injuries.</small>
    <div className="tr-message">
      <textarea ref={field} aria-label="Message Coach" placeholder="Ask Coach" value={value} maxLength={1000}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}/>
      <button aria-label="Send" className="tr-send" disabled={!value.trim() || busy} onClick={() => void send()}><Icon name="arrowUp"/></button>
    </div>
  </div>;
}
