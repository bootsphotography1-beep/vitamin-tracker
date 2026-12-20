# Mike nutrition accuracy stress test (mock)

Seed `mike-bench-v1` · escalation off

> Mocked mode: model behaviour comes from synthetic profiles in bench/mock.ts. These numbers verify the pipeline and metrics, not real model accuracy. Run --mode live for real results.

> Some prices are unverified placeholders (src/shared/pricing.ts). Check current provider pricing or pass --pricing.

## Photo logging, head to head

| Model | Meals | kcal MAE | kcal MAPE | kcal MAPE with confirm card | P / C / F MAE (g) | Hidden-fat recall (model / +note / +card) | First-pass valid JSON | Escalation | p50 / p95 ms | Cost per 1k meals |
|---|---|---|---|---|---|---|---|---|---|---|
| gemini-2.5-flash-lite | 60 | 109.9 | 21.1% | 19.8% | 7.3 / 12.5 / 7 | 33.3% / 41.7% / 66.7% | 95% | 0% | 1329 / 1667 | $0.124 |
| gemini-3.5-flash-lite | 60 | 84.8 | 16.2% | 14.5% | 5.7 / 9.1 / 5.5 | 49% / 54.9% / 80.4% | 98.3% | 0% | 1056 / 1461 | $0.157* |

### Hardest cases (kcal MAPE, model only → with confirm card)

| Tag | gemini-2.5-flash-lite | gemini-3.5-flash-lite |
|---|---|---|
| hidden_fat | 17.1% → 14.9% (n=36) | 15.2% → 12.6% (n=39) |
| dressing | 21.1% → 18.1% (n=5) | 13.1% → 9.4% (n=6) |
| sauce | 19.6% → 18.3% (n=19) | 16.2% → 14.4% (n=21) |
| mixed_bowl | 19.1% → 19.1% (n=15) | 11.9% → 11.1% (n=15) |
| small_portion | 17.1% → 17.8% (n=19) | 16.7% → 16.8% (n=20) |
| large_portion | 16.4% → 12.8% (n=19) | 16.4% → 12.2% (n=20) |
| captioned | 12.9% → 12.9% (n=4) | 2.8% → 2.8% (n=4) |

## Type to log, head to head

| Model | Lines | Valid | kcal MAE | kcal MAPE | P / C / F MAE (g) | hidden_fat MAPE | vague_portion MAPE | p50 / p95 ms | Cost per 1k lines |
|---|---|---|---|---|---|---|---|---|---|
| gemini-2.5-flash-lite | 40 | 97.5% | 45.6 | 13.8% | 2.9 / 5.7 / 2.2 | 8% | 20.3% | 628 / 857 | $0.079 |
| gemini-3.5-flash-lite | 40 | 100% | 34.9 | 10.2% | 3.2 / 3.4 / 2.4 | 4.9% | 19.1% | 535 / 700 | $0.082* |

\* price row is an unverified placeholder.
