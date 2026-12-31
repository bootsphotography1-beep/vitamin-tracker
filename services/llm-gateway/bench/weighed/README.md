# Public weighed photo benchmark

Run from `services/llm-gateway` with Node 26, `npm ci`, Python 3.13 and uv. Choose an empty output directory outside Git. The public source is [Nutrition5k](https://github.com/google-research-datasets/Nutrition5k), Thames et al., CVPR 2021, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Images are center-cropped to squares and JPEG-encoded. The sample sheet is for human review only.

```powershell
$env:N5K_OUT = 'C:/path/to/public-results'
uv run --python 3.13 --with pillow==13.0.0 python bench/weighed/prepare.py "$env:N5K_OUT/data"
```

The live runner pins the verified manifest and each JPEG hash. If the source or JPEG encoder changes, inspect the crops and metadata before updating the pin. It never takes a user photo, caption, diary or session. The sole network call in each trial is the model request. The gateway's own image cleaner, framed prompt, JSON model client, validator, photo pipeline, USDA ranker, macro math and hidden suggestion logic run locally. The harness supplies an in-memory search index built from Mike's USDA SR Legacy and Foundation files. This substitutes for FDC search, cache and live credentials. It misses Survey records and can rank differently. It cannot measure network or authentication overhead outside the model call.

For an authorized paid public benchmark, configure the gateway key and its confirmed paid tier in the process environment. Keep the key out of logs. Leave the app flags off. No deployment is needed.

```powershell
$env:N5K_LIVE = 'yes'
$env:N5K_VARIANT = 'grounded'
$env:N5K_CONCURRENCY = '5'
.\node_modules\.bin\vite-node.cmd bench/weighed/run.ts
```

Run one process per output directory. Ledger entries reserve up to $15 across variants, including interrupted attempts. The runner resumes completed keys and pins the prompt per result file. Each variant has three passes. `N5K_ROUTE=fallback` sends the same request directly to the pinned Workers AI fallback using its REST credentials. It never contacts the primary in this mode.

Variant names label the checked-out code. For the original experiment, use the same harness on scan C commit `a780365f` for `baseline`, this implementation for `grounded`, and scan C with the evidence bundle's `scaled.patch` for `scaled`. Both prompt patches are relative to scan C. Keep the output directory unchanged. Reproduce the original review layer with the scan C app, root dependencies, and the replay script from this branch. The replay reads model responses only, with empty local history and network disabled.

```powershell
# From the app root, first on the original client
.\node_modules\.bin\vite-node.cmd scripts/weighed-scan-review.mjs
# On the corrected client
$env:N5K_REVIEW = 'grounded'
$env:N5K_SUFFIX = '-final'
.\node_modules\.bin\vite-node.cmd scripts/weighed-scan-review.mjs
python3 services/llm-gateway/bench/weighed/score.py "$env:N5K_OUT"
```

The scorer requires all three complete primary runs and reports invalid/empty attempts separately. Item names match one-to-one using English aliases and token boundaries without consulting weights. A missed item gets zero predicted grams. Extras affect the plate total and are counted separately. Compare matched-only and common-item metrics alongside coverage. A mixed-dish label often spans several recipe ingredients. Tiny recipe components can dominate MAPE. Dish mass is the stronger scale measurement. Calories and macros are database-derived. P50 and P90 use nearest rank for absolute errors. Bias is prediction minus reference. The exploratory leave-one-dish-out calibration uses the median training-dish ratio of actual to estimated grams, excluding all repeats of the scored dish.

The new USDA anchors come from SR Legacy FDC IDs 168462, 169247, 169092, 170457, 170393, 173420, 174683, 171711 and 171413. The two client fallback records are [Caesar salad without dressing](https://fdc.nal.usda.gov/food-details/2709591/nutrients) and [raw mixed greens](https://fdc.nal.usda.gov/food-details/2709792/nutrients).
