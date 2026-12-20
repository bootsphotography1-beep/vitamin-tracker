import { afterEach, describe, expect, it, vi } from "vitest";
import { clampView, cropRect, DEFAULT_VIEW, FRAME_FRACTION, FRAME_SOURCE_EDGE, MAX_ZOOM, panView, photoPlacement, zoomView } from "../src/lib/plateFrame";
import { checkPhoto, framedUpload, type PhotoCapture } from "../src/lib/localMeal";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";

const landscape = { width: 1024, height: 768 };
const portrait = { width: 768, height: 1024 };

describe("plate frame geometry", () => {
  it("frames the centred square at 88% of the short edge by default", () => {
    expect(FRAME_FRACTION).toBe(0.88);
    expect(cropRect(DEFAULT_VIEW, landscape)).toEqual({ x: 174, y: 46, side: 675 });
    expect(cropRect(DEFAULT_VIEW, portrait)).toEqual({ x: 46, y: 174, side: 675 });
    expect(cropRect(DEFAULT_VIEW, { width: 500, height: 500 })).toEqual({ x: 30, y: 30, side: 440 });
  });

  it("zooms out until the frame takes the whole short edge, and no further", () => {
    const out = clampView({ zoom: 0.1, cx: 0.5, cy: 0.5 }, landscape);
    expect(out.zoom).toBe(FRAME_FRACTION);
    expect(cropRect(out, landscape)).toEqual({ x: 128, y: 0, side: 768 });
    expect(clampView({ zoom: 99, cx: 0.5, cy: 0.5 }, landscape).zoom).toBe(MAX_ZOOM);
  });

  it("never lets the frame leave the photo", () => {
    for (const view of [{ zoom: 1, cx: -3, cy: 9 }, { zoom: 2.5, cx: 1, cy: 0 }, { zoom: 0.9, cx: 0.99, cy: 0.01 }, { zoom: NaN, cx: NaN, cy: 0.5 }]) {
      for (const size of [landscape, portrait, { width: 4032, height: 3024 }, { width: 333, height: 1000 }]) {
        const rect = cropRect(view, size);
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.side).toBeLessThanOrEqual(size.width);
        expect(rect.y + rect.side).toBeLessThanOrEqual(size.height);
        expect(rect.side).toBeGreaterThan(0);
      }
    }
  });

  it("draws what it crops: the frame on screen and the crop rect cover the same photo pixels", () => {
    const stage = 358;
    const view = clampView({ zoom: 1.7, cx: 0.4, cy: 0.62 }, landscape);
    const place = photoPlacement(view, landscape, stage);
    const inset = (stage * (1 - FRAME_FRACTION)) / 2;
    // The frame's top-left corner on the stage, back in photo pixels.
    const photoX = (inset - place.left) / place.scale;
    const photoY = (inset - place.top) / place.scale;
    const rect = cropRect(view, landscape);
    expect(Math.abs(photoX - rect.x)).toBeLessThan(1.5);
    expect(Math.abs(photoY - rect.y)).toBeLessThan(1.5);
    expect(Math.abs((stage * FRAME_FRACTION) / place.scale - rect.side)).toBeLessThan(1.5);
  });

  it("moves the photo with the finger and zooms around the pinch point", () => {
    const stage = 300;
    const zoomed = clampView({ zoom: 2, cx: 0.5, cy: 0.5 }, landscape);
    // Dragging right shows more of the left side: the frame centre moves left.
    expect(panView(zoomed, 40, 0, landscape, stage).cx).toBeLessThan(0.5);
    expect(panView(zoomed, 0, -40, landscape, stage).cy).toBeGreaterThan(0.5);
    // The photo point under the pinch stays put.
    const before = photoPlacement(zoomed, landscape, stage);
    const after = zoomView(zoomed, 1.3, landscape, stage, 100, 120);
    const placed = photoPlacement(after, landscape, stage);
    expect((100 - placed.left) / placed.scale).toBeCloseTo((100 - before.left) / before.scale, 0);
    expect((120 - placed.top) / placed.scale).toBeCloseTo((120 - before.top) / before.scale, 0);
  });
});

describe("photo check upload", () => {
  const result = {
    status: "analyzed" as const, source: "library" as const, model: "Apple Vision", labels: [{ identifier: "banana", confidence: 0.96 }],
    subjectAreaRatio: 0.3, suggestedAnchorId: "palm" as const, suggestedFineTunePercent: 0, segmentationMethod: "default_frame" as const,
  };
  const photo: PhotoCapture = { preview: "data:image/jpeg;base64,cHJldmlldw==", upload: "data:image/jpeg;base64,dXBsb2Fk", result };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("asks the iPhone for a copy big enough to cut the frame from", () => {
    expect(FRAME_SOURCE_EDGE).toBe(1024);
  });

  it("sends the camera's own square as it is, but never a whole library photo", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(framedUpload({ ...photo, framed: true })).resolves.toBe(photo.upload);
    await expect(framedUpload(photo)).rejects.toThrow();
  });

  it("falls back to quick on-device matches instead of uploading an unframed photo", async () => {
    vi.stubEnv("VITE_LLM_GATEWAY_URL", "https://llm-gateway.test.invalid");
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
      accessToken: "header.payload.signature", refreshToken: "refresh", expiresAt: Date.now() + 3_600_000, user: { id: "user-1", email: "person@example.test" },
    }));
    vi.stubGlobal("createImageBitmap", undefined);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const review = await checkPhoto(photo, "");
    expect(fetch).not.toHaveBeenCalled();
    expect(review.notice).toBe("Couldn’t prepare that photo for the check. Here are quick matches instead.");
    expect(review.items[0].food.name.toLowerCase()).toContain("banana");
  });
});
