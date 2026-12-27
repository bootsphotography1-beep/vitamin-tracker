import { useEffect, useRef, useState } from "react";
import { useTraining } from "./TrainingContext";
import { Coach } from "./shared";
import { Icon } from "../ui/Icon";
import { haptic } from "../../lib/haptics";
import { coachStream, GatewayError } from "../../lib/llmGateway";
import { FOOD_HANDOFF, guardUserMessage } from "../../../services/llm-gateway/src/shared/coach";
import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { loadProfile } from "../../lib/nutrientReference";
import { estimateNutritionTargets } from "../../lib/nutritionTargets";
import { buildCoachSnapshot } from "../../lib/coach/snapshot";
import { useExitGhost } from "../motion/exitGhost";
import { msg, useT } from "../../i18n";
import "./coachChat.css";

interface Turn {
  id: string;
  role: "me" | "coach";
  text: string;
  checkedWorkouts?: boolean;
  streaming?: boolean;
}

const STARTERS = [
  msg("What should I train today?"),
  msg("How do I improve my squat form?"),
  msg("When should I add more weight?"),
];

let nextId = 0;
const id = () => "turn-" + ++nextId;

export function CoachChat() {
  const t = useT();
  const { data, show, today, backLabel } = useTraining();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController>();
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const mounted = useRef(true);
  const exit = useExitGhost<HTMLDivElement>("page", { scrollContainer: ".coach-log" });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
    };
  }, []);

  // Pin to the latest token only while the reader is already near the bottom.
  // Scrolling up to re-read is never yanked back down, and instant scroll
  // avoids restarting a smooth animation on every streamed delta.
  useEffect(() => {
    const el = log.current;
    if (!el || !atBottom.current) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  function onLogScroll() {
    const el = log.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  }

  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);

  function patch(turnId: string, change: (turn: Turn) => Turn) {
    if (!mounted.current) return;
    setTurns(list => list.map(turn => (turn.id === turnId ? change(turn) : turn)));
  }

  async function send(text = value) {
    const message = text.replace(/\s+/g, " ").trim();
    if (!message || busy) return;
    setError("");
    setBusy(true);
    haptic("selection");
    atBottom.current = true;
    const userTurnId = id();
    const reply: Turn = { id: id(), role: "coach", text: "", streaming: true };
    setTurns(list => [...list, { id: userTurnId, role: "me", text: message }, reply]);
    setValue("");
    const guard = guardUserMessage(message);
    if (guard.kind !== "ok") {
      patch(reply.id, turn => ({ ...turn, text: guard.reply, streaming: false }));
      if (mounted.current) setBusy(false);
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    /** Outcome feedback lands only while the person can see it. */
    const buzz = (kind: "light" | "warning") => {
      if (mounted.current && (typeof document === "undefined" || !document.hidden)) haptic(kind);
    };
    // How the stream terminated. A delta followed by EOF is NOT success:
    // only an explicit done/retract/error event marks a complete reply.
    let terminal: "done" | "retract" | "error" | "eof" | "aborted" | "empty" | null = null;
    let received = false;
    // Accumulate the answer text locally so we can tell a real reply from a
    // done/retract that carried zero or whitespace-only text.
    let answerText = "";
    /** Drop the failed user turn and coach reply so a retry does not duplicate them. */
    const dropFailedTurns = () =>
      setTurns(list => list.filter(turn => turn.id !== reply.id && turn.id !== userTurnId));
    try {
      const snapshot = buildCoachSnapshot(today, data, state.diary, getFood, loadManualWeightLog(),
        estimateNutritionTargets(loadProfile().profile));
      const stream = await coachStream(message, today, snapshot, controller.signal);
      if (!stream) {
        if (!mounted.current) return;
        dropFailedTurns();
        setError(t("Coach needs you signed in with cloud AI on. You can turn it on in Profile › Privacy."));
        setValue(v => v || message);
        buzz("warning");
        return;
      }
      for await (const event of stream) {
        if (!mounted.current) break;
        if (event.type === "delta") {
          received = true;
          answerText += event.text;
          patch(reply.id, turn => ({ ...turn, text: turn.text + event.text }));
        } else if (event.type === "retract") {
          received = true;
          answerText = event.text;
          terminal = "retract";
          patch(reply.id, turn => ({ ...turn, text: event.text }));
          break;
        } else if (event.type === "tool") {
          patch(reply.id, turn => ({ ...turn, checkedWorkouts: true }));
        } else if (event.type === "done") {
          terminal = "done";
          break;
        } else if (event.type === "error") {
          terminal = "error";
          setError(event.message);
          break;
        }
      }
      if (!terminal) {
        terminal = controller.signal.aborted ? "aborted" : "eof";
      }
      // A done or retract without substantive text is not a successful answer.
      if ((terminal === "done" || terminal === "retract") && !answerText.trim()) {
        terminal = "empty";
      }
      if (terminal === "eof" && mounted.current) {
        // Premature EOF: the stream ended without done/retract/error.
        // Partial text is interrupted advice, not a complete answer.
        dropFailedTurns();
        setError(received ? t("Coach’s reply was cut off. Try again.") : t("Coach didn’t answer. Try again."));
        setValue(v => v || message);
      } else if (terminal === "empty" && mounted.current) {
        // The stream said done/retract but carried no readable answer.
        // Treat it as a failure so the person can retry instead of staring
        // at a silent, empty reply.
        dropFailedTurns();
        setError(t("Coach didn’t answer. Try again."));
        setValue(v => v || message);
      } else if (terminal === "error" && mounted.current) {
        // The server sent an explicit error. Keep the user's message visible,
        // drop the incomplete coach reply, and preserve the server's message.
        setTurns(list => list.filter(turn => turn.id !== reply.id));
        setValue(v => v || message);
      }
      // A non-empty "done", a non-empty "retract" and "aborted" need no extra handling.
      // The reply landing (or failing) is the outcome of the send gesture: one
      // light tick for a real answer, a warning for a failed one, nothing for
      // an abort the person asked for.
      if (terminal === "done" || terminal === "retract") buzz("light");
      else if (terminal === "eof" || terminal === "empty" || terminal === "error") buzz("warning");
    } catch (err) {
      if (controller.signal.aborted || !mounted.current) return;
      dropFailedTurns();
      setError(err instanceof GatewayError ? err.message : t("Coach couldn’t answer. Try again."));
      setValue(v => v || message);
      buzz("warning");
    } finally {
      if (!mounted.current) return;
      patch(reply.id, turn => ({ ...turn, streaming: false }));
      setTurns(list => list.filter(turn => turn.role === "me" || turn.text || turn.streaming));
      setBusy(false);
    }
  }

  return <div ref={exit} className="tr tr-full tr-editor coach-chat" role="dialog" aria-modal="true" aria-label={t("Coach")}>
    <div className="tr-between">
      <button className="tr-back" onClick={() => show(null)} aria-label={t("Back to {label}", { label: backLabel })}>
        <Icon name="chevronLeft"/>{backLabel}<Coach size={38}/><span>{t("Coach")}<small>{t("Mike, your lifting coach")}</small></span>
      </button>
    </div>
    <div className="coach-log" aria-live="polite" ref={log} onScroll={onLogScroll}>
      {!turns.length && <div className="coach-empty">
        <p>{t("Ask me about your lifts, technique or what to train next.")}</p>
        <div className="coach-starters">
          {STARTERS.map(text => <button key={text} onClick={() => void send(text)} disabled={busy}>{t(text)}</button>)}
        </div>
      </div>}
      {turns.map(turn => <div key={turn.id} className={"coach-turn coach-" + turn.role}>
        {turn.checkedWorkouts && <div className="coach-tools">
          <span><Icon name="check" size={16}/>{t("Checked recent workouts")}</span>
        </div>}
        {(turn.text || turn.streaming) && <div className="coach-bubble">
          {turn.text}
          {turn.streaming && <span className="coach-typing" aria-label={t("Coach is typing")}><i/><i/><i/></span>}
        </div>}
        {turn.role === "coach" && turn.text.trim() === FOOD_HANDOFF && <button className="coach-handoff" onClick={() => show("mealEntry")}>
          {t("Open Quick log")}<Icon name="arrow" size={16}/>
        </button>}
      </div>)}
      {error && <p className="coach-error" role="alert">{error}</p>}
    </div>
    <small className="coach-note">{t("Coach gives lifting advice. Ask a clinician about injuries.")}</small>
    <div className="tr-message">
      <textarea ref={field} aria-label={t("Message Coach")} placeholder={t("Ask Coach")} value={value} maxLength={1000}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}/>
      <button aria-label={t("Send")} className="tr-send" disabled={!value.trim() || busy} onClick={() => void send()}><Icon name="arrowUp"/></button>
    </div>
  </div>;
}
