// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AUTH_SESSION_KEY,
  claimFoundingPremium,
  fetchAuthUser,
  readStoredSession,
  savePaywallVariant,
  writeStoredSession,
  type AuthSession,
} from "../src/lib/supabaseAuth";
import {
  executeFoundingClaim,
  FOUNDING_OFFER_CLOSED_MESSAGE,
  hasPendingFoundingClaim,
  hydrateLocalPaywallFromAccount,
  OFFLINE_CLAIM_SAVED_MESSAGE,
  PREMIUM_PAYWALL_STORAGE_KEY,
  retryPendingFoundingClaim,
} from "../src/lib/premiumClaim";
import { OFFER_CLOSES_MS } from "../src/lib/premiumOffer";
import { AuthProvider, useAuth } from "../src/state/AuthContext";

function makeSession(overrides: Partial<AuthSession> = {}): AuthSession {
  return {
    accessToken: "tok-live-123",
    refreshToken: "ref-live-123",
    expiresAt: Date.now() + 3600_000,
    user: { id: "user-1", email: "fin@mike.app" },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("supabaseAuth metadata & claim API", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("extracts firstName, foundingPremiumClaimedAt, and paywallVariant from user_metadata and preserves them in storage", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: {
          full_name: "Finley Vance",
          founding_premium_claimed_at: "2026-12-07T10:00:00.000Z",
          paywall_variant: "claim",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchAuthUser("tok-live-123");
    expect(res.ok).toBe(true);
    expect(res.user).toEqual({
      id: "user-1",
      email: "fin@mike.app",
      firstName: "Finley",
      foundingPremiumClaimedAt: "2026-12-07T10:00:00.000Z",
      paywallVariant: "claim",
    });

    const session = makeSession({ user: res.user! });
    writeStoredSession(session);
    const restored = readStoredSession();
    expect(restored?.user).toEqual(res.user);
  });

  it("prefers first_name / given_name over full_name", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "user-2",
        email: "ada@mike.app",
        user_metadata: {
          given_name: "Ada",
          full_name: "Lovelace Ada",
          paywall_variant: "invalid",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchAuthUser("tok-live-123");
    expect(res.user?.firstName).toBe("Ada");
    expect(res.user?.paywallVariant).toBeUndefined();
  });

  it("treats a legacy account paywall variant as unset (parse accepts only subscribe/claim)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: { paywall_variant: "pass" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchAuthUser("tok-live-123");
    expect(res.user?.paywallVariant).toBeUndefined();
  });

  it("claimFoundingPremium sends PUT /auth/v1/user with Bearer token, payload, and updates stored session", async () => {
    writeStoredSession(makeSession());
    const claimedAt = "2026-12-07T18:00:00.000Z";
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: {
          first_name: "Fin",
          founding_premium_claimed_at: claimedAt,
          paywall_variant: "subscribe",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await claimFoundingPremium({
      accessToken: "tok-live-123",
      claimedAt,
      variant: "subscribe",
    });

    expect(result.ok).toBe(true);
    expect(result.claimedAt).toBe(claimedAt);
    expect(result.user?.foundingPremiumClaimedAt).toBe(claimedAt);
    expect(result.user?.paywallVariant).toBe("subscribe");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/auth/v1/user");
    expect(init.method).toBe("PUT");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-live-123");
    expect(JSON.parse(String(init.body))).toEqual({
      data: {
        founding_premium_claimed_at: claimedAt,
        paywall_variant: "subscribe",
      },
    });

    const stored = readStoredSession();
    expect(stored?.user.foundingPremiumClaimedAt).toBe(claimedAt);
    expect(stored?.user.paywallVariant).toBe("subscribe");
  });

  it("savePaywallVariant sends PUT /auth/v1/user with paywall_variant and updates stored session", async () => {
    writeStoredSession(makeSession());
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: { paywall_variant: "claim" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await savePaywallVariant("claim", "tok-live-123");
    expect(res).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/auth/v1/user");
    expect(init.method).toBe("PUT");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-live-123");
    expect(JSON.parse(String(init.body))).toEqual({ data: { paywall_variant: "claim" } });
    expect(readStoredSession()?.user.paywallVariant).toBe("claim");
  });
});

describe("premiumClaim offline-safe persistence & retry", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("preserves existing localStorage fields on successful claim and clears pendingClaimAt", async () => {
    localStorage.setItem(
      PREMIUM_PAYWALL_STORAGE_KEY,
      JSON.stringify({
        variant: "subscribe",
        firstShownAt: "2026-12-06T09:00:00.000Z",
        dismissedAt: "2026-12-06T09:05:00.000Z",
      }),
    );
    const fixedNow = new Date("2026-12-07T12:00:00.000Z");
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: {
          founding_premium_claimed_at: fixedNow.toISOString(),
          paywall_variant: "subscribe",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await executeFoundingClaim({
      accessToken: "tok-live-123",
      variant: "subscribe",
      now: () => fixedNow,
    });

    expect(res.status).toBe("claimed");
    expect(res.claimedAt).toBe(fixedNow.toISOString());
    expect(hasPendingFoundingClaim()).toBe(false);

    const saved = JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!);
    expect(saved).toEqual({
      variant: "subscribe",
      firstShownAt: "2026-12-06T09:00:00.000Z",
      dismissedAt: "2026-12-06T09:05:00.000Z",
      claimedAt: fixedNow.toISOString(),
      pendingClaimAt: null,
    });
  });

  it("refuses a new free founding claim from 9:00 PM Central on 2026-12-20, without calling the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await executeFoundingClaim({
      accessToken: "tok-live-123",
      variant: "claim",
      now: () => new Date("2026-12-21T03:00:00.000Z"), // 21:00 CST
    });
    expect(res).toEqual({ status: "closed", claimedAt: "", message: FOUNDING_OFFER_CLOSED_MESSAGE });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hasPendingFoundingClaim()).toBe(false);
    expect(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)).toBeNull();
  });

  it("still syncs a claim saved on the device before 9:00 PM Central, and keeps already-claimed members", async () => {
    const pendingAt = "2026-12-21T02:30:00.000Z"; // 20:30 CST, offline
    localStorage.setItem(PREMIUM_PAYWALL_STORAGE_KEY, JSON.stringify({ variant: "claim", claimedAt: pendingAt, pendingClaimAt: pendingAt }));
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ id: "user-1", email: "fin@mike.app", user_metadata: { founding_premium_claimed_at: pendingAt, paywall_variant: "claim" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const late = () => new Date("2026-12-21T05:00:00.000Z");
    const synced = await executeFoundingClaim({ accessToken: "tok-live-123", variant: "claim", now: late });
    expect(synced.status).toBe("claimed");
    expect(synced.claimedAt).toBe(pendingAt);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    localStorage.clear();
    const kept = await executeFoundingClaim({ accessToken: "tok-live-123", existingAccountClaimedAt: "2026-12-07T12:00:00.000Z", now: late });
    expect(kept.status).toBe("already_claimed");
  });

  it("persists pending claim locally on network failure, returns offline message, and retries cleanly", async () => {
    const fixedNow = new Date("2026-12-07T12:30:00.000Z");
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);

    const first = await executeFoundingClaim({
      accessToken: "tok-live-123",
      variant: "claim",
      now: () => fixedNow,
    });

    expect(first.status).toBe("pending");
    expect(first.message).toBe(OFFLINE_CLAIM_SAVED_MESSAGE);
    expect(hasPendingFoundingClaim()).toBe(true);

    const savedWhileOffline = JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!);
    expect(savedWhileOffline.claimedAt).toBe(fixedNow.toISOString());
    expect(savedWhileOffline.pendingClaimAt).toBe(fixedNow.toISOString());
    expect(savedWhileOffline.variant).toBe("claim");

    // Next launch online: retry succeeds and clears pendingClaimAt.
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: {
          founding_premium_claimed_at: fixedNow.toISOString(),
          paywall_variant: "claim",
        },
      }),
    );

    const retry = await retryPendingFoundingClaim({ accessToken: "tok-live-123" });
    expect(retry?.status).toBe("claimed");
    expect(retry?.claimedAt).toBe(fixedNow.toISOString());
    expect(hasPendingFoundingClaim()).toBe(false);
    expect(JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!).pendingClaimAt).toBeNull();
  });

  it("treats existingAccountClaimedAt as already_claimed without calling network", async () => {
    localStorage.setItem(
      PREMIUM_PAYWALL_STORAGE_KEY,
      JSON.stringify({ pendingClaimAt: "2026-12-07T11:00:00.000Z" }),
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await executeFoundingClaim({
      accessToken: "tok-live-123",
      existingAccountClaimedAt: "2026-12-05T08:00:00.000Z",
    });

    expect(res).toEqual({
      status: "already_claimed",
      claimedAt: "2026-12-05T08:00:00.000Z",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hasPendingFoundingClaim()).toBe(false);
  });

  it("re-assigns a stored legacy local variant once, preserving timestamps and pending claim", () => {
    localStorage.setItem(
      PREMIUM_PAYWALL_STORAGE_KEY,
      JSON.stringify({
        variant: "note",
        firstShownAt: "2026-12-06T09:00:00.000Z",
        dismissedAt: "2026-12-06T09:05:00.000Z",
        pendingClaimAt: "2026-12-07T11:00:00.000Z",
      }),
    );

    expect(hasPendingFoundingClaim()).toBe(true);
    const migrated = JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!);
    expect(["subscribe", "claim"]).toContain(migrated.variant);
    expect(migrated).toMatchObject({
      firstShownAt: "2026-12-06T09:00:00.000Z",
      dismissedAt: "2026-12-06T09:05:00.000Z",
      pendingClaimAt: "2026-12-07T11:00:00.000Z",
    });

    expect(hasPendingFoundingClaim()).toBe(true);
    expect(JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!).variant).toBe(
      migrated.variant,
    );
  });

  it("hydrateLocalPaywallFromAccount restores variant and claimedAt on a fresh device", () => {
    hydrateLocalPaywallFromAccount({
      id: "user-1",
      email: "fin@mike.app",
      paywallVariant: "claim",
      foundingPremiumClaimedAt: "2026-12-05T08:00:00.000Z",
    });

    const saved = JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!);
    expect(saved).toEqual({
      variant: "claim",
      claimedAt: "2026-12-05T08:00:00.000Z",
      pendingClaimAt: null,
    });
  });
});

