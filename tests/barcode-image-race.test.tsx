import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { BarcodeScan } from "../src/components/BarcodeScan";

const zxing = vi.hoisted(() => {
  const decodeFromImageUrl = vi.fn();
  class BrowserMultiFormatReader {
    decodeFromImageUrl = decodeFromImageUrl;
  }
  const BarcodeFormat = { EAN_8: 6, EAN_13: 7, UPC_A: 14, UPC_E: 15 };
  return { decodeFromImageUrl, BrowserMultiFormatReader, BarcodeFormat };
});

const seams = vi.hoisted(() => ({
  lookup: null as null | ((...args: any[]) => Promise<any>),
}));
const urls = vi.hoisted(() => ({ create: vi.fn(), revoke: vi.fn() }));

vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: zxing.BrowserMultiFormatReader,
  BarcodeFormat: zxing.BarcodeFormat,
}));
vi.mock("../src/lib/barcodeLookup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/barcodeLookup")>();
  return {
    ...actual,
    lookupBarcode: (...args: Parameters<typeof actual.lookupBarcode>) => seams.lookup!(...args),
    rememberBarcodeFood: () => true,
    warmBarcodeLookup: () => undefined,
  };
});
vi.mock("../src/lib/nativeBarcode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/nativeBarcode")>();
  return { ...actual, nativeBarcodePlugin: () => undefined };
});

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const barcode = (digits: string) => ({
  getText: () => digits,
  getBarcodeFormat: () => zxing.BarcodeFormat.UPC_A,
});
const food = (id: string) => ({ id, name: id }) as Food;
const NativeURL = URL;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let mounted = false;
let urlId = 0;
const callbacks = {
  onClose: vi.fn(),
  onSelect: vi.fn(),
  onCreate: vi.fn(),
  onCreateWithDraft: vi.fn(),
};

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); });
};

const mount = async () => {
  await act(async () => {
    root.render(createElement(BarcodeScan, { ...callbacks, desktop: true }));
  });
  mounted = true;
  await flush();
};

const unmount = () => {
  act(() => root.unmount());
  mounted = false;
};

const chooseImage = async (name: string) => {
  const input = host.querySelector<HTMLInputElement>('[data-testid="barcode-image-input"]')!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File(["image"], name, { type: "image/png" })],
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  await flush();
};

const click = async (label: string) => {
  const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.includes(label))!;
  await act(async () => { button.click(); });
  await flush();
};

const close = async () => {
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
  await act(async () => { button.click(); });
  await flush();
};

async function resolveDeferred<T>(request: Deferred<T>, value: T) {
  await act(async () => { request.resolve(value); await request.promise; });
  await flush();
}

async function rejectDeferred<T>(request: Deferred<T>) {
  await act(async () => {
    request.reject(new Error("No barcode"));
    await request.promise.catch(() => undefined);
  });
  await flush();
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mounted = false;
  urlId = 0;
  for (const callback of Object.values(callbacks)) callback.mockReset();
  seams.lookup = vi.fn(() => new Promise(() => undefined));
  zxing.decodeFromImageUrl.mockReset();
  urls.create.mockReset();
  urls.revoke.mockReset();
  urls.create.mockImplementation(() => `blob:race-${++urlId}`);
  vi.stubGlobal("URL", class extends NativeURL {
    static createObjectURL = urls.create;
    static revokeObjectURL = urls.revoke;
  });
  const proto = HTMLDialogElement.prototype as any;
  proto.showModal = proto.showModal ?? function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  proto.close = proto.close ?? function (this: HTMLDialogElement) { this.removeAttribute("open"); };
});

afterEach(() => {
  if (mounted) unmount();
  host.remove();
  seams.lookup = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("barcode image races", () => {
  it.each(["close", "unmount"] as const)("ignores an image decoded after %s and revokes its URL", async (mode) => {
    const decode = deferred<any>();
    zxing.decodeFromImageUrl.mockReturnValue(decode.promise);
    const lookup = vi.fn(() => new Promise(() => undefined));
    seams.lookup = lookup;
    await mount();
    await chooseImage("old.png");
    expect(zxing.decodeFromImageUrl).toHaveBeenCalledTimes(1);

    if (mode === "close") await close();
    else unmount();
    await resolveDeferred(decode, barcode("016000275287"));

    expect(lookup).not.toHaveBeenCalled();
    expect(callbacks.onSelect).not.toHaveBeenCalled();
    expect(urls.revoke).toHaveBeenCalledWith("blob:race-1");
  });

  it("keeps only the newest image when decodes finish out of order", async () => {
    const oldDecode = deferred<any>();
    const newDecode = deferred<any>();
    zxing.decodeFromImageUrl.mockReturnValueOnce(oldDecode.promise).mockReturnValueOnce(newDecode.promise);
    const lookups: Array<Deferred<any>> = [];
    const lookup = vi.fn(() => {
      const request = deferred<any>();
      lookups.push(request);
      return request.promise;
    });
    seams.lookup = lookup;
    await mount();
    await chooseImage("old.png");
    await chooseImage("new.png");
    expect(zxing.decodeFromImageUrl).toHaveBeenCalledTimes(2);

    await resolveDeferred(newDecode, barcode("099887766550"));
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0][0]).toBe("099887766550");
    await resolveDeferred(oldDecode, barcode("016000275287"));
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(callbacks.onSelect).not.toHaveBeenCalled();

    await resolveDeferred(lookups[0], { status: "match", foods: [food("new-food")] });
    expect(callbacks.onSelect).toHaveBeenCalledTimes(1);
    expect(callbacks.onSelect.mock.calls[0][0].id).toBe("new-food");
    expect(urls.revoke).toHaveBeenCalledTimes(2);
  });

  it.each(["resolve", "reject"] as const)("ignores an image settled after manual entry (%s)", async (outcome) => {
    const decode = deferred<any>();
    zxing.decodeFromImageUrl.mockReturnValue(decode.promise);
    const lookup = vi.fn(() => new Promise(() => undefined));
    seams.lookup = lookup;
    await mount();
    await chooseImage("old.png");
    await click("Type barcode");

    if (outcome === "resolve") await resolveDeferred(decode, barcode("016000275287"));
    else await rejectDeferred(decode);
    await click("Scan barcode");

    expect(lookup).not.toHaveBeenCalled();
    expect(callbacks.onSelect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(urls.revoke).toHaveBeenCalledWith("blob:race-1");
  });

  it("still shows a current image error and revokes its URL", async () => {
    const decode = deferred<any>();
    zxing.decodeFromImageUrl.mockReturnValue(decode.promise);
    await mount();
    await chooseImage("unreadable.png");
    await rejectDeferred(decode);

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t read a barcode");
    expect(urls.revoke).toHaveBeenCalledWith("blob:race-1");
  });
});
