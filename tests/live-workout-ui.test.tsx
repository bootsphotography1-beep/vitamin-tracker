import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { WORKOUT_SYNC_KEY } from "../src/lib/train/workoutSync";
import { initialTraining, newLift, startDraft, type Training } from "../src/lib/train/workout";
import type { ActiveWorkoutRow } from "../src/lib/train/activeWorkout";

const owner = "a1000000-0000-4000-8000-000000000001";
vi.mock("../src/state/AuthContext", async original => ({
  ...await original<typeof import("../src/state/AuthContext")>(),
  useAuthOptional: () => ({ status: "authenticated", user: { id: owner } }),
}));
vi.mock("../src/lib/supabaseAuth", async original => ({
  ...await original<typeof import("../src/lib/supabaseAuth")>(),
  readSupabaseConfig: () => ({ url: "https://supabase.test", anonKey: "anon", configured: true }),
  getAccessCredentials: async () => ({ accessToken: "token", userId: owner }),
}));

let socket: Socket;
class Socket {
  readyState = 1;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  close = vi.fn();
  send = vi.fn();
  constructor() { socket = this; }
  notify() {
    this.onmessage?.({ data: JSON.stringify({ event: "postgres_changes", topic: "realtime:mike-sync:" + owner, payload: {} }) });
  }
}
let root: Root;
const stored = (): Training => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!);
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("syncs a real logger through owner-filtered Realtime and foreground pulls without resetting focus, scroll or rest", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("WebSocket", Socket);
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.getAnimations ??= () => [];
  proto.animate ??= () => ({ cancel() {}, finish() {}, onfinish: null });
  let remote: ActiveWorkoutRow | undefined;
  const draft = startDraft("kg");
  const lift = newLift("leg-press");
  draft.lifts.push(lift);
  draft.timer = { id: lift.rows[0].id, seconds: 90, endAt: Date.now() + 90_000 };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
  localStorage.setItem(WORKOUT_SYNC_KEY, JSON.stringify({ v: 1, owner, on: true, items: {} }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/workout_sync")) return Response.json([{ enabled: true, enabled_at: "2026-12-20T12:00:00Z" }]);
    if (!url.pathname.endsWith("/active_workouts")) return Response.json([]);
    if (init?.body) remote = JSON.parse(String(init.body));
    return Response.json(remote ? [remote] : []);
  }));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => {
    root.render(<PremiumProvider><AppStateProvider><UndoToastProvider>
      <TrainingProvider suspended={false}><div/></TrainingProvider>
    </UndoToastProvider></AppStateProvider></PremiumProvider>);
  });
  expect(remote?.session_id).toBe(draft.id);
  socket.onopen!();
  const join = JSON.parse(socket.send.mock.calls[0][0]);
  expect(join.payload.config.postgres_changes).toEqual(["INSERT", "UPDATE"].map(event => ({
    event, table: "active_workouts", schema: "public", filter: "owner_id=eq." + owner,
  })));
  act(() => document.querySelector<HTMLButtonElement>(".tr-bubble-main")!.click());
  const scroller = document.querySelector<HTMLDivElement>(".tr-logger .tr-scroll")!;
  const weight = scroller.querySelector<HTMLInputElement>('[data-set-keypad="decimal"]')!;
  act(() => weight.focus());
  scroller.scrollTop = 123;
  remote!.source = "agent";
  remote!.edit_version++;
  remote!.body!.lifts[0].rows[0].reps = "8";
  await act(async () => { socket.notify(); await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(scroller.querySelector<HTMLInputElement>('[data-set-keypad="integer"]')!.value).toBe("8");
  expect(document.activeElement).toBe(weight);
  expect(scroller.scrollTop).toBe(123);
  expect(stored().draft?.timer).toEqual(draft.timer);
  expect(document.querySelector(".tr-live-title")?.getAttribute("data-visible")).toBe("true");
  remote!.edit_version++;
  remote!.body!.lifts[0].rows[0].weight = "45";
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(weight.value).toBe("");
  await act(async () => { weight.blur(); });
  expect(weight.value).toBe("45");
  remote!.edit_version++;
  remote!.body!.lifts[0].rows[0].rest = 30;
  remote!.body!.note = "Take it easy";
  remote!.body!.lifts[0].rows.push({ ...remote!.body!.lifts[0].rows[0], id: crypto.randomUUID() });
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(stored().draft?.lifts[0].rows[0].rest).toBe(30);
  expect(scroller.querySelectorAll(".tr-set[id]")).toHaveLength(2);
  expect(scroller.textContent).toContain("Take it easy");
  expect(stored().draft?.timer).toEqual(draft.timer);
});
