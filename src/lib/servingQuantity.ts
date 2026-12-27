/** Keep the whole number separate before expanding e.g. 1½ to 1 1/2. */
export function normalizeFractions(text: string): string {
  return text.replace(/[¼½¾⅓⅔⅛⅜⅝⅞]/g, (glyph, i) =>
    (i && /\d/.test(text[i - 1]) ? " " : "") + glyph.normalize("NFKC"))
    .replace(/(\d)\s*[/⁄∕|]\s*(?=\d)/g, "$1/")
    .replace(/(\d)-(?=\d+\/\d+)/g, "$1 ");
}

export function servingQuantity(raw: string): number {
  const value = normalizeFractions(raw.trim()).replace(",", ".");
  const fraction = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(value);
  if (fraction) return Number(fraction[3]) > 0
    ? Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3]) : NaN;
  return /^(?:\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : NaN;
}

/** Reopen repeating thirds exactly, without rounding an arbitrary decimal to a nearby fraction. */
export function cupAmount(amount: number): string {
  const whole = Math.floor(amount);
  for (const n of [1, 2]) {
    if (amount === whole + n / 3) return (whole ? whole + " " : "") + n + "/3";
  }
  return String(amount);
}

export function cupLabel(quantity: string): string {
  return `${normalizeFractions(quantity)} ${servingQuantity(quantity) > 1 ? "cups" : "cup"}`;
}

/** Normalize only a complete measure. A truncated OCR fragment has no reliable denominator. */
export function servingDisplayLabel(label: string): string {
  const text = normalizeFractions(label.trim())
    .replace(/^(\d+(?:[.,]\d+)?\s*g)\s*\(([^()]*cups?)\)$/i, "$2 ($1)")
    .replace(/(cups?)\s+(\d+(?:[.,]\d+)?\s*g)$/i, "$1 ($2)");
  const truncated = /^\s*\d+\s*[|/]\s*(\([^)]*\))?\s*$/.exec(text);
  if (truncated) return truncated[1] ?? "";
  return text.replace(/^((?:\d+\s+)?\d+\/\d+|\d+(?:[.,]\d+)?)\s*cups?\b/i, (_, qty) => cupLabel(qty));
}
