# US-adult launch recommendation policy — Bloom food-first nutrition app

**Status:** Research/evidence policy document. Not medical advice. Not app implementation.
**Audience:** Product, engineering, legal, clinical review.
**Date prepared:** 2026-11-15. Access dates for all cited sources: 2026-11-15.
**Scope:** What the Bloom app may legitimately infer from diet logs, and how to word it safely, for a US-adult (18+) launch. Foods + general supplement education only (never personal supplement prescriptions). Supabase backend; email + Apple + Google login.

Sources are numbered [S1]–[S29] and fully recorded in [`sources.json`](sources.json). (S7 removed as a duplicate of S1 — same URL.)

**Quoting policy.** Source material is paraphrased, not reproduced. The `excerpt` field in [`sources.json`](sources.json) is a short paraphrase (flagged with `excerpt_type`), and no unique source URL carries more than 25 words of quoted material across this document and `sources.json` combined. Quoted strings elsewhere in this document are Bloom's own proposed user-facing wording, not quotations from the cited sources.

---

## 1. Executive summary (product implications up front)

1. **A food diary measures *intake*, not *status*.** Logged-food totals can describe what a person ate on logged days; they cannot diagnose nutrient deficiency or excess in the body. Use qualified wording — a *possible dietary shortfall relative to a general reference* — and never deficiency language (*deficient*, *inadequate status*, *at risk*, *needs supplementation*) [S1][S2][S3].
2. **Do not present 2 days or 4 filled meal-slots as a proven clinical eligibility gate.** The NCI statement that two or more non-consecutive administrations are required concerns estimating *population usual-intake distributions*, not a validated individual eligibility rule [S4]. Meal omission may reflect fasting, not missing intake. Bloom's policy should use an explicit user "day complete" flag plus nutrient coverage before any shortfall language; same-day food-contribution suggestions can be useful without gap claims. All thresholds are product heuristics needing validation, not clinical/usual-intake diagnosis at any N [S4][S5].
3. **Reference labels, not targets.** Use FDA Daily Values (21 CFR 101.9(c)(8)(iv)) as the *general shared reference* label for an adult/child ≥4 reference, as the code already does [S6][S1]. Never present RDA/AI/EAR/UL as a personalized prescription; an RDA covers nearly all (97–98%) healthy individuals and an AI is not equivalent to an RDA [S1][S8]. Do not display UL as a personal ceiling without clinician context — UL is a population safety benchmark, not an individual toxicity threshold [S1][S9].
4. **Food-database values are estimates.** USDA SR Legacy values are per-100g means with sampling/analytical variability; fortification, processing, portion estimation, and bioavailability all add error [S10][S11]. Honest UI: qualify the claim as *possible*, *relative to a general reference*, *based on reported values*, keep `null` distinct from `0`, and never imply precision the data do not support [S10][S12].
5. **Supplement education is allowed; personal prescriptions are not.** General education (what a nutrient does, food sources, that supplements can interact, that high doses can be harmful) is permitted [S13][S14]. Personalized dosing, symptom-based diagnosis, or telling a user how many mg to take is not. Include cautionary examples only where sources support them: iron toxicity/fatality in children and GI effects; vitamin D UL 100 mcg (4,000 IU)/day for adults; vitamin B6 sensory neuropathy at high doses and cumulative B6 across multiple products; vitamin A/retinol teratogenicity and higher lung-cancer risk with beta-carotene+retinol in smokers [S15][S16][S17][S18][S19].
6. **MVP must stay in FDA general-wellness territory (our policy choice, legally qualified).** FDA's general-wellness document is intended-use/risk-classification guidance, not a blanket permission for personalized supplement education, and not a statement that any dose is illegal [S20][S21]. Claims must relate to maintaining/encouraging a general state of health or healthy activity, not diagnosis/cure/mitigation/treatment/prevention of disease, and the product must be low risk. Labeling must not exceed the stated intended use. Avoid any disease, symptom, or *treats deficiency* language; obtain legal review before launch.
7. **Privacy is a launch blocker, not an afterthought.** HBNR applicability must be assessed against its own definition (a vendor of personal health records handling identifiable health data from multiple sources, with the relevant technical capacity), not assumed for every health app [S22][S23]. MHMDA scope/exceptions and small-business thresholds need counsel; do not assert blanket consent-law conclusions [S25]. HIPAA generally does NOT apply unless Bloom is offered by/on behalf of a covered entity [S24]. Plan a separate Consumer Health Data Privacy Policy, opt-in consent, deletion rights, no sale of health data, and breach notification procedures before launch.
8. **Validation gate before launch claims.** Require clinician/dietitian review of all user-facing recommendation copy and any quantitative thresholds; document substantiation. Do not ship "Eat better" shortfall language to production without that review [S26][S27].

