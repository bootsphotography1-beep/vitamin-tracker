/** Test helpers: tiny synthetic images with metadata, and a scripted fetch. */

const enc = new TextEncoder();

function bytes(...parts: Array<number[] | Uint8Array | string>): Uint8Array {
  const arrays = parts.map((p) => (typeof p === "string" ? enc.encode(p) : p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) { out.set(a, o); o += a.length; }
  return out;
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  const length = payload.length + 2;
  return bytes([0xff, marker, length >> 8, length & 0xff], payload);
}

/** A structurally valid JPEG header with JFIF, an EXIF block carrying GPS text, a comment, and SOF0 dimensions. */
export function jpegWithExif(width = 768, height = 576): Uint8Array {
  return bytes(
    [0xff, 0xd8],
    segment(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0])),
    segment(0xe1, bytes("Exif\0\0", "GPSLatitude 37.7749 iPhone 17 Pro")),
    segment(0xfe, bytes("Shot at home")),
    segment(0xc0, bytes([8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0])),
    segment(0xda, bytes([1, 1, 0, 0, 0x3f, 0])),
    [0x12, 0x34, 0x56, 0xff, 0xd9],
  );
}

function crcless(type: string, data: Uint8Array): Uint8Array {
  const len = data.length;
  return bytes([len >>> 24, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff], type, data, [0, 0, 0, 0]);
}

export function pngWithText(width = 640, height = 480): Uint8Array {
  const ihdr = bytes([0, 0, width >> 8, width & 0xff, 0, 0, height >> 8, height & 0xff, 8, 2, 0, 0, 0]);
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], crcless("IHDR", ihdr), crcless("tEXt", bytes("Author\0Fin")),
    crcless("eXIf", bytes("GPS")), crcless("IDAT", bytes([1, 2, 3])), crcless("IEND", new Uint8Array()));
}

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const len = data.length;
  return bytes(type, [len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, len >>> 24], data, len % 2 ? [0] : []);
}

export function webpWithExif(width = 768, height = 512): Uint8Array {
  const w = width - 1;
  const h = height - 1;
  const vp8x = bytes([0x0c, 0, 0, 0, w & 0xff, (w >> 8) & 0xff, w >> 16, h & 0xff, (h >> 8) & 0xff, h >> 16]);
  const body = bytes("WEBP", riffChunk("VP8X", vp8x), riffChunk("VP8 ", new Uint8Array(10)), riffChunk("EXIF", bytes("GPS 1 2")), riffChunk("XMP ", bytes("<x/>")));
  const size = body.length;
  return bytes("RIFF", [size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24], body);
}

export function b64(data: Uint8Array): string {
  return Buffer.from(data).toString("base64");
}

export type Handler = (url: URL, init: RequestInit & { bodyText: string }) => Response | Promise<Response>;

export interface ScriptedFetch {
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  calls: Array<{ url: string; method: string; body: string }>;
}

/** Route outgoing requests by host + path prefix; unmatched requests fail the test loudly. */
export function scriptedFetch(routes: Array<[RegExp, Handler]>): ScriptedFetch {
  const calls: ScriptedFetch["calls"] = [];
  return {
    calls,
    fetch: async (input, init = {}) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const bodyText = typeof init.body === "string" ? init.body : "";
      calls.push({ url: url.href, method: init.method ?? "GET", body: bodyText });
      for (const [pattern, handler] of routes) {
        if (pattern.test(url.href)) return handler(url, { ...init, bodyText });
      }
      // Photo logging asks for the caller's Mike Pro row. Pro unless a test scripts its own answer.
      if (url.pathname === "/rest/v1/user_entitlements") return Response.json([{ status: "active", source: "grandfathered", expires_at: null }]);
      throw new Error(`Unexpected fetch ${url.href}`);
    },
  };
}

export function sse(events: unknown[]): Response {
  const text = events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join("");
  return new Response(text, { headers: { "content-type": "text/event-stream" } });
}
