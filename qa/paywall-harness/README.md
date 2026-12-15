# Mike Premium paywall QA harness

Renders the real paywall source (`superwall/paywalls/mike-premium/app/layout.tsx` and
`app/index.tsx`) in a plain browser so it can be screenshotted, for example in the iOS
Simulator's Safari at 402 x 874 pt. `superwall/hooks` is replaced by `mock-hooks.tsx`;
nothing talks to Superwall, the App Store or any network.

The product values in `mock-hooks.tsx` are HARNESS-ONLY samples that mirror the store
products in `docs/launch/superwall/README.md` (yearly $29.99 with a 7-day trial, about
$2.50 a month; monthly $4.99). The shipped paywall reads its prices from `useProducts()`.

## Run

```sh
npx vite --config qa/paywall-harness/vite.config.ts --host 127.0.0.1 --port 5180
# open http://127.0.0.1:5180/
```

In the Simulator, use the Mac's address instead of 127.0.0.1 if localhost does not reach it
(the Simulator shares the Mac's network, so `http://127.0.0.1:5180/` normally works).

Build check: `npx vite build --config qa/paywall-harness/vite.config.ts` (writes
`qa/paywall-harness/dist/`; delete it afterwards). Type check: `npx tsc -p qa/paywall-harness/tsconfig.json`.

## Query params

| Param | Effect |
|---|---|
| `theme=dark` | adds the `dark` class to `<html>`, the mechanism the Superwall SDK uses |
| `eligible=0` | `useIntroductoryOffer().eligible` is false: no trial wording |
| `unpriced=1` | products have no variables: shows the unpriced fallbacks |
| `plan=monthly` | selects Monthly on load |
| `feature=ask_mike&daily_limit=3` | placement params, shows the context line |
| `inset=0` | drops the simulated safe area (default: 59 pt top, 34 pt bottom) |

React is pinned to the repo root's React 18 (see `vite.config.ts`), so `superwall/node_modules`
(React 19) is not needed to render.