---

## 2. Diet intake vs. clinical deficiency

### 2.1 What logged-food totals can say (facts from sources)

- A food record is a self-reported account of everything a respondent ate and drank over one or more days [S4]. It can describe intake on logged days.
- Mean usual intakes can be estimated with a single administration of n-day records (e.g., one administration of a 1- or 3-day record) at the *group* level; estimating usual intake *distributions* requires multiple non-consecutive administrations to apply statistical techniques [S4].
- A single administration of an n-day food record cannot account for day-to-day variation; estimating *population* usual-intake *distributions* requires two or more non-consecutive administrations [S4]. This is a population-statistics requirement, not a validated individual eligibility gate.
- Short-term instruments (24-hr recalls, 4- or 7-day food records) capture within-person variability that must be removed statistically to estimate usual intake [S28].
- Food records are typically 3–4 days because participant burden degrades quality beyond that [S29].

### 2.2 What logged-food totals cannot say (facts + derived policy)

- Facts: self-reported intake has measurement error; a single day does not represent usual intake; food composition values are means with variability; bioavailability and absorption are not captured by intake logs [S4][S10][S11].
- Derived policy: Bloom must never state or imply that a user is deficient, insufficient, or at risk of deficiency based on logged intake. Intake below a general reference value is a *possible dietary shortfall relative to that reference*, not evidence of biological deficiency. Clinical deficiency is diagnosed by clinicians using biomarkers and clinical assessment, not by a food diary [S1][S2].
- Derived policy: The "Eat better" engine's current behavior (empty diary → no suggestions and no gap claims; unknowns stay unknown; partial sums marked incomplete) is the correct posture and must be preserved and strengthened, not relaxed [repo: README, recommendations.ts].

### 2.3 Why a partial diary must not trigger gap claims (derived policy + source)

- If entries are missing for meals or days, totals are lower bounds at best. Claiming a shortfall from an incomplete log would systematically over-claim [S4][S5].
- Derived policy: use an explicit user "day complete" flag plus nutrient coverage before any shortfall language; do not treat 2 days or 4 filled meal-slots as a proven clinical gate. If incomplete, show "partial data — not enough to estimate" and no shortfall claim. Same-day food-contribution suggestions can be useful without gap claims. All thresholds are product heuristics needing validation; no clinical/usual-intake diagnosis at any N [S4][S5][repo: nutrition.ts `complete`].

### 2.4 Self-reported / incomplete meal logs (facts + derived policy)

- Facts: portion estimation error, forgotten items, brand/variability, and unknown custom-food fields all reduce accuracy [S4][S10][S12].
- Derived policy: treat all totals as estimates; display uncertainty language ("based on what you logged", "approximate"); never round unknowns to zero; preserve `null` vs `0` distinction (already implemented) [repo: nutrition-sources.md].

---

## 3. Reference values: RDA, AI, EAR, DV, UL

### 3.1 Definitions (facts from sources)

- **RDA** — the average daily intake level that meets the nutrient requirements of nearly all (97–98%) healthy individuals; it is used to plan nutritionally adequate diets for individuals [S1].
- **AI** — the intake level assumed to ensure nutritional adequacy; it is established when evidence is insufficient to derive an RDA [S1]. An AI is *not* equivalent to an RDA, and is used as the usual-intake goal for an individual when no RDA exists for that nutrient [S8].
- **EAR** — the average daily intake level that meets the requirements of 50% of healthy individuals; it is used to assess the intakes of groups and to plan nutritionally adequate diets, and can also be used to assess an individual's intake [S1].
- **UL** — "Maximum daily intake unlikely to cause adverse health effects" [S1]. A UL is a *population safety benchmark, not a toxicity threshold for an individual*, and exceeding it is not evidence of harm [S9].
- **DV** — FDA Daily Values used on food/supplement labels (21 CFR 101.9(c)(8)(iv)); a single general reference for adults and children ≥4 years, not age/sex-specific [S6][S1].

