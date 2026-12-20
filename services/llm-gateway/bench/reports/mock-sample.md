# Mike nutrition accuracy stress test (mock)

Seed `mike-bench-v1` · escalation gemini-3.8-flash

> Mocked mode: model behaviour comes from synthetic profiles in bench/mock.ts. These numbers verify the pipeline and metrics, not real model accuracy. Run --mode live for real results.

> Some prices are unverified placeholders (src/shared/pricing.ts). Check current provider pricing or pass --pricing.

## Photo logging, head to head

| Model | Meals | kcal MAE | kcal MAPE | kcal MAPE with confirm card | P / C / F MAE (g) | Hidden-fat recall (model / +note / +card) | First-pass valid JSON | Escalation | p50 / p95 ms | Cost per 1k meals |
|---|---|---|---|---|---|---|---|---|---|---|
| gemini-2.5-flash-lite | 60 | 79.2 | 14.1% | 13.2% | 5.2 / 7 / 5.7 | 47.1% / 54.9% / 78.4% | 95% | 46.7% | 1640 / 5205 | $0.577* |
| gemini-3.5-flash-lite | 60 | 82.1 | 15.3% | 13.9% | 4.8 / 6.7 / 6.2 | 41.2% / 45.1% / 70.6% | 98.3% | 41.7% | 1235 / 5088 | $0.560* |

### Hardest cases (kcal MAPE, model only → with confirm card)

| Tag | gemini-2.5-flash-lite | gemini-3.5-flash-lite |
|---|---|---|
| hidden_fat | 14.7% → 13.2% (n=39) | 15.2% → 13.1% (n=39) |
| dressing | 13.2% → 12.4% (n=6) | 15% → 12.9% (n=6) |
| sauce | 15.3% → 13.9% (n=21) | 17.8% → 16.3% (n=21) |
| mixed_bowl | 13% → 13% (n=15) | 13.1% → 13.1% (n=15) |
| small_portion | 13.4% → 14.3% (n=20) | 16.4% → 16.9% (n=20) |
| large_portion | 16.1% → 13.6% (n=20) | 19% → 15.3% (n=20) |
| captioned | 12.9% → 12.9% (n=4) | 2.4% → 2.4% (n=4) |

## Type to log, head to head

| Model | Lines | Valid | kcal MAE | kcal MAPE | P / C / F MAE (g) | hidden_fat MAPE | vague_portion MAPE | p50 / p95 ms | Cost per 1k lines |
|---|---|---|---|---|---|---|---|---|---|
| gemini-2.5-flash-lite | 40 | 97.5% | 45.6 | 13.8% | 2.9 / 5.7 / 2.2 | 8% | 20.3% | 628 / 857 | $0.079 |
| gemini-3.5-flash-lite | 40 | 100% | 34.9 | 10.2% | 3.2 / 3.4 / 2.4 | 4.9% | 19.1% | 535 / 700 | $0.082* |

\* price row is an unverified placeholder.
