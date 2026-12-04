/** Live trigger for the sync (auto-sync ticket, 2026-12-04): a small hand-written Supabase Realtime client.
 *
 *  It subscribes, per signed-in user, to Postgres changes on the synced tables (`owner_id = <uid>`), authorised by
 *  the user's own access token, so row-level security scopes every event to this account. An event is ONLY a
 *  nudge: it makes the caller run the existing pull. Its payload is never read as data (the pull is the single way
 *  rows reach the app), so a missed, duplicated, reordered or forged event can change nothing but when a pull runs.
 *
 *  Wire format: the Phoenix channel protocol Supabase Realtime speaks (vsn 1.0.0, JSON objects).
 *    join       {topic: "realtime:<name>", event: "phx_join", payload: {config: {postgres_changes: [INSERT, UPDATE per table]}, access_token}}
 *    heartbeat  {topic: "phoenix", event: "heartbeat"} every 25 s; a missed reply reconnects
 *    token      {topic, event: "access_token", payload: {access_token}} when the session's token was refreshed
 *    change     {topic, event: "postgres_changes", payload: {data: {table, type, ...}}}
 *
 *  Behaviour: bursts of events coalesce into ONE callback; the socket closes while the page is hidden and
 *  reconnects (and asks for a catch-up pull) when it is visible again; failures reconnect with a capped, jittered
 *  backoff; `stop()` (sign-out) closes the socket for good. Polling stays the safety net: if this client cannot
 *  connect, nothing else changes. No dependency: the platform's `WebSocket` only. */

import { isRemoteIdentity, type CredentialsProvider } from "./types";

/** The tables whose changes mean "pull now". Each has an `owner_id` column and an owner-only select policy. */
export const REALTIME_TABLES = ["diary_entries", "diary_days", "custom_foods", "account_documents"] as const;

export type RealtimeState = "idle" | "connecting" | "joined" | "closed";