### 3.2 Which to use as general reference labels in a food diary app (derived policy)

- **Primary label: FDA Daily Value (DV)** for adults/children ≥4, as the app already uses — it is the label consumers see on food packaging and is a single shared general reference, not a personalized target [S6][S1]. Label it "general reference (FDA Daily Value)".
- **Do not** present RDA/AI/EAR/UL values as personalized daily targets in the MVP. RDA/AI are age/sex/life-stage specific and assume healthy individuals; Bloom does not collect the data needed to select the right row (age, sex, pregnancy/lactation) and must not guess [S1][S8].
- **EAR** is a group-assessment statistic; not appropriate as an individual target label [S1].
- **UL** may be shown only as general educational context (upper levels exist for safety; talk to a clinician before approaching them), never as a *your safe limit* or a *do not exceed* instruction [S1][S9].
- If age/sex-specific guidance is ever added, it must be clinician-reviewed and clearly labeled as general reference, not prescription [S1][S26].

### 3.3 Nutrient forms and unit conversions (facts + derived policy)

- **Folate:** carried as mcg DFE. Folate DFE accounts for higher bioavailability of synthetic folic acid vs. food folate. UL for folate applies only to synthetic forms from supplements/fortified foods [S1][S8]. The app already carries folate only as mcg DFE and performs no form conversion — correct posture; do not convert or split forms [repo: nutrients.ts].
- **Vitamin D:** expressed in mcg (1 mcg = 40 IU). App uses mcg and DV 20 mcg — consistent. UL for adults 19 and older = 100 mcg (4,000 IU)/day [S16].
- **Vitamin A/retinol:** RAE vs. preformed retinol vs. provitamin A carotenoids; UL (3,000 mcg preformed vitamin A) applies only to retinol/retinyl esters, not carotenoids [S18][S19]. Bloom does not track vitamin A — do not add it to MVP without form-handling and clinician review.
- **Niacin/vitamin E ULs** apply only to synthetic forms from supplements/fortified foods [S8]. Track form if ever added.
- **UL values are age-band, region and form specific.** A UL is always published for a stated age band and life stage, so no single adult number is universally applicable: the US vitamin B6 UL is 60 mg/day for 14–18-year-olds but 100 mg/day from age 19 [S17], while the US vitamin A UL for preformed retinol is 3,000 mcg for both of those bands and a different value again in other national frameworks [S18]. Values also differ between the US IOM/NASEM framework and EU EFSA values, and several ULs apply to one chemical form only (preformed retinol rather than carotenoids; synthetic folic acid, niacin and vitamin E rather than dietary forms) [S1][S8][S18]. Bloom therefore presents ULs as general educational context only — never as a personal ceiling.
- Derived policy: never mix units or forms in a single total; label the form explicitly (already done for folate DFE).

---

## 4. Food-database realities

### 4.1 Facts from sources

- USDA FoodData Central is a comprehensive source with multiple data types (Foundation, SR Legacy, Branded, etc.), each with distinct acquisition approaches [S10].
- Foundation Foods data include individual sample values and metadata (number of samples, location, dates, analytical methods, cultivar/production practices) so users can see variability in nutrient values [S10].
- Small rounding errors can occur in stored source values (protein, fat, carbs for energy, nitrogen for protein, carotenoids/retinol for vitamin A) [S10].
- Foundation Foods does not provide all nutrients for all foods; some nutrients are absent because not analyzed or not present [S10].
- SR Legacy (used by Bloom) is a static release (April 2018); values are means; some rows lack vitamin D (app stores `null`) [repo: nutrition-sources.md].
- Fortification, processing, season, cultivar, storage, and cooking method all affect composition; portion estimation and plate waste add further error [S10][S11].

### 4.2 Implications for "possible dietary shortfalls" (derived policy)

