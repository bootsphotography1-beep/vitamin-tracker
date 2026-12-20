/** Photo intake: sniff the real format from its bytes, check its size and
 *  dimensions, and strip every metadata block (EXIF with GPS and device,
 *  XMP, IPTC, comments, PNG text chunks) before it leaves the Worker.
 *
 *  The app already resizes plates to ~768 px on the long edge and re-encodes
 *  them, which drops EXIF; this is the server-side guarantee. */

export type ImageMime = "image/jpeg" | "image/png" | "image/webp";

export interface CleanImage {
  mime: ImageMime;
  bytes: Uint8Array;
  width: number;
  height: number;
  strippedBlocks: number;
}

export const MAX_IMAGE_BYTES = 900_000;
/** The app sends ~768 px; allow headroom for older clients, never full camera frames. */
export const MAX_LONG_EDGE = 1600;

export function decodeBase64(data: string): Uint8Array | null {
  const clean = data.replace(/^data:image\/[a-z]+;base64,/i, "").replace(/\s+/g, "");
  if (!clean || clean.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function sniffMime(bytes: Uint8Array): ImageMime | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  return null;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/* ------------------------------- JPEG ---------------------------------- */

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function stripJpeg(bytes: Uint8Array): { bytes: Uint8Array; width: number; height: number; stripped: number } | null {
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let width = 0;
  let height = 0;
  let stripped = 0;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xda || marker === 0xd9) {
      parts.push(bytes.subarray(offset));
      return width && height ? { bytes: concat(parts), width, height, stripped } : null;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) return null;
    const segment = bytes.subarray(offset, offset + 2 + length);
    if (SOF.has(marker) && length >= 7) {
      height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      width = (bytes[offset + 7] << 8) | bytes[offset + 8];
    }
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !isApp && marker !== 0xfe
      || marker === 0xe0 // JFIF
      || marker === 0xee // Adobe colour transform
      || (marker === 0xe2 && ascii(bytes, offset + 4, 11) === "ICC_PROFILE");
    if (keep) parts.push(segment);
    else stripped += 1;
    offset += 2 + length;
  }
  return null;
}

/* -------------------------------- PNG ---------------------------------- */

const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function stripPng(bytes: Uint8Array): { bytes: Uint8Array; width: number; height: number; stripped: number } | null {
  if (bytes.length < 33 || ascii(bytes, 12, 4) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let stripped = 0;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = ascii(bytes, offset + 4, 4);
    const end = offset + 12 + length;
    if (end > bytes.length) return null;
    if (PNG_DROP.has(type)) stripped += 1;
    else parts.push(bytes.subarray(offset, end));
    offset = end;
    if (type === "IEND") break;
  }
  return { bytes: concat(parts), width, height, stripped };
}

/* -------------------------------- WebP --------------------------------- */

function stripWebp(bytes: Uint8Array): { bytes: Uint8Array; width: number; height: number; stripped: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Uint8Array[] = [];
  let offset = 12;
  let width = 0;
  let height = 0;
  let stripped = 0;
  let vp8xIndex = -1;
  while (offset + 8 <= bytes.length) {
    const type = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size % 2);
    if (offset + 8 + size > bytes.length) return null;
    const data = offset + 8;
    if (type === "VP8X" && size >= 10) {
      width = 1 + (bytes[data + 4] | (bytes[data + 5] << 8) | (bytes[data + 6] << 16));
      height = 1 + (bytes[data + 7] | (bytes[data + 8] << 8) | (bytes[data + 9] << 16));
    } else if (type === "VP8 " && size >= 10 && !width) {
      width = view.getUint16(data + 6, true) & 0x3fff;
      height = view.getUint16(data + 8, true) & 0x3fff;
    } else if (type === "VP8L" && size >= 5 && !width) {
      const b = view.getUint32(data + 1, true);
      width = (b & 0x3fff) + 1;
      height = ((b >> 14) & 0x3fff) + 1;
    }
    if (type === "EXIF" || type === "XMP ") {
      stripped += 1;
    } else {
      if (type === "VP8X") vp8xIndex = chunks.length;
      chunks.push(bytes.slice(offset, Math.min(end, bytes.length)));
    }
    offset = end;
  }
  if (vp8xIndex >= 0) {
    // Clear the EXIF (0x08) and XMP (0x04) flags now that those chunks are gone.
    chunks[vp8xIndex][8] &= ~0x0c;
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 12));
  new DataView(header.buffer).setUint32(4, body.length + 4, true);
  return width && height ? { bytes: concat([header, body]), width, height, stripped } : null;
}

export type ImageProblem = "unsupported_image" | "too_large";

export function cleanImage(base64: string): CleanImage | ImageProblem {
  if (base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64) return "too_large";
  const bytes = decodeBase64(base64);
  if (!bytes) return "unsupported_image";
  if (bytes.length > MAX_IMAGE_BYTES) return "too_large";
  const mime = sniffMime(bytes);
  if (!mime) return "unsupported_image";
  const result = mime === "image/jpeg" ? stripJpeg(bytes) : mime === "image/png" ? stripPng(bytes) : stripWebp(bytes);
  if (!result || !result.width || !result.height) return "unsupported_image";
  if (Math.max(result.width, result.height) > MAX_LONG_EDGE) return "too_large";
  return { mime, bytes: result.bytes, width: result.width, height: result.height, strippedBlocks: result.stripped };
}
