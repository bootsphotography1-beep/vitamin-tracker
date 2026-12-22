import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { startSpeechCapture, type SpeechCaptureSession } from "../../lib/nativeSpeech";
import { Icon } from "../ui/Icon";

const MAX_NOTE_LENGTH = 500;

function appendDictation(base: string, dictated: string): string {
  const trimmed = dictated.trim();
  if (!trimmed) return base.slice(0, MAX_NOTE_LENGTH);
  // A new dictation is a new food, except after a meal heading.
  const separator = !base || base.endsWith("\n") ? "" : /^(breakfast|lunch|dinner|snacks?)$/i.test(base) ? " " : "\n";
  const combined = base + separator + trimmed;
  return combined.slice(0, MAX_NOTE_LENGTH);
}

export function NoteDictation({
  text,
  onText,
  onListening,
  onError,
  disabled,
}: {
  text: string;
  onText: (value: string) => void;
  onListening: (value: boolean) => void;
  onError: (message: string) => void;
  disabled: boolean;
}) {
  const [listening, setListening] = useState(false);
  const t = useT();
  const sessionRef = useRef<SpeechCaptureSession | null>(null);
  const baseTextRef = useRef("");
  const generation = useRef(0);
  const [stopping, setStopping] = useState(false);
  const wantListeningRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      generation.current++;
      wantListeningRef.current = false;
      void sessionRef.current?.cancel().catch(() => {});
      sessionRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (disabled && wantListeningRef.current) {
      generation.current++;
      wantListeningRef.current = false;
      const session = sessionRef.current;
      sessionRef.current = null;
      setListening(false);
      onListening(false);
      if (session) void session.cancel().catch(() => {});
    }
  }, [disabled, onListening]);

  const stop = useCallback(async (base: string) => {
    const id = ++generation.current;
    wantListeningRef.current = false;
    const session = sessionRef.current;
    sessionRef.current = null;
    if (!session) { setListening(false); onListening(false); return; }
    setStopping(true);
    try {
      const finalText = await session.stop();
      if (id === generation.current && finalText.trim()) {
        onText(appendDictation(base, finalText));
      }
    } catch {
      // Keep whatever partial text already landed.
    } finally {
      if (aliveRef.current) { setStopping(false); setListening(false); onListening(false); }
    }
  }, [onListening, onText]);

  const start = useCallback(async () => {
    if (sessionRef.current || wantListeningRef.current) return;
    wantListeningRef.current = true;
    baseTextRef.current = text;
    const id = ++generation.current;
    const active = () => id === generation.current && wantListeningRef.current;
    setListening(true);
    onListening(true);
    try {
      const session = await startSpeechCapture({
        requireOnDevice: true,
        onPartial: (partial) => {
          if (!active()) return;
          onText(appendDictation(text, partial));
        },
        onFinal: (finalText) => {
          if (!active()) return;
          onText(appendDictation(text, finalText));
          wantListeningRef.current = false;
          void sessionRef.current?.cancel().catch(() => {});
          sessionRef.current = null;
          setListening(false);
          onListening(false);
        },
        onError: (message) => {
          if (!active()) return;
          void sessionRef.current?.cancel().catch(() => {});
          wantListeningRef.current = false;
          sessionRef.current = null;
          setListening(false);
          onListening(false);
          haptic("warning");
          onError(message);
        },
      });
      if (!active()) { await session.cancel(); return; }
      sessionRef.current = session;
    } catch (error) {
      if (!active()) return;
      wantListeningRef.current = false;
      setListening(false);
      onListening(false);
      haptic("warning");
      onError(
        error instanceof Error
          ? error.message
          : t("Dictation is unavailable right now. You can still type."),
      );
    }
  }, [text, onText, onListening, onError, t]);

  const toggle = useCallback(() => {
    if (disabled) return;
    if (wantListeningRef.current) {
      // Recording stops: a tick, distinct from the tap buzz the button would get.
      haptic("selection");
      void stop(baseTextRef.current);
    } else {
      // Recording starts: a medium impact marks the mic opening.
      haptic("medium");
      void start();
    }
  }, [disabled, start, stop]);

  return (
    <button
      type="button"
      className="note-dictation"
      aria-label={listening ? t("Stop dictation") : t("Dictate")}
      aria-pressed={listening}
      disabled={disabled || stopping}
      onClick={toggle}
    >
      <Icon name={listening ? "check" : "mic"} size={20} />
    </button>
  );
}