- Keep `null` (unknown) distinct from `0` (reported zero); never fill gaps [repo: nutrition.ts, nutrition-sources.md].
- Never compute a shortfall percentage from a partial sum; require `complete === true` for the nutrient [repo: nutrition.ts].
- Label all values as estimates from a general reference database; show source provenance (FDC ID) as already done [repo: nutrition-sources.md].
- Do not imply precision: round display values, avoid "exactly", avoid decimal over-precision in shortfall language.
- Do not extend the nutrient set (e.g., add vitamin A, zinc, selenium) without form handling, UL awareness, and clinician review [S10][S18].
- Custom/label-entered foods: treat blank fields as unknown, never zero; label as user-entered [repo: nutrition-sources.md].

---

## 5. Supplement education boundaries

### 5.1 What is allowed (facts + derived policy)

- Facts: general information about what nutrients do, food sources, recommended intake ranges as general reference, and that supplements can interact with medicines and other supplements [S13][S14][S15].
- Derived policy: Bloom may include a "Learn" section with general supplement education: (a) food-first messaging, (b) that supplements can interact with medications and other supplements, (c) that high doses can be harmful, (d) that products can contain the same nutrient in multiple forms (cumulative dose risk), (e) advice to consult a clinician/dietitian before starting supplements. No personalized dosing, no "you should take X", no symptom-based diagnosis [S13][S14].

### 5.2 Cautionary examples supported by sources (include only these)

All upper limits below are US (IOM/NASEM) adult values for ages 19 and over. They are age-band, region and form specific (see §3.3), and they appear here as general educational context only — never as a personal ceiling.

- **Iron:** high-dose iron supplements can cause GI effects (gastric upset, constipation, nausea, abdominal pain, vomiting, diarrhea); acute intakes >20 mg/kg from supplements/medicines can cause corrosive necrosis of the intestine, fluid/blood loss, shock, organ failure; iron supplements can interact with PPIs (reduced nonheme absorption) and calcium (interferes with absorption); hemochromatosis causes toxic iron buildup; adult UL 45 mg/day [S15].
- **Vitamin D:** adult (19+) UL 100 mcg (4,000 IU)/day; excess can be harmful [S16].
- **Vitamin B6:** chronic high doses (1–6 g/day for 12–40 months) can cause severe progressive sensory neuropathy; UL 100 mg/day for adults 19 and over, but 60 mg/day at ages 14–18 (applies to food + supplements); cumulative exposure across multiple products is a known risk; recent evidence and other regulators flag neuropathy at lower doses over longer periods [S17][S9].
- **Vitamin A/retinol:** UL 3,000 mcg/day preformed vitamin A for adults in the US (other frameworks publish lower values for adolescents); applies only to retinol/retinyl esters; in one RCT, smokers/former smokers/asbestos-exposed taking 30 mg beta-carotene + 25,000 IU vitamin A (retinol) had 28% higher lung cancer risk than placebo over ~4 years; teratogenicity during pregnancy [S18][S19].

### 5.3 When referral is required instead of app inference (derived policy)

- Any mention of symptoms, medical conditions, medications, pregnancy/lactation, chronic disease, or biomarker results → refer to clinician/dietitian; app must not infer [S13][S14][S15].
- Any user asking whether to take a supplement, or how much → general education plus a referral to ask their clinician or registered dietitian; never a dose [S13][S14].
- Duplicate-nutrient risk: warn generally that many products contain the same nutrient and cumulative intake can exceed ULs; advise label reading and clinician consultation [S9][S17].

### 5.4 Never (derived policy)

- Never personalized dosing; never symptom-based diagnosis; never tell a user they are deficient in a nutrient; never recommend a specific product/brand; never imply supplements are needed to fix a logged shortfall [S13][S14][S26].

---

## 6. Regulatory / privacy context for US launch

### 6.1 FDA general wellness / intended use (facts + derived policy)