/** The slice of the browser `WebSocket` this client uses (a test supplies a mock). */
export interface RealtimeSocket {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export type RealtimeSocketFactory = new (url: string) => RealtimeSocket;

export interface RealtimeOptions {
  /** Supabase project URL (http(s)); the socket URL is derived from it. */
  baseUrl: string;
  /** Public anon/publishable key only. */
  anonKey: string;
  userId: string;
  getCredentials: CredentialsProvider;
  /** Called ONCE per burst of changes, and after a reconnect (to catch up on what was missed). Never given row data. */
  onChange: (cause: "change" | "resync") => void;
  WebSocketImpl?: RealtimeSocketFactory | undefined;
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> | undefined;
  win?: Pick<Window, "addEventListener" | "removeEventListener"> | undefined;
  /** Events closer together than this make one callback. 250 ms by default. */
  coalesceMs?: number;
  /** 25 000 by default (the server drops a silent socket after ~60 s). */
  heartbeatMs?: number;
  /** Reconnect delays: 1 s doubling to 30 s, jittered. */
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  random?: () => number;
  tables?: readonly string[];
}

export interface RealtimeSync {
  /** Connect (when the page is visible) and keep the connection until `stop()`. */
  start(): void;
  /** Close the socket and every timer for good (sign-out, controller stop). */
  stop(): void;
  state(): RealtimeState;
  /** True while the channel is joined: a change on any synced table will reach this device within seconds. */
  joined(): boolean;
}

const OPEN = 1;
const CHANNEL_NAME = "mike-sync";

/** `https://x.supabase.co` -> `wss://x.supabase.co/realtime/v1/websocket?apikey=…&vsn=1.0.0`. Null for a URL that is not http(s). */
export function realtimeUrl(baseUrl: string, anonKey: string): string | null {
  try {
    const url = new URL(baseUrl.replace(/\/+$/, ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const socket = new URL(`${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}/realtime/v1/websocket`);
    socket.searchParams.set("apikey", anonKey);
    socket.searchParams.set("vsn", "1.0.0");
    return socket.toString();
  } catch {
    return null;
  }
}

export function createRealtimeSync(options: RealtimeOptions): RealtimeSync {
  const Socket: RealtimeSocketFactory | undefined = options.WebSocketImpl ?? (typeof WebSocket !== "undefined" ? (WebSocket as unknown as RealtimeSocketFactory) : undefined);
  const url = realtimeUrl(options.baseUrl, options.anonKey);
  const doc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const win = options.win ?? (typeof window !== "undefined" ? window : undefined);
  const coalesceMs = options.coalesceMs ?? 250;
  const heartbeatMs = options.heartbeatMs ?? 25_000;
  const backoffBase = options.backoffBaseMs ?? 1_000;
  const backoffMax = options.backoffMaxMs ?? 30_000;
  const random = options.random ?? Math.random;
  const tables = options.tables ?? REALTIME_TABLES;
  const topic = `realtime:${CHANNEL_NAME}:${options.userId}`;

  let started = false;
  let stopped = false;
  let socket: RealtimeSocket | null = null;
  let state: RealtimeState = "idle";
  let generation = 0; // a stale socket's late events are ignored
  let ref = 0;
  let joinRef = "";
  let tokenSent = "";
  let attempts = 0;
  let everJoined = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatPending = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let burstTimer: ReturnType<typeof setTimeout> | null = null;
  let burstCause: "change" | "resync" = "change";

  const visible = () => !doc || doc.visibilityState !== "hidden";
  const nextRef = () => String((ref += 1));

  function send(message: { topic: string; event: string; payload: unknown; ref?: string; join_ref?: string }): boolean {
    if (!socket || socket.readyState !== OPEN) return false;
    try {
      socket.send(JSON.stringify({ ref: nextRef(), ...message }));
      return true;
    } catch {
      return false;
    }
  }

  function notify(cause: "change" | "resync"): void {
    if (stopped) return;
    if (cause === "resync") burstCause = "resync";
    if (burstTimer) return; // one callback per burst: the pull that follows reads everything
    burstTimer = setTimeout(() => {
      burstTimer = null;
      const why = burstCause;
      burstCause = "change";
      if (!stopped) options.onChange(why);
    }, coalesceMs);
  }

  function clearTimers(): void {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    heartbeatPending = false;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function closeSocket(): void {
    generation += 1;
    clearTimers();
    const old = socket;
    socket = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try {
      if (old.readyState === OPEN) {
        old.send(JSON.stringify({ topic, event: "phx_leave", payload: {}, ref: nextRef() }));
      }
      old.close(1000, "closing");
    } catch {
      // already closed
    }
  }

  function scheduleReconnect(floorMs = 0): void {
    if (stopped || !started || !visible()) return; // hidden: reconnects when visible again
    if (reconnectTimer) return;
    const exp = Math.min(backoffMax, backoffBase * 2 ** Math.min(attempts, 10));
    const delay = Math.max(floorMs, Math.round(exp * (0.5 + random() * 0.5)));
    attempts += 1;
    state = "closed";
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  }

  /** Drop this socket and try again after the backoff. */
  function failAndRetry(floorMs = 0): void {
    closeSocket();
    state = "closed";
    scheduleReconnect(floorMs);
  }

  async function connect(): Promise<void> {
    if (stopped || !started || !visible() || !Socket || !url || socket) return;
    const mine = (generation += 1);
    state = "connecting";
    let token = "";
    try {
      const creds = await options.getCredentials();
      if (!isRemoteIdentity(creds) || creds.userId !== options.userId) throw new Error("no session");
      token = creds.accessToken;
    } catch {
      if (mine === generation && !stopped) {
        state = "closed";
        scheduleReconnect(5_000); // signed out / refreshing: look again shortly; polling covers the gap
      }
      return;
    }
    if (mine !== generation || stopped || !visible() || socket) return;
    let ws: RealtimeSocket;
    try {
      ws = new Socket(url);
    } catch {
      state = "closed";
      scheduleReconnect();
      return;
    }
    socket = ws;
    ws.onopen = () => {
      if (mine !== generation) return;
      joinRef = nextRef();
      tokenSent = token;
      send({
        topic,
        event: "phx_join",
        ref: joinRef,
        join_ref: joinRef,
        payload: {
          config: {
            broadcast: { ack: false, self: false },
            presence: { key: "" },
            // INSERT and UPDATE only. The app never hard-deletes a synced row (a delete is an UPDATE that sets `deleted_at`),
            // and Realtime cannot apply the filter or row-level security to DELETE events: subscribing to them would deliver
            // other accounts' deletions (their primary keys) to this socket. Account deletion is handled by sign-out instead.
            postgres_changes: tables.flatMap((table) =>
              (["INSERT", "UPDATE"] as const).map((event) => ({ event, schema: "public", table, filter: `owner_id=eq.${options.userId}` })),
            ),
            private: false,
          },
          access_token: token,
        },
      });
      heartbeatTimer = setInterval(() => void heartbeat(mine), heartbeatMs);
    };
    ws.onmessage = (event) => {
      if (mine === generation) onMessage(event.data);
    };
    ws.onerror = () => undefined; // the close that follows decides
    ws.onclose = () => {
      if (mine !== generation) return;
      socket = null;
      clearTimers();
      state = "closed";
      scheduleReconnect();
    };
  }

  function onMessage(raw: unknown): void {
    if (typeof raw !== "string") return;
    let message: { topic?: string; event?: string; payload?: { status?: string; response?: unknown; data?: unknown } } | null = null;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    switch (message.event) {
      case "phx_reply": {
        if (message.topic === "phoenix") {
          heartbeatPending = false;
        } else if (message.topic === topic && state === "connecting") {
          if (message.payload?.status === "ok") {
            state = "joined";
            attempts = 0;
            // After a reconnect (or the page coming back) events were missed: ask for one catch-up pull.
            if (everJoined) notify("resync");
            everJoined = true;
          } else {
            failAndRetry(30_000); // refused (bad token, table not published...): polling carries on; try again slowly
          }
        }
        return;
      }
      case "postgres_changes":
        if (message.topic === topic) notify("change");
        return;
      case "system":
        // `status: "error"` here = the subscription itself failed (e.g. a table is not in the realtime publication).
        if (message.topic === topic && message.payload?.status === "error") failAndRetry(60_000);
        return;
      case "phx_error":
      case "phx_close":
        if (message.topic === topic) failAndRetry();
        return;
      default:
    }
  }

  async function heartbeat(mine: number): Promise<void> {
    if (mine !== generation || !socket) return;
    if (heartbeatPending) {
      failAndRetry(); // the last heartbeat was never answered: the socket is dead
      return;
    }
    heartbeatPending = true;
    send({ topic: "phoenix", event: "heartbeat", payload: {} });
    // A refreshed session has a new token: hand it over so the channel stays authorised (the server drops an expired one).
    if (state !== "joined") return;
    try {
      const creds = await options.getCredentials();
      if (mine !== generation || !socket) return;
      if (isRemoteIdentity(creds) && creds.userId === options.userId && creds.accessToken !== tokenSent) {
        tokenSent = creds.accessToken;
        send({ topic, event: "access_token", payload: { access_token: creds.accessToken } });
      }
    } catch {
      // keep the current token; the server closes the channel when it expires and the reconnect fetches a fresh one
    }
  }

  const onVisibility = () => {
    if (stopped || !started) return;
    if (visible()) {
      if (!socket && !reconnectTimer) {
        attempts = 0;
        void connect();
      }
    } else {
      // A hidden page (a backgrounded iOS app) must not hold a socket the system will kill anyway.
      closeSocket();
      state = "closed";
    }
  };
  const onOnline = () => {
    if (stopped || !started || !visible() || socket) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    attempts = 0;
    void connect();
  };

  return {
    start() {
      if (started || stopped || !Socket || !url) return;
      started = true;
      doc?.addEventListener("visibilitychange", onVisibility);
      win?.addEventListener("online", onOnline);
      if (visible()) void connect();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      started = false;
      doc?.removeEventListener("visibilitychange", onVisibility);
      win?.removeEventListener("online", onOnline);
      if (burstTimer) clearTimeout(burstTimer);
      burstTimer = null;
      closeSocket();
      state = "closed";
    },
    state: () => state,
    joined: () => state === "joined",
  };
}
