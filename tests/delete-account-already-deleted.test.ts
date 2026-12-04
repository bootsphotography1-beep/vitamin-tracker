// @vitest-environment node
import { describe, expect, it } from "vitest";
import { handleRequest } from "../supabase/functions/delete-account/index.ts";
import { APPLE_REASON_MESSAGES } from "../supabase/functions/delete-account/apple.ts";

/* M2-R5-DB · a retry after the account is already deleted (GoTrue 403 user_not_found). The server must answer
 * already_deleted, must not claim "no Apple identity" (its identities are unreadable), must not call Apple and must
 * not echo the code. The first-attempt behaviour (a live account) is covered by delete-account-final.test.tsx. */

const SUPABASE = "https://project.example.supabase.co";
const TOKEN = "header.payload.signature";
const CODE = "already-deleted-single-use-code-VALUE";

function fakeEdge(options: { gone: boolean }) {
  const calls: Array<{ url: string; method: string }> = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });
    if (url.startsWith("https://appleid.apple.com")) return new Response("{}", { status: 200 });
    const path = new URL(url).pathname;
    if (path === "/auth/v1/user") {
      return options.gone
        ? new Response(JSON.stringify({ error_code: "user_not_found", msg: "User not found" }), { status: 403 })
        : new Response("{}", { status: 500 });
    }
    return new Response(null, { status: 200 });
  };
  return { calls, fetchImpl };
}

async function retry(fetchImpl: typeof fetch, body: unknown) {
  const request = new Request(`${SUPABASE}/functions/v1/delete-account`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const res = await handleRequest(request, {
    env: {
      SUPABASE_URL: SUPABASE,
      SUPABASE_ANON_KEY: "anon-public-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-value",
      APPLE_TEAM_ID: "TEAMID1234",
      APPLE_KEY_ID: "KEYID12345",
      APPLE_CLIENT_ID: "app.example.test",
      APPLE_PRIVATE_KEY: "not-a-real-key",
    },
    fetch: fetchImpl,
    log: () => {},
  });
  return { status: res.status, text: await res.text() };
}

describe("delete-account · a retry after the account is already deleted (M2-R5-DB)", () => {
  it("answers already_deleted with reason account_already_deleted, not no_apple_identity", async () => {
    const edge = fakeEdge({ gone: true });
    const { status, text } = await retry(edge.fetchImpl, { apple_authorization_code: CODE });
    expect(status).toBe(200);
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, status: "already_deleted", apple_revoked: false, apple_reason: "account_already_deleted" });
    expect(body.apple_reason).not.toBe("no_apple_identity");
    expect(String(body.apple_message)).toBe(APPLE_REASON_MESSAGES.account_already_deleted);
    expect(String(body.apple_message)).not.toMatch(/isn’t linked to Apple/);
  });

  it("never calls Apple and never echoes the code, with or without a code", async () => {
    for (const body of [{ apple_authorization_code: CODE }, undefined]) {
      const edge = fakeEdge({ gone: true });
      const out = await retry(edge.fetchImpl, body);
      expect(edge.calls.filter((c) => c.url.startsWith("https://appleid.apple.com"))).toEqual([]);
      expect(out.text).not.toContain(CODE);
    }
  });

  it("without a code the reason is still account_already_deleted (it is the account state that decides, not the body)", async () => {
    const edge = fakeEdge({ gone: true });
    const { text } = await retry(edge.fetchImpl, undefined);
    expect(JSON.parse(text)).toMatchObject({ status: "already_deleted", apple_reason: "account_already_deleted" });
  });

  it("the wording is honest: it says the account was deleted and does not say whether it was ever linked to Apple", () => {
    expect(APPLE_REASON_MESSAGES.account_already_deleted).toMatch(/already deleted/);
    expect(APPLE_REASON_MESSAGES.account_already_deleted).not.toMatch(/linked|isn’t|not linked/);
  });
});
