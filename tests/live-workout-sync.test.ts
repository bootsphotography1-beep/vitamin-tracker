import { describe, expect, it, vi } from "vitest";
import { checkpoint, mergeDraft, snapshot, syncLiveWorkout, type LiveClient } from "../src/lib/train/liveWorkoutSync";
import { initialTraining, newLift, newRow, startDraft, type Training } from "../src/lib/train/workout";
import type { ActiveWorkoutRow } from "../src/lib/train/activeWorkout";

function setup() {
  const draft = startDraft("kg");
  const lift = newLift("leg-press");
  const row = lift.rows[0];
  row.weight = "30";
  row.reps = "5";
  row.pain = true;
  draft.lifts.push(lift, newLift("push-up"));
  draft.timer = { id: row.id, seconds: 90, endAt: Date.now() + 90_000 };
  const saved = { ...checkpoint("me", draft), version: 1 };
  let data: Training = { ...initialTraining(), draft, liveWorkout: saved };
  const remote: ActiveWorkoutRow = { owner_id: "me", session_id: draft.id, edit_version: 2, started_ms: draft.start,
    updated_at: new Date().toISOString(), source: "agent", body: snapshot(draft) };
  const rest = vi.fn<LiveClient["rest"]>().mockResolvedValue([remote]);
  const client: LiveClient = {
    rest, read: () => data, update: fn => { data = fn(data); }, current: () => true, editing: () => undefined,
  };
  return { draft, lift, row, saved, remote, rest, client };
}

describe("active draft reconciliation", () => {
  it("preserves taps, local metadata and both additions through reorder, without transmitting timer or pain", () => {
    const { draft, lift, row, saved, remote } = setup();
    const body = remote.body!;
    expect(JSON.stringify(body)).not.toMatch(/timer|endAt|pain/);
    row.reps = "9";
    lift.rows.push(newRow(75));
    const agent = body.lifts[0];
    agent.rows[0].weight = "52";
    agent.rows[0].reps = "8";
    agent.rows.push({ ...agent.rows[0], id: "added" });
    body.lifts.reverse();
    const merged = mergeDraft(draft, saved.base, body);
    expect(merged.timer).toBe(draft.timer);
    expect(merged.lifts[1].rows).toHaveLength(3);
    expect(merged.lifts[1].rows[0]).toMatchObject({ weight: "52", reps: "9", pain: true });
  });

  it("keeps the original unit when agent-entered weights cross a phone unit change", () => {
    const { draft, saved, remote } = setup();
    draft.unit = "lb";
    draft.lifts[0].rows[0].weight = "66";
    const incoming = remote.body!.lifts[0];
    incoming.rows.push({ ...incoming.rows[0], id: "extra", weight: "32" });
    const merged = mergeDraft(draft, saved.base, remote.body!);
    expect(merged.lifts[0].rows[1]).toMatchObject({ unit: "kg", weight: "32" });
    expect(merged.lifts[0].rows[0].weight).toBe("66");
  });

  it("does not revive a deleted row or erase a simultaneous completion", () => {
    const { draft, row, saved, remote } = setup();
    draft.lifts.pop();
    row.done = new Date().toISOString();
    remote.body!.lifts.shift();
    expect(mergeDraft(draft, saved.base, remote.body!).lifts.map(l => l.id)).toEqual([draft.lifts[0].id]);
  });

  it("defers a focused field until blur, applies other values immediately and retries the phone delta after a CAS loss", async () => {
    const { client, rest, remote, row } = setup();
    client.editing = () => ({ id: row.id, field: "weight" });
    remote.body!.lifts[0].rows[0].weight = "40";
    await syncLiveWorkout(client);
    expect(client.read().liveWorkout!.version).toBe(1);
    row.reps = "10";
    client.editing = () => ({ id: row.id, field: "reps" });
    await syncLiveWorkout(client);
    expect(client.read().draft!.lifts[0].rows[0]).toMatchObject({ reps: "10", weight: "40" });
    rest.mockResolvedValueOnce([remote]).mockResolvedValueOnce([]);
    expect(await syncLiveWorkout(client)).toBe("retry");
    const [, , query, patch] = rest.mock.calls.at(-1)!;
    expect(query.get("edit_version")).toBe("eq.2");
    expect(query.get("session_id")).toBe("eq." + remote.session_id);
    expect(patch).toMatchObject({ edit_version: 3, source: "phone" });
    expect(client.read().liveWorkout!.version).toBe(2);
    await syncLiveWorkout(client);
    expect(client.read().liveWorkout!.version).toBe(3);
  });

  it("only advances the acknowledged baseline when a tap lands in flight", async () => {
    const { client, rest, remote, row } = setup();
    remote.edit_version = 1;
    row.reps = "10";
    rest.mockResolvedValueOnce([remote]).mockImplementationOnce(async () => { row.reps = "11"; return [remote]; });
    await syncLiveWorkout(client);
    expect(client.read().draft!.lifts[0].rows[0].reps).toBe("11");
    expect(client.read().liveWorkout!.base.lifts[0].rows[0].reps).toBe("10");
  });

  it("retains a pending close offline, clears only its own session and ignores stale callbacks", async () => {
    const { client, rest } = setup();
    client.update(d => ({ ...d, draft: undefined }));
    rest.mockRejectedValueOnce(new Error("offline"));
    await expect(syncLiveWorkout(client)).rejects.toThrow("offline");
    expect(client.read().liveWorkout).toBeDefined();
    client.current = () => false;
    await syncLiveWorkout(client);
    expect(rest).toHaveBeenCalledTimes(2);
    client.current = () => true;
    await syncLiveWorkout(client);
    expect(rest.mock.calls.at(-1)![3]).toMatchObject({ body: null });
    expect(client.read().liveWorkout).toBeUndefined();
  });

  it("ignores a response for a discarded or replaced draft and unknown catalogue IDs", async () => {
    const { client, saved, remote, rest } = setup();
    remote.body!.lifts[0].exerciseId = "not-a-real-exercise";
    await syncLiveWorkout(client);
    expect(client.read().liveWorkout).toBe(saved);
    remote.body!.lifts[0].exerciseId = "leg-press";
    const next = startDraft("kg");
    rest.mockImplementationOnce(async () => {
      client.update(data => ({ ...data, draft: next }));
      return [remote];
    });
    await syncLiveWorkout(client);
    expect(client.read().draft).toBe(next);
    expect(rest).toHaveBeenCalledTimes(2);
  });

  it("never publishes over a later session or resurrects a closed one", async () => {
    const { client, rest, remote } = setup();
    remote.body = null;
    await syncLiveWorkout(client);
    remote.session_id = crypto.randomUUID();
    remote.started_ms++;
    await syncLiveWorkout(client);
    expect(rest.mock.calls.map(c => c[0])).toEqual(["GET", "GET"]);
  });
});
