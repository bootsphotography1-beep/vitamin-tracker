const BRAND_SUFFIXES = new Set(["inc", "incorporated", "co", "company", "corp", "corporation", "llc", "ltd", "limited"]);

export function normalizeText(input: string): string {
  return input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[®™©]/g, " ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

export function normalizeBrand(input?: string): string {
  const tokens = normalizeText(input ?? "").split(" ").filter(Boolean).filter((token) => !BRAND_SUFFIXES.has(token));
  return tokens.join(" ");
}

export function normalizedTokens(input: string): Set<string> {
  return new Set(normalizeText(input).split(" ").filter(Boolean).map((token) => token.length > 4 && token.endsWith("s") ? token.slice(0, -1) : token));
}

export function canonicalizeGtin(value?: string): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  return digits.padStart(14, "0");
}
