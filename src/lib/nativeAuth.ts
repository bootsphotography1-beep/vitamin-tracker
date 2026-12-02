/**
 * Native iOS authentication bridge + Web Crypto helpers (Apple Sign-In & PKCE).
 *
 * Reached through the Capacitor global injected by the native shell
 * (`window.Capacitor.Plugins.MikeAuth`), with no root `@capacitor/core`
 * dependency so web builds stay clean.
 */

export const MIKE_AUTH_PLUGIN_NAME = "MikeAuth";
export const NATIVE_OAUTH_CALLBACK_SCHEME = "mike";
export const NATIVE_OAUTH_REDIRECT_URL = "mike://auth-callback";

export type AppleSignInResult =
  | { canceled: true }
  | {
      canceled?: false;
      identityToken: string;
      authorizationCode: string;
      user: string;
      email?: string;
      givenName?: string;
      familyName?: string;
    };

export type WebAuthResult =
  | { canceled: true }
  | {
      canceled?: false;
      callbackUrl: string;
    };

export interface MikeAuthPlugin {
  signInWithApple(options: { nonce: string }): Promise<AppleSignInResult>;
  startWebAuth(options: { url: string; callbackScheme: string }): Promise<WebAuthResult>;
}

interface CapacitorGlobal {
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
}

function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { Capacitor?: CapacitorGlobal };
  return w.Capacitor ?? null;
}

/** True only inside the native iOS Capacitor shell. */
export function isNativeIOS(): boolean {
  const cap = capacitorGlobal();
  if (!cap || typeof cap.getPlatform !== "function") return false;
  try {
    return cap.getPlatform() === "ios";
  } catch {
    return false;
  }
}

/** Typed `MikeAuth` plugin handle on native iOS, or null on web/Android. */
export function nativeAuthPlugin(): MikeAuthPlugin | null {
  if (!isNativeIOS()) return null;
  const candidate = capacitorGlobal()?.Plugins?.[MIKE_AUTH_PLUGIN_NAME];
  if (!candidate || typeof candidate !== "object") return null;
  return candidate as MikeAuthPlugin;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function utf8Bytes(value: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(value);
  const out: number[] = [];
  for (let i = 0; i < value.length; i++) {
    let cp = value.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/** Pure-JS SHA-256 digest fallback when WebCrypto subtle is unavailable. */
function pureJsSha256Bytes(bytes: Uint8Array): Uint8Array {
  const bitLength = bytes.length * 8;
  const paddedLength = (bytes.length + 9 + 63) & ~63;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < words.length; i++) outView.setUint32(i * 4, words[i]);
  return out;
}

async function sha256Digest(text: string): Promise<Uint8Array> {
  const bytes = utf8Bytes(text);
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === "function") {
    try {
      const input = new Uint8Array(bytes.byteLength);
      input.set(bytes);
      return new Uint8Array(await subtle.digest("SHA-256", input));
    } catch {
      // Custom capacitor:// schemes on older WebKit may restrict crypto.subtle.
    }
  }
  return pureJsSha256Bytes(bytes);
}

/** 32 cryptographically random bytes encoded as 64 lowercase hex characters. */
export function randomNonce(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/** Lowercase hex SHA-256 digest using Web Crypto `crypto.subtle`. */
export async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(await sha256Digest(text));
}

/** RFC 7636 PKCE code verifier (64 unreserved characters in `[A-Za-z0-9-_]`). */
export function createCodeVerifier(): string {
  const bytes = new Uint8Array(48);
  globalThis.crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/** RFC 7636 `S256` code challenge (base64url SHA-256 without `=` padding). */
export async function codeChallengeS256(verifier: string): Promise<string> {
  return base64UrlEncode(await sha256Digest(verifier));
}