- Facts: FDA's final guidance *General Wellness: Policy for Low Risk Devices* (issued 01/06/2026) covers low-risk products that promote a healthy lifestyle. A general wellness product either has an intended use about maintaining or encouraging a general state of health or a healthy activity, or links a healthy lifestyle to reducing the risk or impact of certain chronic diseases or conditions where healthy choices are well understood to help [S20][S21].
- Facts: FDA does not currently examine whether such low-risk products are devices or whether they meet device requirements; labeling must be consistent with, and not exceed, the stated intended use [S20].
- Facts: products intended to provide outputs used to make treatment decisions, or that are invasive/implanted/risky, are not within scope [S20].
- Derived policy: Bloom's intended use must be framed as general wellness: "log foods, see general nutrient reference progress, get food suggestions." Avoid any language implying diagnosis, treatment, prevention, or cure of disease or nutrient deficiency. Avoid outputs that could be used to make treatment decisions. Keep the app non-invasive (no sensors, no blood tests, no device claims) [S20][S21].
- Derived trigger list (regulatory decision triggers): (a) claiming to diagnose/treat/prevent a disease or deficiency; (b) recommending supplements or doses; (c) providing patient-specific risk scores; (d) integrating with clinical workflows or EHR; (e) making disease-risk-reduction claims without well-understood lifestyle links. Any of these requires legal + regulatory review before shipping [S20][S21][S26].

### 6.2 FTC Health Breach Notification Rule (facts + derived policy)

- Facts: FTC finalized amendments to the Health Breach Notification Rule on April 26, 2024, effective July 29, 2024, underscoring application to health apps and similar technologies not covered by HIPAA [S22][S23].
- Facts: vendors of personal health records must notify consumers, FTC, and in some cases media, of breaches of unsecured individually identifiable health information [S22].
- Derived policy: Bloom (as a non-HIPAA health app collecting diet/health data) is likely a vendor of personal health records under the Rule. Implement breach detection, notification procedures, and a documented response plan before launch; include in privacy review [S22][S23]. (Unresolved: confirm applicability and timing with counsel.)

### 6.3 FTC Health Products Compliance Guidance (facts + derived policy)

- Facts: FTC requires adequate substantiation for all objective health claims; for health-related claims, competent and reliable scientific evidence, generally RCTs for benefit claims; claims must not be misleading expressly or by implication; public health recommendations alone are not sufficient substantiation [S26].
- Derived policy: every user-facing claim in Bloom (including "Eat better" suggestions and any marketing) must be reviewed for substantiation. General, non-causal, clearly qualified language ("foods that contribute X", "possible shortfall relative to a general reference") is far safer than benefit claims. Treat any new claim as requiring legal review [S26].

### 6.4 HHS HIPAA context (facts + derived policy)

- Facts: HIPAA Rules apply to covered entities and business associates; they do not protect information that users voluntarily download or enter into mobile apps that no regulated entity develops or offers on its behalf, regardless of where that information came from [S24].
- Facts: HHS/OCR provides a Mobile Health Apps Interactive Tool and *Health App Use Scenarios & HIPAA* guidance to help developers determine whether they are business associates [S24].
- Derived policy: if Bloom is offered directly to consumers (not by/on behalf of a covered entity), HIPAA likely does not apply — but this is a legal determination, not a tech-stack decision. Supabase being selected as backend does not by itself create or avoid HIPAA obligations. If Bloom later integrates with healthcare providers/EHR or is offered on behalf of a covered entity, HIPAA business-associate obligations may attach — requires counsel review before such integration [S24]. (Unresolved: confirm with counsel for the planned launch model.)

### 6.5 Washington My Health My Data Act (facts + derived policy)

- Facts: MHMDA effective March 31, 2024 (non-small businesses) / June 30, 2024 (small businesses); applies to consumer health data not covered by HIPAA; defines consumer health data broadly; requires a standalone Consumer Health Data Privacy Policy with a separate distinct link on homepage; opt-in consent for collection and sharing; valid authorization for sale; deletion rights; geofencing prohibition; violations are per se violations of the WA Consumer Protection Act (enforceable by AG and private action) [S25].
- Derived policy: if Bloom serves WA consumers (likely, for a US launch), plan for MHMDA compliance: (a) separate Consumer Health Data Privacy Policy; (b) opt-in consent before collecting/sharing health data; (c) no sale of health data (or valid authorization if any); (d) deletion rights including backups; (e) vendor agreements with data-privacy terms; (f) no geofencing around health facilities. This is a substantive engineering + legal workstream, not a disclaimer [S25].

### 6.6 Privacy basics (derived policy)

- Data minimization: collect only what's needed for the food diary; avoid collecting location, contacts, or health data beyond diet logs.
- Separate privacy policy for consumer health data; transparent retention/deletion; user-initiated deletion; no third-party sharing of health data without opt-in; breach notification procedures; secure storage (Supabase RLS, encryption in transit/at rest) — but security controls are implementation, not legal compliance by themselves.
- Never claim a disclaimer, tech stack, or encryption alone ensures compliance [S22][S24][S25].

