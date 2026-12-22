// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainNavContext } from "../src/components/train/nav";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { TrainSettingsPage } from "../src/components/train/TrainSettings";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { initialTraining } from "../src/lib/train/workout";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";

const ME = "a1000000-0000-4000-8000-000000000001";
const signedIn = vi.hoisted(() => ({ id: null as string | null }));

vi.mock("../src/state/AuthContext", async original => ({
  ...await original<typeof import("../src/state/AuthContext")>(),
  useAuthOptional: () => signedIn.id ? { status: "authenticated", user: { id: signedIn.id } } : null,
}));
vi.mock("../src/lib/supabaseAuth", async original => ({
  ...await original<typeof import("../src/lib/supabaseAuth")>(),
  readSupabaseConfig: () => ({ url: "https://supabase.test", anonKey: "anon", configured: true }),
  getAccessCredentials: async () => ({ accessToken: "token", userId: signedIn.id }),
}));

let root: Root;
let on: boolean;
let tables: boolean;
let sent: { method: string; table: string; body: unknown }[];

const toggle = () => document.querySelector<HTMLButtonElement>('[aria-label="Workouts in your account"] [role="switch"]')!;
const card = () => document.querySelector('[aria-label="Workouts in your account"]')!.textContent!;
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 20)); });

async function open() {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root.render(<PremiumProvider><AppStateProvider><UndoToastProvider><TrainingProvider suspended={false}>
      <TrainNavContext.Provider value={{ route: { name: "settings" }, back: vi.fn(), home: vi.fn(), push: vi.fn(), replace: vi.fn() }}>
        <TrainSettingsPage />
      </TrainNavContext.Provider>
    </TrainingProvider></UndoToastProvider></AppStateProvider></PremiumProvider>);
  });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  signedIn.id = ME; on = false; tables = true; sent = [];
  const training = initialTraining();
  training.sessions.push({
    id: "s1", date: "2026-12-01", startedAt: "2026-12-01T08:00:00Z", endedAt: "2026-12-01T08:30:00Z", updatedAt: "2026-12-01T08:30:00Z",
    editVersion: 1, deletedAt: null, deload: false, exercises: [],
  });
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1)!;
    if (!table.startsWith("workout_")) return new Response("[]", { status: 200 });
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, table, body });
    if (!tables) return new Response(JSON.stringify({ code: "PGRST205", message: "missing" }), { status: 404 });
    if (table === "workout_sync") {
      if (method === "POST") on = body.enabled;
      return Response.json([{ enabled: on, enabled_at: on ? "2026-12-22T10:00:00Z" : null }]);
    }
    return Response.json(method === "POST" ? body : []);
  }));
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

describe("Save workouts to your account", () => {
  it("is off to begin with and sends nothing until it is turned on", async () => {
    await open();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toggle().disabled).toBe(false);
    expect(sent).toEqual([]);
  });

  it("saves the workouts when turned on, and asks for the copy to be deleted when turned off", async () => {
    await open();
    await act(async () => toggle().click());
    await settle();
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(card()).toContain("Your workouts are saved to your account.");
    expect(sent[0]).toEqual({ method: "POST", table: "workout_sync", body: { owner_id: ME, enabled: true } });
    const pushed = sent.find(r => r.method === "POST" && r.table === "workout_items")!.body as { item_id: string; owner_id: string }[];
    expect(pushed.map(r => [r.owner_id, r.item_id])).toEqual([[ME, "s1"]]);
    await act(async () => toggle().click());
    await settle();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(sent.at(-1)).toEqual({ method: "POST", table: "workout_sync", body: { owner_id: ME, enabled: false } });
    expect(JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).sessions).toHaveLength(1);
  });

  it("can't be turned on while signed out", async () => {
    signedIn.id = null;
    await open();
    expect(toggle().disabled).toBe(true);
    expect(card()).toContain("Sign in to your Mike account to use this.");
    expect(sent).toEqual([]);
  });

  it("stays off and says so when this Mike has no workout tables yet", async () => {
    tables = false;
    await open();
    await act(async () => toggle().click());
    await settle();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(card()).toContain("This isn’t available yet. Nothing was sent to your account.");
    expect(sent.some(r => r.table === "workout_items")).toBe(false);
  });
});
