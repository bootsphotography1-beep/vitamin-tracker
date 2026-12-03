# Independent tester report: Mike desktop web research dossier (WEB-06, recheck 1)

**Date:** 2026-12-03. **Tester:** independent test sub-agent, recheck of the first correction round. Did not author any dossier file. **Scope read:** `README.md`, `cronometer.md`, `myfitnesspal.md`, `secondary.md`, `codebase-readiness.md`, `synthesis.md`, this file (prior round), the three disputed Cronometer images (`03`, `07`, `08`), and the two Carb Manager images (`01`, `02`). Bounded `DESIGN.md`/`PRODUCT.md` and source lines were checked for the audit citations only.

**Verdict: 0 open defects. All 23 original findings are resolved in the current text.** Remaining items are provenance and runtime caveats, not acceptance failures (section 3).

---

## 1. Correction record

| Round | State |
|---|---|
| Original tester pass | 23 open findings (CRO 4, MFP 1, SEC 2, AUD 7, SYN 8, RDM 1). |
| Correction round 1 (VO, small edits) | Applied to the dossier text, the synthesis matrix and the audit citations. Edits did not touch the underlying screenshots. |
| This recheck | 23 of 23 resolved. 0 open. |

**Note on the original Cronometer findings.** The original report swapped the identities of `07-diary-analysis.png` and `08-nutrient-detail.png`. Opening each file by exact name shows:
- `03-diary.png`: energy rings (1800/2000/200) and the Breakfast block (357 kcal; 356.6, 50.0, −350).
- `07-diary-analysis.png`: the same rings and Breakfast block at a larger crop, so **07 duplicates 03**.
- `08-nutrient-detail.png`: Oatmeal 202, Running −365, Heart Rate (Oura) rows, plus a **Calories Consumed** bar chart.

The current dossier matches these files. This is a correction to the tester's own reading, not a new defect in the dossier.

---

## 2. Resolution ledger (all 23 IDs)

| ID | Original issue | Current evidence | Disposition |
|---|---|---|---|
| CRO-F1 | 07 described as rings and meal summary | `cronometer.md:34` and synthesis row CRO-07 now say it repeats 03's rings and breakfast rows; the image matches | Resolved |
| CRO-F2 | 08 called a duplicate of 03; "eight distinct" | `cronometer.md:24`, `:37`: 8 files, 7 distinct, 07 duplicates 03; 08 is described correctly | Resolved (see note above) |
| CRO-F3 | "Gold" and exact macros presented as image content | `cronometer.md:13`: "Gold" from filename only; panel values as illustration | Resolved |
| CRO-F4 | Middle ring label conflict | `cronometer.md:13`: "Expenditure (labelled 'Burned' in 01)" | Resolved |
| MFP-F1 | Rule and count conflict on 13 | `myfitnesspal.md:32`, `:38`: 13 is a photo mockup; 8 product UI; shortfall 2 | Resolved |
| SEC-F1 | Carb Manager 01/02 labels swapped | `secondary.md:35`, `:39`, `:64`, `:65`: 01 = Breakfast Details (Nutrition Info table), 02 = Daily Log; image confirmed | Resolved. The truncated source URL is marked "not recovered" (caveat C2). |
| SEC-F2 | Nutritionix slug truncated | `secondary.md:43`, `:67`: full slug given, marked "recovered from a search index, page not fetched" | Resolved (caveat C3) |
| AUD-F1 | `screens/myfitnesspal/` "empty" | No "empty by directory" text remains | Resolved |
| AUD-F2 | 18 `outline` declarations | `codebase-readiness.md:120`, `:201` say 17; `app.css` has 17 (checked by grep) | Resolved |
| AUD-F3 | `bloom:v1` cited at line 19 | `codebase-readiness.md:132` cites `src/main.tsx:21`; line 21 is the `STORAGE_KEY` literal (checked) | Resolved |
| AUD-F4 | `vercel.json:1-20` | `codebase-readiness.md:175` cites `1-19`; file has 19 lines (checked) | Resolved |
| AUD-F5 | `ui/MikeSelect.tsx` path partial | Full `src/components/ui/MikeSelect.tsx:185` (`Escape` handler, checked) | Resolved |
| AUD-F6 | `package.json:6-13` ambiguous | `codebase-readiness.md:177` cites "Root `package.json:6-13`"; those lines are the scripts block (checked) | Resolved |
| AUD-F7 | Elided migration path | `codebase-readiness.md:191` cites the full `supabase/migrations/202611150002_core_schema.sql:138-165` (checked) | Resolved |
| SYN-F1 | CBM-02 described as Breakfast Details; table "not visible" | `synthesis.md:46`, `:47`: CBM-01 Breakfast Details, CBM-02 Daily Log; table observed in promo capture (`:88`, `:465`). "not visible" text gone. | Resolved |
| SYN-F2 | 07 subject and 08 "promotional overlay" | `synthesis.md:31`, `:32`: 07 repeats 03; 08 is meal/activity rows plus a bar chart | Resolved |
| SYN-F3 | "Cronometer 8" count | `synthesis.md:15`: "8 files, 7 distinct (CRO-07 repeats CRO-03)" | Resolved |
| SYN-F4 | Row 15 CRO-06 as bottom bar | `synthesis.md:76`: "S (bottom bar) CRO-03; top segmented nav CRO-06" | Resolved |
| SYN-F5 | Row 11 "P" range chips on CRO-02/05, CBM-03 | `synthesis.md:72`: Cronometer "?", CBM-03 "P (weekly bars; no chips observed)" | Resolved (MFP-12 cell marked P with the same caveat; not image-checked in this pass) |
| SYN-F6 | "Seven products converge" | `synthesis.md:91`: "Six products converge (Cronometer unverified)" | Resolved |
| SYN-F7 | "hide actions behind swipe or taps" | `synthesis.md:89`: "visible but small or unlabelled row controls" | Resolved |
| SYN-F8 | "Every product puts the summary first" | `synthesis.md:86`: "Every product with evidence (six of seven; none for Nutritionix)" | Resolved |
| RDM-F1 | Anchor `#2-screenshot-provenance` mismatched | `README.md:8`, `:16` use `#2-screenshot-provenance-map`; anchor resolves | Resolved |

