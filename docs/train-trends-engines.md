# Train and Trends UI wiring

All paths below are relative to `src/lib/train/`. Use the existing `useTraining()` provider for `data` and `setData`. Its local store handles reloads and account erasure. Only completed sessions, custom exercises and routines participate in the existing opt-in workout sync. The new selectors have no network dependencies.

## Exercise picker and Quick Swap

| File | Exports and use |
| --- | --- |
| `catalog.ts`, `additionalExercises.ts` | The existing `exercises` includes `additionalExercises` after the original 100. All 151 have stable IDs. Keep using `workout.ts` → `allExercises(data)` to include custom lifts. |
| `equipment.ts` | Call `equipmentClass(exercise)` for the nine-way `EquipmentClass`, including custom exercise fallback. `CATALOG_EQUIPMENT_CLASS` holds the built-in mapping. Existing equipment arrays still describe required gear. |
| `workout.ts` | `Training` adds optional device-local `loadingByExercise` and `quickSwapBySlot` maps. Old stores need no migration. |
| `trainPreferences.ts` | Pass a `QuickSwapSlot` with routineId, slotId and current exerciseId. Use the plan exercise ID or program slot ID, never a temporary lift ID. `quickSwapPreset` reads the backup. `quickSwapCandidates` ranks usable presets first, then shared primary muscle, motion and equipment, respecting exclusions. Call `setData(d => setQuickSwap(d, slot, backupId))`. Null clears it. |

## Load sheet

Start with `exerciseLoadPlan(data, exercise, target)` from `trainPreferences.ts`. Switch on the returned `LoadPlan.kind`. Use `loadingForExercise` to initialize the editor and `setData(d => setExerciseLoading(d, exercise.id, prefs))` to persist or pass null to reset. Specialty bars, single dumbbells, T-bar rows and landmine presses have exercise-specific defaults. A landmine target is added plates only.

| File | Exports and use |
| --- | --- |
| `machinePresets.ts` | Build the picker with `MACHINE_BRANDS`, `MACHINE_PRESETS` and `findMachinePreset`. `MachinePreset` uses `MachineBrandId`, `MachineAction` and `MachineLoading`. Show the estimate flag, offer an override and expose `sourceUrl` where supplied. |
| `plateCalculator.ts` | `LoadingPreferences` stores the rack unit, bar, machine, optional `CustomMachinePreset`, increments and overrides. `planLoad` dispatches by class. `convertAmount` converts between kg and lb. Machine types above are re-exported here. |
| `plateCalculator.ts` | Bar picker uses `BARBELL_PRESETS`, `BarbellPresetId`, `BarbellPreset`, `defaultBarbellPresetId`, `resolveBarbell` and `ResolvedBar`. `barbellBreakdown` returns `PlateBreakdown`. `STANDARD_PLATES` assumes unlimited plates of each size. An empty list means none. |
| `plateCalculator.ts` | `machinePresetFor` resolves settings. `machineBreakdown` accepts `MachineOverrides` and returns `MachineLoadBreakdown`. Unilateral starts are per arm, bilateral starts are total. Enter total target for two sleeves, or set `machineSleeves: 1` for a single arm or horn. Show achieved load and delta if inexact. |
| `plateCalculator.ts` | `stackBreakdown` maps `StackSpec` to `StackBreakdown`. `dumbbellPairBreakdown` takes per-hand weight and returns `DumbbellBreakdown`. `nearestIncrementLoad` returns `IncrementBreakdown`. Require positive increments and ordered pin bounds. Invalid settings or excessive plate ranges may throw RangeError. |

## Import review

1. In `exportGuides.ts`, index `workoutExportGuides` by `WorkoutSource`. Choose a `WorkoutExportGuide` by platform. Each includes its vendor help URL.
2. In `workoutImport.ts`, call `previewWorkoutImport(data, source, csv, options)`. Show `WorkoutImportPreview` counts, dateRange, unmatched names, duplicates and row problems. Use `WorkoutImportOptions` to confirm unitless loads (defaults to Train unit), choose MDY or DMY and override matches by source name. Preview again after corrections.
3. On confirmation only, call `setData(saveWorkoutImport(data, preview))` with current state inside a try/catch. On storage failure keep the preview open. `applyWorkoutImport` is the pure merge for callers managing persistence and registration separately.
4. For row detail, `workoutCsv.ts` exports `parseWorkoutCsv`, `ParsedWorkoutSet` and `CsvProblem`. `exerciseMatch.ts` exports `matchWorkoutExercise`. Unknown lifts become custom entries without muscle credit. English strength CSV headers are supported. Date-only FitNotes rows share one workout per day. Timed or distance-only rows without reps appear in problems. Repeat imports skip existing IDs and equivalent sessions, including deleted ones.

## Update routine

In `routineDiff.ts`, call `diffRoutineSession(plan, session)` with the source custom plan. Render `RoutineDiff.exercises` as `RoutineExerciseChange` rows (`RoutineExerciseChangeKind`, `RoutineSeedSet`) and `sets` as `RoutineSetChange` rows. Warm-ups are excluded. Warn on `RoutineStaleReason` for newer plans. Inactive or unrelated sessions produce no changes.

Pass a Set of checked IDs to `applyRoutineDiff` for a plan preview or `applyRoutineDiffToTraining` inside a functional state update. `ApplyRoutineOptions` can supply time and IDs. Recompute if the plan timestamp changed during review. Count growth includes the new sets’ targets. Existing targets are separately selectable.

## Trends

All selectors below live in `trends.ts`. Supply local YYYY-MM-DD keys and the display unit. Finished, undeleted sessions qualify. Warm-ups are excluded from lifting metrics.

| View | Exports and use |
| --- | --- |
| Range | `trendWindow` converts `TrendRange` (1M, 3M, 1Y, all) and an inclusive end date to `TrendWindow`. `sessionsInWindow` filters and sorts. |
| Lifts | `overallVolumeTrend` returns `OverallVolumeTrend` with daily `VolumeTrendPoint` rows. Populate the picker with `trendExerciseIds`. `exerciseTrend` returns `ExerciseTrend` and `ExerciseTrendPoint`. Use `liftMetricSeries` with a `LiftMetric` key. Top set is heaviest load, per set is mean loaded-set weight, estimated 1RM uses Mike’s Epley rule, and bodyweight percentage uses the latest prior or same-day reading. Null indicates a gap. |
| Overlay | Pass `TrendBodyInputs` with `TrendWeightPoint` (kg), `TrendSleepPoint` (minutes) and `TrendNutritionDay` to `trainingBodyOverlay`. `TrainingBodyOverlay` includes Monday-based `OverlayWeek` rows and training/rest `DaySplit` averages. `compareTrainingWeeks` compares weekly means. Show `MetricAvg.n` for contributing days or weeks. Adherence is consumed divided by target. Missing samples remain null. |
| Consistency | `consistencyHeatmap(sessions, end, unit)` returns `ConsistencyHeatmap` → `HeatmapMonth` → `HeatmapDay`. Pass a date for rolling months through today or a number for January–December. Use count to highlight bodyweight-only days with zero load volume, intensity for relative volume, and workoutIds for drill-down. |