---

## 7. Safe wording examples

The wording below is Bloom's own proposed copy — it is not quoted from any source.

Use (general, non-causal, qualified):
- "Based on what you logged today, your total for iron is below the general FDA Daily Value. This is a possible dietary shortfall relative to a general reference, not a diagnosis."
- "Foods that contribute iron: lentils, spinach…"
- "Compared per 100 g, X contributes more iron than Y. Compare equal portions before logging."
- "General information: high doses of iron supplements can be harmful; talk to a clinician or registered dietitian."
- "Your log is incomplete for this day, so we can't estimate totals reliably."

Avoid (diagnostic/prescriptive/definitive):
- "You are iron deficient / low in iron."
- "You need X mg of iron / take a supplement."
- "This food prevents/cures anemia."
- "Your vitamin D is too low — supplement 2000 IU."
- "Based on your log, you are at risk of deficiency."

---

## 8. Validation requirements before launch claims

- Clinician/dietitian (RD) review of all user-facing copy in the "Eat better" flow, nutrient screens, and any supplement-education content; documented sign-off [S26][S27].
- Substantiation file: for each claim, the source(s) relied upon and the reviewer's assessment; update when copy changes [S26].
- Age/sex/life-stage handling: either restrict to a single general adult reference (current approach) or implement validated personalization with clinician review — do not silently apply age/sex-specific DRIs without review [S1][S26].
- Multi-day/usual-intake handling: if claiming "usual intake", implement ≥2 non-consecutive logged days + appropriate statistical handling, or remove usual-intake language [S4].
- Supplement-education content reviewed for accuracy and non-prescriptive framing [S13][S14].
- Privacy/legal review of MHMDA, FTC HBNR, and intended-use framing before launch [S22][S25][S20].
- Post-launch: monitor for user misinterpretation (support tickets, feedback) and revise copy; treat complaints as signals to tighten language [S26].

---

## 9. Proposed engineering policy summary (derived, not sourced)

1. Keep empty-diary → no suggestions/no gap claims.
2. Gate shortfall language on completeness + multi-day coverage + known values.
3. Use FDA DV as the only general reference label in MVP; label it as general reference.
4. Never display UL as a personal limit; education only.
5. Preserve `null` vs `0`; never fill gaps.
6. No new nutrients without form handling + clinician review.
7. Supplement content = general education only; always include "consult a clinician/RD".
8. No personalized dosing, no symptom-based diagnosis, no deficiency claims.
9. Privacy: separate consumer health data policy, opt-in consent, deletion, no sale, breach plan.
10. Clinician/RD sign-off required before any shortfall or supplement-education copy ships.

---

## 10. Unresolved items needing legal/clinical review

- Whether Bloom (direct-to-consumer) is a "vendor of personal health records" under FTC HBNR — confirm with counsel [S22].
- Whether MHMDA applies to Bloom's specific data flows and small-business thresholds — confirm with counsel [S25].
- Whether HIPAA could attach via any planned healthcare-provider or EHR integration — confirm before building [S24].
- Whether any future claim crosses into FDA device regulation — legal review per trigger list [S20].
- Whether to add age/sex-specific reference values — requires clinician review and UX decisions [S1].
- Whether to implement usual-intake statistics (multiple days) — requires methodological review [S4].
- Nutrient set expansion (vitamin A, zinc, etc.) — requires form handling + clinician review [S10][S18].

---

## 11. Sources you could not verify

- None failed in this session; all primary sources listed were retrieved successfully on 2026-11-15. (If a URL is later unreachable, retry once and report the exact failure.)
- Later liveness note (2026-11-15, app build): the NIH ODS fact-sheet URLs published in the in-app vitamin guide follow the standard consumer fact-sheet paths, but an automated HTTP probe from the build machine was refused with a 403 bot check. A 403 is a bot refusal, not a missing page, and the same URLs were retrieved successfully during the research session. Re-verify from an ordinary browser before publishing.

---

*This document is product/evidence research. It is not medical advice and does not ensure regulatory compliance. Compliance determinations require qualified legal and clinical review.*