async function waitFor(assertion: () => void, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      assertion();
      return;
    } catch (err) {
      if (Date.now() >= deadline) throw err;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }
}

function mountTree(element: ReturnType<typeof createElement>): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root: Root;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return () => {
    act(() => {
      root.unmount();
    });
    container.remove();
  };
}

describe("AuthContext integration", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("hydrates metadata from restored session and retries pending claim on launch", async () => {
    const pendingAt = "2026-12-07T14:00:00.000Z";
    localStorage.setItem(
      PREMIUM_PAYWALL_STORAGE_KEY,
      JSON.stringify({
        variant: "subscribe",
        claimedAt: pendingAt,
        pendingClaimAt: pendingAt,
      }),
    );
    writeStoredSession(makeSession());

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/v1/user") && init?.method === "PUT") {
        return jsonResponse({
          id: "user-1",
          email: "fin@mike.app",
          user_metadata: {
            first_name: "Fin",
            founding_premium_claimed_at: pendingAt,
            paywall_variant: "subscribe",
          },
        });
      }
      return jsonResponse({
        id: "user-1",
        email: "fin@mike.app",
        user_metadata: { first_name: "Fin" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    let authRef: ReturnType<typeof useAuth> | null = null;
    function Harness() {
      authRef = useAuth();
      return null;
    }

    const unmount = mountTree(createElement(AuthProvider, null, createElement(Harness)));

    try {
      await waitFor(() => {
        expect(authRef?.user?.foundingPremiumClaimedAt).toBe(pendingAt);
      });
      expect(hasPendingFoundingClaim()).toBe(false);
      expect(JSON.parse(localStorage.getItem(AUTH_SESSION_KEY)!).user.foundingPremiumClaimedAt).toBe(pendingAt);
    } finally {
      unmount();
    }
  });

  it("exposes savePaywallVariant and claimFoundingPremium on AuthContext", async () => {
    // The founding offer has since closed; claim while it was open.
    vi.useFakeTimers({ toFake: ["Date"], now: OFFER_CLOSES_MS - 86_400_000 });
    writeStoredSession(makeSession());
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/v1/user") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { data: Record<string, string> };
        return jsonResponse({
          id: "user-1",
          email: "fin@mike.app",
          user_metadata: body.data,
        });
      }
      return jsonResponse({ id: "user-1", email: "fin@mike.app" });
    });
    vi.stubGlobal("fetch", fetchMock);

    let authRef: ReturnType<typeof useAuth> | null = null;
    function Harness() {
      authRef = useAuth();
      return null;
    }

    const unmount = mountTree(createElement(AuthProvider, null, createElement(Harness)));
    try {
      await waitFor(() => expect(authRef?.status).toBe("authenticated"));

      await act(async () => {
        await authRef!.savePaywallVariant("claim");
      });
      expect(authRef!.user?.paywallVariant).toBe("claim");

      let claimRes: Awaited<ReturnType<NonNullable<typeof authRef>["claimFoundingPremium"]>> | null = null;
      await act(async () => {
        claimRes = await authRef!.claimFoundingPremium({ variant: "claim" });
      });
      expect(claimRes?.status).toBe("claimed");
      expect(authRef!.user?.foundingPremiumClaimedAt).toBe(claimRes?.claimedAt);
    } finally {
      vi.useRealTimers();
      unmount();
    }
  });
});
