import { canonicalizeGtin, normalizeBrand, normalizedTokens } from "./normalize.ts";
import type { IdentityScore, SourceRecord, SubmittedFood } from "./types.ts";

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  return intersection / (a.size + b.size - intersection);
}

export function identityScore(submitted: SubmittedFood, candidate: SourceRecord): IdentityScore | null {
  const wantedGtin = canonicalizeGtin(submitted.gtinUpc);
  if (wantedGtin) {
    return canonicalizeGtin(candidate.gtinUpc) === wantedGtin
      ? { candidate, score: 1, exactGtin: true }
      : null;
  }
  const wantedBrand = normalizeBrand(submitted.brand);
  const actualBrand = normalizeBrand(candidate.brand);
  if (wantedBrand && wantedBrand !== actualBrand) return null;
  return { candidate, score: jaccard(normalizedTokens(submitted.name), normalizedTokens(candidate.name)), exactGtin: false };
}

export function rankIdentityCandidates(submitted: SubmittedFood, candidates: SourceRecord[]): { match?: IdentityScore; ambiguous: boolean } {
  const scored = candidates.map((candidate) => identityScore(submitted, candidate))
    .filter((score): score is IdentityScore => score !== null && (score.exactGtin || score.score >= 0.8))
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { ambiguous: false };
  if (scored[0].exactGtin) return { match: scored[0], ambiguous: false };
  if (scored.length > 1 && scored[0].score - scored[1].score < 0.1) return { ambiguous: true };
  return { match: scored[0], ambiguous: false };
}
