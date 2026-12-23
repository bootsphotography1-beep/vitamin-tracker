# Strength level, per-lift ranks and city leaderboards (experiment)

Nothing here is wired into the app. Pick a direction first.

- Engine: `src/lib/train/strength/` (pure TypeScript, no storage, no network)
- Tests: `tests/strength-rank.test.ts`, `tests/strength-leaderboard.test.ts`
- Proposed data model: `proposed-schema.sql` (not a migration, not applied anywhere)
- Mock-ups: `index.html`, `v1-crest.html`, `v2-ladder.html`, `v3-arena.html`; PNGs (390×844 at 3×) in `v1/`, `v2/`, `v3/`

The HTML files are self-contained. The lifter ("Sam", 176 lb, male) and the 34-person Dallas cohort are made up; every rank shown was computed by the engine.

## How ranks work

- Tiers: Wood, Stone, Bronze, Silver, Gold, Platinum, Diamond, Titan. Each is 125 points of a 0 to 1000 scale, split III, II, I (I is the highest). Titan has no divisions.
- A lift's points come from estimated 1RM divided by bodyweight, against Mike's own table for male, female, or the midpoint when sex is not given. The table follows the shape of public novice-to-elite ratios but has **not been validated against data**.
- Estimated 1RM is the app's existing Epley function (12 reps or fewer), so it matches what Train already shows. Warm-ups, myo-reps and rest-pause sets do not count. Only the last 90 days count.
- Ranked lifts: back squat, front squat, deadlift, sumo deadlift, bench, incline bench, overhead press, barbell row, pull-up, chin-up, barbell hip thrust, dumbbell bench, incline dumbbell press, seated dumbbell shoulder press. Machines, cables and custom lifts are never ranked.
- Overall: weighted mean of the best lift in each family (bench and dumbbell bench count once). It is "provisional" until there are 3 families across 2 movement patterns.
- Not done in v1: age adjustment, and allometric scaling (plain ratios flatter lighter lifters a little).
- Why "Titan": one short word that reads as strength, not another material, so it is clearly beyond Diamond, and it avoids game rank names such as Champion or Grandmaster.

## Leaderboard privacy (enforced in code)

Opt-in only. City id only, never coordinates. No positions until 10 people are on that board. Rows carry a display name, tier and score, never bodyweight, sex or weight lifted (weight next to score would give bodyweight away). Imported workout history does not count, only sets logged in Mike.

## The three directions

### 1 · Crest (`v1-crest.html`)
**Pitch:** your rank is a weight plate struck in the tier's material. Quiet cards, one big medallion, reads like an award.
**Build notes:** the plate is one small SVG component (gradient, per-tier texture, three rim pips). Fits the current v7 cards, ink CTA and segmented control. Lowest build cost. Includes the leaderboard opt-in sheet, which would work with any direction.
**Trade-off:** Gold III, II and I look alike at small sizes; the text carries the division.

### 2 · Ladder (`v2-ladder.html`)
**Pitch:** one ladder, you on it, every lift pinned where it sits. No badge art at all.
**Build notes:** the current tier expands, the rest stay thin, and lift labels are nudged apart with leader lines. The lifts screen is an 8-segment ruler per lift. The board adds a tier histogram for the city.
**Trade-off:** the most informative and the most "Mike", but the least shareable. The label layout needs care with long translated names and large Dynamic Type.

### 3 · Arena (`v3-arena.html`)
**Pitch:** the barbell gains a plate a side every tier. Podium, "closest rank-ups", a louder rank-up.
**Build notes:** the emblem is an SVG generated from tier and division; the rank-up slides the new plates on. "Closest rank-ups" comes from the engine's `progress` field, so it is cheap and gives a reason to train.
**Trade-off:** furthest from the current calm style. Plate counts are hard to tell apart at 40 px.

**Suggestion:** Crest's badges and screens, plus Arena's "closest rank-ups" list.

## Motion

All three use `cubic-bezier(0.65, 0, 0.35, 1)` for progress fills, row entrances, board switching, sheets and rank-up, with press feedback on `:active`. With Reduce Motion on, transforms stop and only short fades remain.

## Before wiring it in

- Wrap all copy in `t()` and add tier names to the catalogs.
- Feed it `training.sessions`, the latest bodyweight (`mergeWeightSeries`) and the profile's sex.
- Show the "add your bodyweight" state (the engine returns `reason: "no-bodyweight"`) and the "6 of 10 lifters" state (`status: "cohort-too-small"`). Neither is mocked here.
- The city board needs a server: scoring there (the engine can be imported by an Edge Function), so other people's bodyweights never reach a phone. Sets are self-reported; the engine only drops impossible numbers.

## Open questions for Fin

1. **Direction:** Crest, Ladder or Arena?
2. **Tier names:** keep Wood, Stone, Bronze, Silver, Gold, Platinum, Diamond?
3. **Top tier:** "Titan" (recommended), "Obsidian" or "Olympian"?
4. **Divisions:** III to I inside each tier, or tiers only?
5. **Pro or free:** recommendation is personal ranks and city board free (the board needs people to clear 10), with trends and history as a possible Pro extra later. Paywalls stay off either way for now.
6. **Opt-in:** a sheet the first time someone opens the city board (mocked in Crest), or a switch in settings? Should weight lifted ever be shown publicly as a second opt-in? It would reveal bodyweight.
7. **City:** typed and picked from a list (recommended, no location permission), or coarse location turned into a city on the device? Allow one change per 30 days?
8. **Age:** require 18+ to join a board?
9. **Sex not given:** is the midpoint table acceptable on a public board, or should the board ask?
