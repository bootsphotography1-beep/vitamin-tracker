# Localization (phone app)

Mike's phone UI ships in English (source), Spanish, French, German, Portuguese (Brazil), Italian,
Japanese, Korean, Simplified Chinese and Hindi. The desktop/tablet shell (`src/components/desktop`,
the `DesktopApp` parts of `App.tsx`, shown at >= 768 px) is **not localized yet**: while it is on
screen the effective language is English, so it renders exactly as before.

## How it works

- `src/i18n` is a small in-house library (no dependency). The **English text is the key**:
  `t("Daily targets")`. English needs no catalogue, an untranslated string shows in English, and
  code still reads in English.
- Translations live in `src/i18n/locales/<code>.json` (interface copy, loaded before first paint)
  and `<code>.content.json` (long copy: exercise steps, nutrient education; loaded right after).
  Each is a lazily loaded chunk, so no language adds to the launch bundle.
- `npm run i18n:extract` collects every message into `src/i18n/source.json`.
  `tests/i18n-*.test.ts` fail when a locale is missing a message or breaks its placeholders.
- The choice is saved under `localStorage["mike:language:v1"]`. With none saved, Mike follows the
  device's languages (first supported one, else English).

## Writing copy

```tsx
import { useT } from "../i18n";

function MealCard({ count, name }: Props) {
  const t = useT();                       // top of the component, before any early return
  return (
    <section aria-label={t("Meal summary")}>
      <h2>{t("Hi {name}", { name })}</h2>
      <p>{t("{count, plural, one {# food} other {# foods}}", { count })}</p>
      <button>{t.rich("Already have an account? <b>Sign in</b>", { b: (s) => <strong>{s}</strong> })}</button>
    </section>
  );
}
```

Rules:

1. **One literal per message.** Never build copy with `+` or template literals; use `{placeholders}`
   so translators can reorder words. `t(\`Hi ${name}\`)` is rejected by the extractor.
2. **Plurals** use ICU: `{count, plural, one {# food} other {# foods}}`. Replace every
   `n === 1 ? "food" : "foods"` with one. `=0 {...}` exact cases are allowed.
3. **Same English, different meaning**: `t.ctx("muscle", "Back")` vs `t("Back")`.
4. **Outside components** (lib, models, helpers): `import { t } from "../i18n"` and call `t()` when
   the string is produced, never at module top level (a top-level constant is evaluated once, in
   English). For constant tables of copy, either mark entries with `msg("…")` and show them with
   `t(value)`, or keep the export's name and shape and use getters:
   `{ id: "x", get label() { return t("Label") } }`.
5. In components use `const t = useT()` (re-renders on a language switch). Put `t` in the
   dependency list of any `useMemo`/`useCallback`/`useEffect` that produces copy.
6. **Numbers, dates, lists**: `formatNumber`, `formatDate`, `formatList` from `src/i18n` (Intl, using
   the device's region). English keeps the app's existing en-US output.
7. **Never translate**: analytics event names/properties, `data-testid`, class names, storage keys,
   ids or values compared in logic, URLs, console/log messages, text sent to the AI model or the
   server, brand and product names (Mike, Apple Health, USDA, Gemini, Sprig…), food names from the
   food database, unit symbols (g, mg, mcg, kcal, kg, lb, oz).
8. **English must render byte-for-byte as before** (tests assert it): keep spaces, punctuation,
   curly quotes and casing exactly.
9. Accessibility copy (`aria-label`, `alt`, `title`, `aria-valuetext`, screen-reader-only text)
   is user-facing: translate it.
10. **Meal names** are stored and compared in English (`lib/diaryMeals.ts`). Show them with
    `displayMealName(name)` from `lib/mealDisplay.ts` (default names translate, names the person typed
    stay as written). Mid-sentence, use `lowerInSentence(word)` instead of `.toLowerCase()`: it keeps
    German nouns capitalized.
11. **Comparisons with copy**: never compare a translated string with English (`label === "Today"`).
    Compare the underlying value instead (`relativeDay(key)` in `lib/dates.ts`, date keys, ids).
    Never parse a number back out of a translated sentence either: translations move the number
    ("objectif 2 000", "已吃 852"). Carry the bare value next to the copy, as `CaloriesLeftModel`
    does with `eatenAmount` and `targetAmount` beside `eatenText` and `targetText`.

## Data harvested without code changes

`scripts/i18n/extract.mjs` (`DATA_SOURCES`) collects display copy straight from these files, so they
stay untouched; screens must show the values through `t(value)`:

| File | Properties |
| --- | --- |
| `src/lib/train/catalog.ts` | `name`, `summary`, `cues` |
| `src/lib/train/exerciseMedia.ts` | `steps` |
| `src/data/nutrients.ts` | `label`, `definition`, `derived`, `referenceFormNote`, `driFormNote` |
| `src/data/micronutrientEducation.ts` | `role`, `lowIntake`, `foodSources` |
| `src/data/measuringGuides.ts` | `tabLabel`, `title`, `subtitle`, `body` |
| `src/data/driTables.ts` | `caveat`, and the `energy` / `protein` / `totalFat` notes in `DRI_ABSENT_NOTES` |

## Adding strings later (other branches)

Wrap new copy in `t()` as above, run `npm run i18n:extract`, then fill the new keys in each
`src/i18n/locales/*.json` (`node scripts/i18n/extract.mjs --todo fr` lists what a locale is
missing). Until then the new copy shows in English.

## Adding a language

Add it to `LOCALES` in `src/i18n/locales.ts`, add `<code>.json` / `<code>.content.json` and a
glossary in `src/i18n/glossary/<code>.md`, and add the code to `CFBundleLocalizations` plus an
`<code>.lproj/InfoPlist.strings` in `native/ios/App/App`.
