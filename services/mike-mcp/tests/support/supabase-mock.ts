/**
 * An in-memory stand-in for Supabase (Auth + PostgREST) that enforces what the real schema enforces for the tables we touch:
 * owner-scoped RLS, unique (owner, client_entry_id), unique (owner, local_date), CHECK constraints, the diary_entries
 * food-ref trigger, and rotating refresh tokens. If a row this service writes would be rejected by the real database,
 * it is rejected here too.
 */
export interface MockUser {
  id: string;
  email: string;
}

type Row = Record<string, unknown>;

export class SupabaseMock {
  tables: Record<string, Row[]> = { diary_days: [], diary_entries: [], custom_foods: [], account_documents: [], workout_sync: [], workout_items: [], active_workouts: [] };
  users: MockUser[] = [];
  /** access token -> user id */
  accessTokens = new Map<string, string>();
  /** live refresh token -> user id (rotated on use) */
  refreshTokens = new Map<string, string>();
  requests: { method: string; path: string; auth: string | null }[] = [];
  otpCodes = new Map<string, string>();
  pkce = new Map<string, MockUser>();
  private counter = 0;

  addUser(email: string): MockUser {
    const u = { id: crypto.randomUUID(), email };
    this.users.push(u);
    return u;
  }

  session(user: MockUser) {
    const access = `at-${++this.counter}-${user.id}`;
    const refresh = `rt-${++this.counter}-${user.id}`;
    this.accessTokens.set(access, user.id);
    this.refreshTokens.set(refresh, user.id);
    return { access_token: access, refresh_token: refresh, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user.id, email: user.email } };
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (!url.host.startsWith("supabase.test")) throw new Error(`unexpected outbound fetch to ${url.host}`);
    this.requests.push({ method: req.method, path: url.pathname, auth: req.headers.get("authorization") });
    if (!req.headers.get("apikey")) return json({ message: "no apikey" }, 401);
    if (url.pathname.startsWith("/auth/v1/")) return this.auth(req, url);
    if (url.pathname.startsWith("/rest/v1/")) return this.rest(req, url);
    return json({}, 404);
  };

  /* ---------------------------------------------------------------- auth */
  private async auth(req: Request, url: URL): Promise<Response> {
    const p = url.pathname.replace("/auth/v1/", "");
    if (p === "user") {
      const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
      const id = this.accessTokens.get(token);
      const user = this.users.find((u) => u.id === id);
      return user ? json({ id: user.id, email: user.email }, 200) : json({ error_code: "bad_jwt" }, 401);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, string>;
    if (p === "token" && url.searchParams.get("grant_type") === "refresh_token") {
      const id = this.refreshTokens.get(body.refresh_token);
      const user = this.users.find((u) => u.id === id);
      if (!user) return json({ error_code: "refresh_token_not_found" }, 400);
      this.refreshTokens.delete(body.refresh_token); // ROTATION: the old one is dead
      return json(this.session(user), 200);
    }
    if (p === "token" && url.searchParams.get("grant_type") === "pkce") {
      const user = this.pkce.get(`${body.auth_code}:${body.code_verifier}`);
      return user ? json(this.session(user), 200) : json({ error_code: "flow_state_not_found" }, 400);
    }
    if (p === "otp") {
      const user = this.users.find((u) => u.email === body.email);
      if (!user) return json({ error_code: "otp_disabled" }, 422);
      this.otpCodes.set(user.email, "123456");
      return json({}, 200);
    }
    if (p === "verify") {
      const user = this.users.find((u) => u.email === body.email);
      if (user && this.otpCodes.get(user.email) === body.token) return json(this.session(user), 200);
      return json({ error_code: "otp_expired" }, 403);
    }
    return json({}, 404);
  }

  /* ---------------------------------------------------------------- rest */
  private async rest(req: Request, url: URL): Promise<Response> {
    const table = url.pathname.replace("/rest/v1/", "");
    const rows = this.tables[table];
    if (!rows) return json({ code: "42P01" }, 404);
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
    const uid = this.accessTokens.get(token);
    if (!uid) return json({ code: "PGRST301", message: "JWT expired" }, 401);
    const ownerCol = "owner_id";

    const matches = (row: Row) =>
      row[ownerCol] === uid && // RLS: select/update only your own rows
      [...url.searchParams.entries()].every(([k, v]) => {
        if (["select", "order", "limit", "offset"].includes(k)) return true;
        if (k === "and") return v.slice(1, -1).split(",").every((part) => {
          const [, col, op, value] = /^(\w+)\.(gte|lte)\.(.+)$/.exec(part)!;
          return row[col] != null && (op === "gte" ? String(row[col]) >= value : String(row[col]) <= value);
        });
        if (v === "is.null") return row[k] == null;
        if (v.startsWith("in.(")) return v.slice(4, -1).split(",").map((x) => x.replace(/^"|"$/g, "")).includes(String(row[k]));
        if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
        if (v.startsWith("like.")) return typeof row[k] === "string" && (row[k] as string).startsWith(v.slice(5).replace(/\*$/, ""));
        throw new Error(`mock does not support filter ${k}=${v}`);
      });

    if (req.method === "GET") {
      let out = rows.filter(matches);
      const order = url.searchParams.get("order");
      if (order) {
        const specs = order.split(",").map((s) => s.split("."));
        out = [...out].sort((a, b) => {
          for (const [col, dir] of specs) {
            const av = String(a[col]);
            const bv = String(b[col]);
            if (av !== bv) return (av < bv ? -1 : 1) * (dir === "desc" ? -1 : 1);
          }
          return 0;
        });
      }
      const limit = Math.min(1000, Number(url.searchParams.get("limit") ?? 1000)); // max_rows
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return json(out.slice(offset, offset + limit).map((r) => structuredClone(r)), 200);
    }

    if (req.method === "POST") {
      const body = (await req.json()) as Row | Row[];
      const batch = Array.isArray(body) ? body : [body];
      const staged: Row[] = [];
      for (const raw of batch) {
        const row: Row = { id: crypto.randomUUID(), ...structuredClone(raw) };
        if (row[ownerCol] !== uid) return json({ code: "42501", message: "RLS" }, 403);
        const bad = this.violation(table, row, [...rows, ...staged]);
        if (bad) return json({ code: bad.code, message: bad.message }, bad.code === "23505" ? 409 : 400);
        staged.push(row);
      }
      rows.push(...staged);
      return req.headers.get("prefer")?.includes("return=representation") ? json(staged, 201) : new Response(null, { status: 201 });
    }

    if (req.method === "PATCH") {
      const patch = (await req.json()) as Row;
      const hit = rows.filter(matches);
      for (const row of hit) {
        if (table === "diary_entries") {
          for (const frozen of ["owner_id", "diary_day_id", "client_entry_id", "food_ref_type", "food_ref_id", "food_name", "food_qualifier", "food_source", "fdc_id", "catalogue_version", "per_100g_snapshot", "servings_snapshot"]) {
            if (frozen in patch && JSON.stringify(patch[frozen]) !== JSON.stringify(row[frozen])) return json({ code: "42501", message: "immutable snapshot" }, 403);
          }
        }
        Object.assign(row, patch);
      }
      return req.headers.get("prefer")?.includes("return=representation") ? json(hit.map((r) => structuredClone(r)), 200) : new Response(null, { status: 204 });
    }
    return json({}, 405);
  }

  /** CHECK constraints, uniques and the 202611150004 food-ref trigger. */
  private violation(table: string, row: Row, existing: Row[]): { code: string; message: string } | null {
    const dup = (cols: string[]) => existing.some((r) => cols.every((c) => r[c] === row[c]));
    if (table === "diary_days") {
      if (dup(["owner_id", "local_date"])) return { code: "23505", message: "unique (owner_id, local_date)" };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.local_date)) || !row.timezone) return { code: "23502", message: "bad day" };
    }
    if (table === "custom_foods") {
      if (row.client_entry_id != null && dup(["owner_id", "client_entry_id"])) return { code: "23505", message: "unique" };
      if (!(Number(row.serving_grams) > 0) || !row.serving_label || !row.name) return { code: "23514", message: "custom_foods check" };
    }
    if (table === "diary_entries") {
      if (dup(["owner_id", "client_entry_id"])) return { code: "23505", message: "unique (owner_id, client_entry_id)" };
      if (!["catalogue", "custom"].includes(String(row.food_ref_type))) return { code: "23514", message: "food_ref_type" };
      if (!["usda", "label"].includes(String(row.food_source))) return { code: "23514", message: "food_source" };
      if (!["breakfast", "lunch", "dinner", "snacks"].includes(String(row.meal))) return { code: "23514", message: "meal" };
      if (!(Number(row.grams) > 0)) return { code: "23514", message: "grams" };
      if (row.food_name == null || row.per_100g_snapshot == null || row.client_entry_id == null || row.added_at == null) return { code: "23502", message: "not null" };
      const day = this.tables.diary_days.find((d) => d.id === row.diary_day_id && d.owner_id === row.owner_id);
      if (!day) return { code: "23503", message: "owner/day fk" };
      if (row.food_ref_type === "custom") {
        const cf = this.tables.custom_foods.find((c) => c.id === row.food_ref_id && c.owner_id === row.owner_id);
        if (!cf) return { code: "23503", message: "custom food not owned by entry owner" };
      }
    }
    return null;
  }
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}
