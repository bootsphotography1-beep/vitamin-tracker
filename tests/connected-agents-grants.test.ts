import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import {
  AgentGrantError,
  agentMcpBaseUrl,
  getPendingWorkout,
  shareWorkout,
  describeLastUsed,
  formatAgentDate,
  listGrants,
  revokeGrant,
} from "../src/lib/agentGrants";

const BASE = "http://localhost:8787";
const USER = "11111111-1111-4111-8111-111111111111";
const TOKEN = "token-abc";

function seedSession(): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: TOKEN, refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: USER, email: "a@example.invalid" } }),
  );
}

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init ?? {}));
  vi.stubGlobal("fetch", fn);
  return fn;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function kindOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgentGrantError);
    return (error as AgentGrantError).kind;
  }
  throw new Error("expected the call to fail");
}

beforeEach(() => {
  vi.stubEnv("VITE_AGENT_MCP_URL", BASE);
  seedSession();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("agentMcpBaseUrl", () => {
  it("is the configured URL without a trailing slash", () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "https://mcp.example.test/");
    expect(agentMcpBaseUrl()).toBe("https://mcp.example.test");
  });

  it("is null when the variable is unset, blank, or not an http(s) URL, so the feature is hidden", () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "");
    expect(agentMcpBaseUrl()).toBeNull();
    vi.stubEnv("VITE_AGENT_MCP_URL", "mcp.example.test");
    expect(agentMcpBaseUrl()).toBeNull();
  });
});

describe("grant exchange", () => {
  it.each(["http://mcp.example.test", "https://a:b@mcp.example.test", "https://mcp.example.test/?token=x",
    "https://mcp.example.test/#x", "https://mcp.example.test/api"])("rejects unsafe configuration %s before authentication", async url => {
    vi.stubEnv("VITE_AGENT_MCP_URL", url);
    const fetchMock = mockFetch(() => json({}));
    expect(await kindOf(listGrants())).toBe("not-configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes the public URL, forbids redirects and reads legacy scopes", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "https://mcp.example.test/mcp/");
    const fetchMock = mockFetch(() => json({ grants: [{ id: "qa", client_name: "Example", scopes: "diary:read workout:write" }] }));
    expect((await listGrants())[0].scopes).toEqual(["diary:read", "workout:write"]);
    expect(fetchMock).toHaveBeenCalledWith("https://mcp.example.test/api/grants", expect.objectContaining({
      credentials: "omit", redirect: "error", cache: "no-store",
    }));
  });

  it("rejects malformed grant paths and malformed pending workouts", async () => {
    const fetchMock = mockFetch(() => json({ pending: { request_id: "x", text: "invalid" } }));
    expect(await kindOf(shareWorkout("../other", "test"))).toBe("server");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await kindOf(getPendingWorkout("qa"))).toBe("server");
  });
});

describe("listGrants", () => {
  it("asks the server for this person's grants with the session's access token", async () => {
    const fetchMock = mockFetch(() =>
      json({
        grants: [
          { id: "grant-1", clientName: "Claude", scopes: ["diary:write"], createdAt: "2026-12-01T10:00:00.000Z", lastUsedAt: "2026-12-08T12:00:00.000Z" },
          { id: "grant-2", clientName: "ChatGPT", scopes: [], createdAt: "2026-12-05T09:00:00.000Z", lastUsedAt: null },
        ],
      }),
    );

    const grants = await listGrants();

    expect(grants.map((g) => g.clientName)).toEqual(["Claude", "ChatGPT"]);
    expect(grants[0]).toEqual({
      id: "grant-1",
      clientName: "Claude",
      scopes: ["diary:write"],
      createdAt: "2026-12-01T10:00:00.000Z",
      lastUsedAt: "2026-12-08T12:00:00.000Z",
    });
    expect(grants[1].lastUsedAt).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/grants`);
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("returns an empty list when nothing is connected", async () => {
    mockFetch(() => json({ grants: [] }));
    await expect(listGrants()).resolves.toEqual([]);
  });

  it("skips rows the server sends without an id or a name", async () => {
    mockFetch(() => json({ grants: [{ id: "", clientName: "Nope" }, { id: "grant-3" }, { id: "grant-4", clientName: "Cursor" }] }));
    const grants = await listGrants();
    expect(grants.map((g) => g.id)).toEqual(["grant-4"]);
    expect(grants[0].scopes).toEqual([]);
  });

  it("is signed-out when there is no session, and never calls the server", async () => {
    window.localStorage.clear();
    const fetchMock = mockFetch(() => json({ grants: [] }));
    expect(await kindOf(listGrants())).toBe("signed-out");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is signed-out when the server refuses the token", async () => {
    mockFetch(() => json({ error: "unauthorized" }, 401));
    expect(await kindOf(listGrants())).toBe("signed-out");
  });

  it("is a server error on a 5xx or an unexpected body", async () => {
    mockFetch(() => json({ error: "boom" }, 500));
    expect(await kindOf(listGrants())).toBe("server");
    mockFetch(() => json({ unexpected: true }));
    expect(await kindOf(listGrants())).toBe("server");
  });

  it("is offline when the request cannot reach the server", async () => {
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(await kindOf(listGrants())).toBe("offline");
  });

  it("does nothing at all when VITE_AGENT_MCP_URL is not set", async () => {
    vi.stubEnv("VITE_AGENT_MCP_URL", "");
    const fetchMock = mockFetch(() => json({ grants: [] }));
    expect(await kindOf(listGrants())).toBe("not-configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("revokeGrant", () => {
  it("deletes the grant on the server with the access token and resolves on 204", async () => {
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    await expect(revokeGrant("grant-1")).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/grants/grant-1`);
    expect(init.method).toBe("DELETE");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("treats an already-gone grant (404) as disconnected", async () => {
    mockFetch(() => new Response(null, { status: 404 }));
    await expect(revokeGrant("grant-1")).resolves.toBeUndefined();
  });

  it("reports a server error, a refused token, and no connection as distinct kinds", async () => {
    mockFetch(() => json({ error: "boom" }, 500));
    expect(await kindOf(revokeGrant("grant-1"))).toBe("server");
    mockFetch(() => json({ error: "nope" }, 403));
    expect(await kindOf(revokeGrant("grant-1"))).toBe("signed-out");
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(await kindOf(revokeGrant("grant-1"))).toBe("offline");
  });
});

describe("date labels", () => {
  const now = Date.parse("2026-12-08T14:00:00.000Z");
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();

  it("says how long ago an agent was last used", () => {
    expect(describeLastUsed(hoursAgo(2), now)).toBe("last used 2 h ago");
    expect(describeLastUsed(new Date(now - 30_000).toISOString(), now)).toBe("last used just now");
    expect(describeLastUsed(new Date(now - 20 * 60_000).toISOString(), now)).toBe("last used 20 min ago");
    expect(describeLastUsed(hoursAgo(72), now)).toBe("last used 3 d ago");
    expect(describeLastUsed(hoursAgo(24 * 400), now)).toMatch(/^last used [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    expect(describeLastUsed(null, now)).toBe("never used");
  });

  it("drops the year for this year and keeps it for an earlier one", () => {
    expect(formatAgentDate("2026-12-01T12:00:00.000Z", now)).toMatch(/Dec 1$/);
    expect(formatAgentDate("2025-12-01T12:00:00.000Z", now)).toMatch(/2025$/);
  });
});
