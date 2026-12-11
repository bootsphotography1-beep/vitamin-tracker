import { rankIdentityCandidates } from "./identity.ts";
import { checkMacros } from "./tolerance.ts";
import type { FoodSource, SourceRecord, SubmittedFood, VerificationReason } from "./types.ts";

export interface Decision {
  status: "verified" | "already_in_catalog" | "local_only";
  reason: VerificationReason;
  sourceRecord?: SourceRecord;
  scores: Array<{ source: FoodSource; sourceId: string; score: number }>;
}

export function toSharedFood(record: SourceRecord) {
  return {
    source: record.source,
    source_id: record.sourceId,
    gtin_upc: record.gtinUpc ?? null,
    name: record.name,
    brand: record.brand ?? null,
    serving_grams: record.servingGrams,
    serving_label: record.servingLabel,
    per_100g: { ...record.per100g },
    servings: record.servings.map((serving) => ({ ...serving })),
    source_license: record.sourceLicense,
  };
}

export function decide(submitted: SubmittedFood, candidates: SourceRecord[], catalogIds: ReadonlySet<string>): Decision {
  const scores: Decision["scores"] = [];
  let sawAmbiguous = false;
  let failedReason: VerificationReason | undefined;
  for (const source of ["usda", "off"] as const) {
    const group = candidates.filter((candidate) => candidate.source === source);
    const ranked = rankIdentityCandidates(submitted, group);
    for (const candidate of group) {
      const score = ranked.match?.candidate === candidate ? ranked.match.score : 0;
      scores.push({ source, sourceId: candidate.sourceId, score });
    }
    if (ranked.ambiguous) { sawAmbiguous = true; continue; }
    if (!ranked.match) continue;
    const record = ranked.match.candidate;
    if (catalogIds.has(record.sourceId) || catalogIds.has(`${record.source}-${record.sourceId}`)) {
      return { status: "already_in_catalog", reason: "already_in_catalog", sourceRecord: record, scores };
    }
    const macro = checkMacros(submitted, record);
    if (macro.ok) return { status: "verified", reason: "matched", sourceRecord: record, scores };
    if (macro.reason === "missing_macros" || macro.reason === "inconsistent_input") {
      return { status: "local_only", reason: macro.reason, sourceRecord: record, scores };
    }
    failedReason ??= "macros_differ";
  }
  if (failedReason) return { status: "local_only", reason: failedReason, scores };
  if (sawAmbiguous) return { status: "local_only", reason: "ambiguous", scores };
  return { status: "local_only", reason: "no_candidate", scores };
}
