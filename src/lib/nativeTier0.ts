/**
 * Mike — TypeScript bridge to the iOS app-local `MikeTier0` Capacitor plugin
 * (`native/ios/App/App/MikeTier0Plugin.swift`). Tier 0 runs on the iPhone
 * and costs nothing: nutrition-label text recognition and Apple Foundation
 * Models phrase parsing. Barcode scanning stays in `MikeBarcode`.
 *
 * Returns `undefined` cleanly on the web and on older iOS builds without the
 * plugin, so every caller falls through to the next tier.
 */

export interface Tier0Availability {
  barcodeScanner: boolean;
  textRecognition: boolean;
  foundationModels: boolean;
  foundationModelsReason: string;
}

export type LabelReadResult =
  | { status: "read"; lines: string[] }
  | { status: "cancelled" | "permission_denied" | "camera_unavailable" }
  | { status: "error"; message?: string };

export interface Tier0PhraseItem { name: string; quantity: number; unit: string; grams: number }

export type PhraseParseResult =
  | { status: "parsed"; items: Tier0PhraseItem[] }
  | { status: "unavailable"; reason?: string }
  | { status: "error"; message?: string };

export interface NativeTier0Plugin {
  availability(): Promise<Tier0Availability>;
  readNutritionLabel(options: { source: "camera" | "library" }): Promise<LabelReadResult>;
  parseFoodPhrase(options: { text: string }): Promise<PhraseParseResult>;
}

type NativeWindow = Window & {
  Capacitor?: { getPlatform?: () => string; Plugins?: { MikeTier0?: NativeTier0Plugin } };
};

export function nativeTier0Plugin(): NativeTier0Plugin | undefined {
  if (typeof window === "undefined") return undefined;
  const capacitor = (window as NativeWindow).Capacitor;
  return capacitor?.getPlatform?.() === "ios" ? capacitor.Plugins?.MikeTier0 : undefined;
}

/** Foods from Apple's on-device model, or null to try the next tier. */
export async function parsePhraseOnDevice(text: string): Promise<Tier0PhraseItem[] | null> {
  const plugin = nativeTier0Plugin();
  if (!plugin) return null;
  const result = await plugin.parseFoodPhrase({ text }).catch(() => null);
  if (!result || result.status !== "parsed") return null;
  const items = result.items.filter((item) =>
    typeof item?.name === "string" && item.name.trim() && Number.isFinite(item.grams) && item.grams > 0 && item.grams <= 3000);
  return items.length ? items : null;
}

/* ----------------------------- Label parsing ----------------------------- */

export interface ParsedLabel {
  /** Serving size in grams (or ml read as grams), when printed. */
  servingGrams?: number;
  /** Values per serving as printed on the label. */
  perServing: { kcal?: number; protein_g?: number; carbs_g?: number; fat_g?: number; fiber_g?: number; sugar_g?: number; sodium_mg?: number };
  /** Per-100 g values, derived only when the serving size is known. */
  per100g?: { kcal?: number; protein_g?: number; carbs_g?: number; fat_g?: number };
}

const NUM = "(\\d+(?:[.,]\\d+)?)";

function read(text: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(text);
  if (!match) return undefined;
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Parse recognized label lines (US Nutrition Facts or EU per-100 g tables)
 * with plain regex. Unknown values stay undefined, never 0.
 */
export function parseNutritionLabel(lines: readonly string[]): ParsedLabel | null {
  const text = lines.join("\n").replace(/[Oo](?=\d)/g, "0").replace(/\s+/g, " ");
  const servingGrams = read(text, new RegExp(`serving size[^\\d(]*(?:\\([^)]*?)?${NUM}\\s*(?:g|ml)\\b`, "i"))
    ?? read(text, new RegExp(`\\(${NUM}\\s*(?:g|ml)\\)`, "i"));
  const perServing: ParsedLabel["perServing"] = {
    kcal: read(text, new RegExp(`calories\\s*${NUM}`, "i")) ?? read(text, new RegExp(`${NUM}\\s*kcal\\b`, "i")),
    fat_g: read(text, new RegExp(`total fat\\s*${NUM}\\s*g`, "i")) ?? read(text, new RegExp(`\\bfat\\s*${NUM}\\s*g`, "i")),
    carbs_g: read(text, new RegExp(`total carb(?:ohydrate)?s?\\.?\\s*${NUM}\\s*g`, "i")) ?? read(text, new RegExp(`carbohydrates?\\s*${NUM}\\s*g`, "i")),
    protein_g: read(text, new RegExp(`protein\\s*${NUM}\\s*g`, "i")),
    fiber_g: read(text, new RegExp(`(?:dietary )?fib(?:er|re)\\s*${NUM}\\s*g`, "i")),
    sugar_g: read(text, new RegExp(`(?:total )?sugars?\\s*${NUM}\\s*g`, "i")),
    sodium_mg: read(text, new RegExp(`sodium\\s*${NUM}\\s*mg`, "i")),
  };
  for (const key of Object.keys(perServing) as Array<keyof ParsedLabel["perServing"]>) {
    if (perServing[key] === undefined) delete perServing[key];
  }
  if (perServing.kcal === undefined && perServing.protein_g === undefined && perServing.fat_g === undefined) return null;
  // Reject impossible readings (an OCR'd "1O0" as 100 g fat in a 30 g serving).
  const grams = (perServing.fat_g ?? 0) + (perServing.carbs_g ?? 0) + (perServing.protein_g ?? 0);
  if (servingGrams && grams > servingGrams * 1.05) return null;
  const label: ParsedLabel = { perServing, ...(servingGrams ? { servingGrams } : {}) };
  if (servingGrams && servingGrams > 0) {
    const scale = (value?: number) => (value === undefined ? undefined : Math.round((value * 1000) / servingGrams) / 10);
    label.per100g = {
      kcal: scale(perServing.kcal),
      protein_g: scale(perServing.protein_g),
      carbs_g: scale(perServing.carbs_g),
      fat_g: scale(perServing.fat_g),
    };
  }
  return label;
}