---

## 3. Remaining caveats (provenance and runtime; not defects)

- **C1 Runtime:** No browser, network or authenticated checks. Desktop behaviour for Cronometer and MyFitnessPal is unverified. Cronometer's app is account-gated and its help centre is Cloudflare-blocked. MyFitnessPal's product UI is mobile, with 6 logged-out desktop captures.
- **C2 Provenance (Carb Manager):** The full `carbmanager.com` food-tracker asset URL (`yqjs…`) is unrecovered. Carb Manager 01's Nutrition Info table is observed only in a promotional phone-width capture.
- **C3 Provenance (Nutritionix):** Help slug came from a search index; the page was not fetched. Captures date to 2018 and are labelled stale. Current UI is unverified.
- **C4 Working tree:** Audit line numbers match the current uncommitted tree and may drift from `HEAD`.
- **C5 Cronometer label:** "Gold" comes from a filename only.

## 4. Counts (true distinct usable)

| Source | Files | Distinct usable | Target | Shortfall and reason |
|---|---|---|---|---|
| Cronometer | 8 | **7** (07 duplicates 03) | 10 | 3: account-gated app; Cloudflare-blocked help centre |
| MyFitnessPal | 15 | **8** product UI (+6 desktop, +1 photo mockup) | 10 | 2: desktop product account-gated; help and blog blocked |
| MacroFactor / Lose It! / Yazio / Carb Manager / Nutritionix | 3 / 4 / 3 / 4 / 2 | unchanged | 2 each | Meets minimum; Nutritionix stale (2018) |

## 5. Checks run

1. Opened by exact filename: Cronometer `03`, `07`, `08`; Carb Manager `01`, `02`. Screenshot count: 39 files, all present.
2. Relative links and anchors across the seven dossier files: **159 checked, 0 broken** (original pass counted 149; the dossier grew).
3. Wireframe blocks in `synthesis.md`: 6 blocks, all lines 120 characters, 26–27 lines each.
4. Audit citations: `package.json:6-13`, `MikeSelect.tsx:185`, `main.tsx:21`, `vercel.json` 19 lines, `app.css` 17 `outline` declarations, migration path. All verified by read or grep.
5. Stale-phrase search (synthesis and audit): "promotional overlay", "Seven products", "hide actions behind", "Every product puts", "not visible in the capture", "empty by directory" all absent.
6. D22 regression: `synthesis.md:457` pairs the other-tab notice with a stale-write guard ("re-reading the stored blob before saving"); `synthesis.md:133` states the same. Present.

## 6. Design choices

None. This report makes no design decisions.
