# Recommendation response contract

```json
{
  "algorithmVersion": "bloom-recs-1.0.0",
  "inputRevision": "<hash of day totals + preferences>",
  "sourceVersion": "usda-sr-legacy-2018-04-v1",
  "referenceBasis": "FDA_DAILY_VALUES_ADULTS_4_PLUS",
  "rationale": "string",
  "additions": [
    { "focusNutrient": "iron", "foodId": "usda-...", "grams": 85, "servingLabel": "...", "contribution": 1.3, "contributionPct": 7, "daySum": 5.2 }
  ],
  "swaps": [
    { "focusNutrients": ["fiber"], "fromFoodId": "...", "toFoodId": "...", "grams": 100, "title": "...", "rationale": "..." }
  ],
  "coverage": {
    "nutrientsKnown": ["iron", "vitaminC"],
    "nutrientsUnknown": ["vitaminD"],
    "entriesComplete": false
  }
}
```

- `referenceBasis` is always the general FDA Daily Value (adults/children >= 4 years). **Never** individualized clinical thresholds.
- Supplement education evidence (e.g. NIH ODS) is stored and served from a SEPARATE source registry; it is never mixed into food-dose recommendations.
- Empty diary => no suggestions, no gap claims (matches frontend `computeRecommendations`).