import { afterEach, describe, expect, it } from "vitest";
import { bearerToken, clearAuthCache, verifySupabaseUser } from "../src/auth";
import { cleanImage, decodeBase64 } from "../src/image";
import { UsageLedger, UsageLimiter, memoryStorage } from "../src/limits";
import { logUsage } from "../src/http";
import { b64, jpegWithExif, pngWithText, webpWithExif } from "./support";

const text = (data: Uint8Array) => Buffer.from(data).toString("latin1");

describe("photo intake strips metadata", () => {
  it("removes EXIF (GPS, device) and comments from JPEG and keeps the image", () => {
    const result = cleanImage(b64(jpegWithExif()));
    if (typeof result === "string") throw new Error(result);
    expect(result).toMatchObject({ mime: "image/jpeg", width: 768, height: 576, strippedBlocks: 2 });
    expect(text(result.bytes)).not.toMatch(/Exif|GPS|iPhone|Shot at home/);
    expect(text(result.bytes)).toContain("JFIF");
    expect([...result.bytes.slice(-2)]).toEqual([0xff, 0xd9]);
  });

  it("removes PNG text and eXIf chunks", () => {
    const result = cleanImage(b64(pngWithText()));
    if (typeof result === "string") throw new Error(result);
    expect(result).toMatchObject({ mime: "image/png", width: 640, height: 480, strippedBlocks: 2 });
    expect(text(result.bytes)).not.toMatch(/Author|GPS/);
    expect(text(result.bytes)).toContain("IDAT");
  });

  it("removes WebP EXIF and XMP chunks and clears their header flags", () => {
    const result = cleanImage(b64(webpWithExif()));
    if (typeof result === "string") throw new Error(result);
    expect(result).toMatchObject({ mime: "image/webp", width: 768, height: 512, strippedBlocks: 2 });
    expect(text(result.bytes)).not.toMatch(/EXIF|XMP|GPS/);
    expect(result.bytes[20] & 0x0c).toBe(0);
    expect(new DataView(result.bytes.buffer, result.bytes.byteOffset).getUint32(4, true)).toBe(result.bytes.length - 8);
  });

  it("rejects non-images, full-size camera frames and junk base64", () => {
    expect(cleanImage(b64(new TextEncoder().encode("<svg onload=alert(1)>")))).toBe("unsupported_image");
    expect(cleanImage(b64(jpegWithExif(4032, 3024)))).toBe("too_large");
    expect(cleanImage("not base64!!")).toBe("unsupported_image");
    expect(decodeBase64(`data:image/jpeg;base64,${b64(jpegWithExif())}`)).not.toBeNull();
  });
});

describe("Supabase token verification", () => {
  afterEach(() => clearAuthCache());
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";
  const req = (token?: string) => new Request("https://gw.test/photo-log", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });

  it("requires a JWT-shaped bearer token", () => {
    expect(bearerToken(req())).toBeNull();
    expect(bearerToken(req("local-guest-session-token"))).toBeNull();
    expect(bearerToken(req(jwt))).toBe(jwt);
  });

  it("checks the token with Supabase Auth and caches only a hash for a minute", async () => {
    let calls = 0;
    const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      expect(String(input)).toBe("https://sb.test/auth/v1/user");
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${jwt}`);
      return Response.json({ id: "11111111-1111-4111-8111-111111111111" });
    };
    expect(await verifySupabaseUser(req(jwt), "https://sb.test", "anon", fetcher, 1000)).toMatchObject({ id: "11111111-1111-4111-8111-111111111111" });
    await verifySupabaseUser(req(jwt), "https://sb.test", "anon", fetcher, 30_000);
    expect(calls).toBe(1);
    await verifySupabaseUser(req(jwt), "https://sb.test", "anon", fetcher, 70_000);
    expect(calls).toBe(2);
  });

  it("rejects revoked, anonymous and malformed users", async () => {
    expect(await verifySupabaseUser(req(jwt), "https://sb.test", "anon", async () => new Response("{}", { status: 401 }))).toBeNull();
    clearAuthCache();
    expect(await verifySupabaseUser(req(jwt), "https://sb.test", "anon", async () => Response.json({ id: "11111111-1111-4111-8111-111111111111", is_anonymous: true }))).toBeNull();
    clearAuthCache();
    expect(await verifySupabaseUser(req(jwt), "https://sb.test", "anon", async () => Response.json({ id: "nope" }))).toBeNull();
  });
});

describe("daily caps, global spend and USDA budget", () => {
  it("caps each person per route per UTC day", async () => {
    let now = Date.parse("2026-12-19T10:00:00Z");
    const ledger = new UsageLedger(memoryStorage(), () => now);
    expect((await ledger.takeUser("photo", 2)).ok).toBe(true);
    expect((await ledger.takeUser("photo", 2)).ok).toBe(true);
    expect((await ledger.takeUser("photo", 2)).ok).toBe(false);
    expect((await ledger.takeUser("coach", 2)).ok).toBe(true);
    await ledger.releaseUser("photo", now);
    expect((await ledger.takeUser("photo", 2)).ok).toBe(true);
    now = Date.parse("2026-12-20T00:00:01Z");
    expect((await ledger.takeUser("photo", 2)).ok).toBe(true);
  });

  it("reserves and settles spend against the global cap", async () => {
    const ledger = new UsageLedger(memoryStorage(), () => Date.parse("2026-12-19T10:00:00Z"));
    expect(await ledger.reserveSpend(600, 1000)).toBe(true);
    expect(await ledger.reserveSpend(600, 1000)).toBe(false);
    await ledger.settleSpend(-400);
    expect(await ledger.spentMicros()).toBe(200);
    expect(await ledger.reserveSpend(600, 1000)).toBe(true);
  });

  it("keeps USDA calls under the hourly budget", async () => {
    let now = Date.parse("2026-12-19T10:00:00Z");
    const ledger = new UsageLedger(memoryStorage(), () => now);
    for (let i = 0; i < 3; i += 1) expect(await ledger.takeUsda(3)).toBe(true);
    expect(await ledger.takeUsda(3)).toBe(false);
    now += 3600_000;
    expect(await ledger.takeUsda(3)).toBe(true);
  });

  it("serves the ledger through the Durable Object fetch interface", async () => {
    const limiter = new UsageLimiter({ storage: memoryStorage() });
    const call = (op: string, body: unknown) => limiter.fetch(new Request(`https://limiter/${op}`, { method: "POST", body: JSON.stringify(body) }));
    expect(await (await call("take-user", { route: "type", cap: 1 })).json()).toMatchObject({ ok: true, takenAt: expect.any(Number) });
    expect(await (await call("take-user", { route: "type", cap: 1 })).json()).toMatchObject({ ok: false, window: "day", limit: 1 });
    expect((await call("explode", {})).status).toBe(404);
  });
});

describe("usage logging", () => {
  it("logs token counts and timings only", () => {
    const lines: string[] = [];
    logUsage({ route: "photo-log", provider: "gemini", model: "gemini-2.5-flash-lite", inputTokens: 512.4, outputTokens: 98, ms: 1200, status: "ok",
      ...({ caption: "cooked in butter", userId: "u1", image: "AAAA" } as object) } as Parameters<typeof logUsage>[0], (line) => lines.push(line));
    expect(JSON.parse(lines[0])).toEqual({ usage: { route: "photo-log", provider: "gemini", model: "gemini-2.5-flash-lite", inputTokens: 512, outputTokens: 98, ms: 1200, status: "ok" } });
  });
});
