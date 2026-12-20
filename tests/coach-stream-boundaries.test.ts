import { describe, expect, it } from "vitest";
import { readCoachStream } from "../src/lib/llmGateway";
import type { CoachEvent } from "../services/llm-gateway/src/shared/coach";

const encoder = new TextEncoder();

/** Build a ReadableStream from string chunks. */
function streamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(encoder.encode(chunk));
      c.close();
    },
  });
}

/** Build a ReadableStream from raw byte chunks. */
function streamFromBytes(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk);
      c.close();
    },
  });
}

/** Collect all events from a stream. */
async function collect(body: ReadableStream<Uint8Array>): Promise<CoachEvent[]> {
  const events: CoachEvent[] = [];
  for await (const event of readCoachStream(body)) events.push(event);
  return events;
}

describe("readCoachStream chunk boundaries", () => {
  it("parses events when CRLF is split across two chunks", async () => {
    // The \r ends chunk 1 and the \n starts chunk 2 — a per-chunk
    // replace(/\r\n/g) would miss this pair and lose the event boundary.
    const body = streamFrom([
      'data: {"type":"delta","text":"Hi"}\r',
      '\n\r',
      '\ndata: {"type":"done","model":"m"}\r\n\r\n',
    ]);
    const events = await collect(body);
    expect(events).toEqual([
      { type: "delta", text: "Hi" },
      { type: "done", model: "m" },
    ]);
  });

  it("parses the same payload split at every possible byte boundary", async () => {
    const payload =
      'data: {"type":"tool","name":"get_recent_workouts"}\r\n\r\n' +
      'data: {"type":"delta","text":"Hello "}\n\n' +
      'data: {"type":"delta","text":"world"}\r\n\r\n' +
      'data: {"type":"done","model":"m"}\n\n';
    const bytes = encoder.encode(payload);
    const expected: CoachEvent[] = [
      { type: "tool", name: "get_recent_workouts" },
      { type: "delta", text: "Hello " },
      { type: "delta", text: "world" },
      { type: "done", model: "m" },
    ];

    // Split into two chunks at every possible byte position.
    for (let split = 0; split <= bytes.length; split++) {
      const body = streamFromBytes([bytes.slice(0, split), bytes.slice(split)]);
      const events = await collect(body);
      expect(events, `split at byte ${split}`).toEqual(expected);
    }

    // Also split into single-byte chunks.
    const singleBytes = Array.from(bytes).map((b) => new Uint8Array([b]));
    const events = await collect(streamFromBytes(singleBytes));
    expect(events, "single-byte chunks").toEqual(expected);
  });

  it("handles multi-byte UTF-8 characters split across chunks", async () => {
    // "héllo" — the é is 2 bytes (0xC3 0xA9). Split between them.
    const payload = 'data: {"type":"delta","text":"héllo"}\n\n';
    const bytes = encoder.encode(payload);
    // Find the é bytes and split between them.
    const c3 = bytes.indexOf(0xc3);
    expect(c3).toBeGreaterThan(-1);
    const body = streamFromBytes([bytes.slice(0, c3 + 1), bytes.slice(c3 + 1)]);
    const events = await collect(body);
    expect(events).toEqual([{ type: "delta", text: "héllo" }]);
  });

  it("treats a lone \r as a line ending", async () => {
    const body = streamFrom([
      'data: {"type":"delta","text":"A"}\r\rdata: {"type":"done","model":"m"}\r\r',
    ]);
    const events = await collect(body);
    expect(events).toEqual([
      { type: "delta", text: "A" },
      { type: "done", model: "m" },
    ]);
  });

  it("flushes a final event that has no trailing blank line", async () => {
    const body = streamFrom(['data: {"type":"delta","text":"Hi"}\n\ndata: {"type":"done","model":"m"}']);
    const events = await collect(body);
    expect(events).toEqual([
      { type: "delta", text: "Hi" },
      { type: "done", model: "m" },
    ]);
  });

  it("yields nothing for an empty stream", async () => {
    const events = await collect(streamFrom([]));
    expect(events).toEqual([]);
  });

  it("skips malformed data lines without losing surrounding events", async () => {
    const body = streamFrom([
      'data: {"type":"delta","text":"A"}\n\n',
      "data: not-json\n\n",
      'data: {"type":"done","model":"m"}\n\n',
    ]);
    const events = await collect(body);
    expect(events).toEqual([
      { type: "delta", text: "A" },
      { type: "done", model: "m" },
    ]);
  });

  it("joins multi-line data: fields within one event", async () => {
    // SSE joins consecutive data: lines with \n. The JSON is split at a
    // structural boundary (between tokens) so the joined payload is valid.
    const body = streamFrom([
      'data: {"type":"delta",\n',
      'data: "text":"Hi"}\n\n',
    ]);
    const events = await collect(body);
    expect(events).toEqual([{ type: "delta", text: "Hi" }]);
  });
});

describe("readCoachStream early return", () => {
  it("cancels the underlying reader when the consumer breaks early", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('data: {"type":"delta","text":"A"}\n\n'));
        c.enqueue(encoder.encode('data: {"type":"delta","text":"B"}\n\n'));
        // Keep the stream open — no close().
      },
      cancel() {
        cancelled = true;
      },
    });

    const events: CoachEvent[] = [];
    for await (const event of readCoachStream(body)) {
      events.push(event);
      break; // Early return after the first event.
    }

    expect(events).toEqual([{ type: "delta", text: "A" }]);
    expect(cancelled).toBe(true);
  });

  it("cancels the reader when the consumer returns via retract", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('data: {"type":"delta","text":"unsafe"}\n\n'));
        c.enqueue(encoder.encode('data: {"type":"retract","text":"Safe reply."}\n\n'));
        c.enqueue(encoder.encode('data: {"type":"delta","text":"more"}\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });

    const events: CoachEvent[] = [];
    for await (const event of readCoachStream(body)) {
      events.push(event);
      if (event.type === "retract") break;
    }

    expect(events).toEqual([
      { type: "delta", text: "unsafe" },
      { type: "retract", text: "Safe reply." },
    ]);
    expect(cancelled).toBe(true);
  });

  it("does not cancel when the stream is fully consumed", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('data: {"type":"done","model":"m"}\n\n'));
        c.close();
      },
      cancel() {
        cancelled = true;
      },
    });

    const events = await collect(body);
    expect(events).toEqual([{ type: "done", model: "m" }]);
    expect(cancelled).toBe(false);
  });
});
