import { msg } from "../i18n";

/** Device-wide rolling windows. Capture and inference are separate so one
 * dictation followed by Review uses one slot in each. Never store transcripts.
 * The server's shared account quota is authoritative across tabs and devices. */
export const VOICE_LIMIT_MESSAGE = msg("Too many requests. Wait a minute and try again.");
const fallback = new Map<string, number[]>();

export function takeVoiceSlot(kind: "capture" | "cloud", now = Date.now()): boolean {
  const key = "mike:voice-minute:" + kind;
  let times = fallback.get(key) ?? [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved) && !fallback.has(key)) times = saved;
  } catch { /* Private storage may be unavailable. */ }
  const recent = times.filter(t => Number.isFinite(t) && t > now - 60_000 && t <= now);
  if (recent.length >= 10) return false;
  recent.push(now);
  try {
    localStorage.setItem(key, JSON.stringify(recent));
    fallback.delete(key);
  } catch { fallback.set(key, recent); }
  return true;
}
