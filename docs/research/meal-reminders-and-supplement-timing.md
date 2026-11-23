# Meal reminders & supplement timing — evidence, policy and safe-copy research

**Status:** Research / evidence-policy document. Not medical advice. Not an implementation.
**Audience:** Product (Figma design), engineering, legal, clinical review.
**Date prepared:** 2026-11-16. All access dates for cited sources: 2026-11-16 unless marked otherwise.
**Scope:** What Bloom may say, show and schedule for (a) meal-time food reminders and (b) general supplement/timing education for a US 18+ audience. Food-first. No personalized doses, no diagnosis, no lab inference, no brands, no supplement-to-treat-sleep suggestions.
**Companion files:** [`sources.json`](sources.json) (prior work, sources S1–S29) · [`meal-reminders-sources.json`](meal-reminders-sources.json) (this work, sources M1–M37) · [`../backend/meal-reminder-system-plan.md`](../backend/meal-reminder-system-plan.md) (architecture + notification + Supabase plan).
**Repo conventions referenced:** `src/data/foods.ts` (28-food verified USDA SR-Legacy catalogue), `src/data/nutrients.ts` (canonical units and FDA Daily Values), `src/lib/nutrition.ts` (null-vs-zero), `src/lib/recommendations.ts` (diet/exclusion matching, food roles), `src/lib/dates.ts` (local-date helpers).

**Quoting policy.** Everything below is paraphrased. No unique source URL carries more than 25 words of quoted material across this document, `meal-reminders-sources.json` and the plan document combined. Strings presented as *Bloom copy* are Bloom's own proposed wording, not quotations from any source.

**Evidence labels used throughout.**

| Label | Meaning |
| --- | --- |
| **Supported** | Consistent, adequately supported statement in the cited authoritative source(s). |
| **Limited** | Directional or mixed evidence; a claim can be made only with explicit, specific qualifying language and clinical review, or not at all. |
| **Insufficient / conflicting** | Sources disagree, are of low quality, or explicitly decline to conclude. |
| **Not supported / no evidence located** | The cited sources do not make the claim, and no authoritative support was located. |
| **Product decision** | A Bloom rule chosen by us, not a scientific or legal fact. |

---

## 1. Executive summary — the eight things that decide this feature

1. **There is no evidence for the rules this feature is most likely to want.** A full-text scan of the NIH ODS health-professional fact sheets for magnesium, vitamin D, vitamin B6, vitamin B12, vitamin E, vitamin K, vitamin A and iron returned **no matches** for sleep, insomnia or circadian terms [M1][M7][M9][M10][M11][M14][M15][M16]. There is no source anywhere in this research that supports "B12 in the morning, D in the afternoon, magnesium at night". Those rules must not exist in Bloom, in any form, including as "gentle hints".
2. **Magnesium-for-sleep is the strongest temptation and the weakest evidence.** NCCIH states plainly that there is very little research and not enough rigorous evidence to say whether magnesium supplements are effective for insomnia, citing one low-quality review of three studies and a second review with conflicting findings [M5][M4]. The ODS magnesium health-professional sheet makes no sleep claim at all [M1]. **Magnesium/sleep is BLOCKED.**
3. **Melatonin is defensible only as general education, never as a suggestion to the user.** Evidence is medium for jet lag and limited for shift work; AASM (2017) and VA/DoD (2019) guidelines recommend *against* melatonin for chronic insomnia; long-term safety is not established; supplement content frequently does not match the label [M3][M4]. Any melatonin mention must carry a referral to a clinician or pharmacist.
4. **Vitamin D and sleep quality is the one sleep-adjacent nutrient where a cautious sentence is possible.** A 2022 review of 19 studies with over 18,000 participants suggested possible improvement in sleep quality, with no clear effect on sleep quantity or sleep disorders [M4]. That is a *Limited* result — usable as clearly-labelled general information, never as a promise and never as a reason to take a supplement.
5. **What bedtime is legitimately allowed to constrain is behavioural, not pharmacological.** NHLBI says to avoid heavy or large meals within a few hours of bedtime (a light snack is fine) and to avoid nicotine and caffeine, noting caffeine effects can last up to 8 hours; for shift workers, limit caffeine to the first part of the shift [M6]. Adults need 7–8 hours of sleep [M4]. **The bedtime constraint constrains caffeine and large late meals. It does not create vitamin timing.**
6. **Fat-soluble vitamins with dietary fat is the strongest, cleanest education statement in scope.** Three independent ODS fact sheets support the mechanism: vitamin D absorption is enhanced by fat in the gut although some is absorbed without it [M7]; the digestive tract requires fat to absorb vitamin E [M14]; vitamin K follows the bile and micelle pathway with dietary lipids [M15]. Vitamin A is fat-soluble [M16]. This can be shipped as general education, with an RD review.
7. **Iron education is supportable but the timing rules are softer than they look.** Vitamin C and animal protein enhance nonheme iron absorption; polyphenols in cereals and legumes reduce it; black tea contains substances that bind dietary iron [M11][M12][M13]. But ODS states that calcium's interference with iron "has not been definitively established" and that enhancer/inhibitor effects are attenuated by a typical western diet [M11]. **No hard "wait two hours" rule. No coffee-specific claim** — the sources name tea, not coffee [M13].
8. **The FTC standard is the binding constraint on wording, not the FDA one.** FTC staff guidance requires adequate substantiation for every objective claim *before* dissemination, with competent and reliable scientific evidence — generally RCTs — as the standard for health claims; states that public-health recommendations alone are not sufficient substantiation; and states that vague qualifiers such as "may" or "helps" do not adequately convey limited evidence [M20]. **Practical consequence: for limited-evidence items we do not soften the wording — we either omit the claim or state the evidence limitation explicitly and concretely.** A disclaimer that contradicts the claim is ineffective [M20].

**The one-sentence product rule:** Bloom may say *"here is a food that contributes X"*, *"here is what the evidence generally says about Y"*, and *"talk to your clinician or pharmacist about Z"* — and nothing else.

---

## 2. Evidence matrix (concise)

Claim → source + date → strength → safe product wording → blocked / needs-review flag.

| # | Claim under consideration | Source + date | Strength | Safe product wording (Bloom copy) | Flag |
|---|---|---|---|---|---|
| 1 | Magnesium helps you sleep / "take magnesium at night" | NCCIH magnesium & sleep news [M5] (Jan 2024); NCCIH sleep disorders [M4] (May 2024); ODS magnesium HP [M1] (Jan 6 2026 — no sleep content) | **Insufficient** — very little research; one low-quality 3-study review; one 9-study review with conflicting findings | *No nutrient-benefit wording.* Only: "Magnesium comes from legumes, nuts, seeds, whole grains, green leafy vegetables, milk and yogurt, and some fortified cereals." | **BLOCKED** for any sleep link or supplement suggestion |
| 2 | Melatonin for sleep | NCCIH melatonin [M3] (May 2024); NCCIH sleep disorders [M4] (May 2024) | **Limited** — medium for jet lag, limited/inconclusive for shift work; guidelines recommend against for chronic insomnia; long-term safety unestablished | "Melatonin is a hormone your brain makes in response to darkness. Research supports it most for jet lag; shift-work research is limited and inconclusive. Health guidelines do not recommend it for chronic insomnia. If you are thinking about a supplement, talk to your doctor or pharmacist." | **NEEDS RD/CLINICAL REVIEW** before any shipping copy; **BLOCKED** as a Bloom recommendation |
| 3 | Vitamin D and sleep quality | NCCIH sleep disorders [M4] (May 2024) — 2022 review, 19 studies, >18,000 participants | **Limited** — possible effect on sleep quality; no clear effect on sleep quantity or sleep disorders | "Some research has looked at vitamin D and sleep quality. Results are mixed, and they do not show a clear effect on how much you sleep." | **NEEDS REVIEW** — permitted as general information with the limitation stated; never as a reason to supplement |
| 4 | Vitamin B6 for sleep | ODS B6 HP [M9] (Jun 16 2023) — no sleep content | **No evidence located** | Do not link B6 to sleep at all. Use its general role, food sources and safety note only. | **BLOCKED** |
| 5 | Vitamin B12 for sleep / "B12 in the morning" | ODS B12 HP [M10] (Jul 2 2025) — no sleep content | **No evidence located** | Do not link B12 to sleep or to a time of day. | **BLOCKED** |
| 6 | Time-of-day supplement dosing (any nutrient) | None of the ODS fact sheets reviewed [M1][M7][M9][M10] make a time-of-day recommendation | **No evidence located** | "Any guidance on when to take a supplement should come from your doctor or pharmacist." | **BLOCKED** |
| 7 | Fat-soluble vitamins (A, D, E, K) are absorbed better with dietary fat | ODS vitamin D HP [M7] (Jun 27 2025); vitamin E HP [M14] (Oct 19 2026); vitamin K HP [M15] (Oct 22 2026); vitamin A HP [M16] (Mar 10 2025) | **Supported** (mechanism, consistent across four fact sheets) | "Vitamin A, D, E and K are fat-soluble vitamins — your body absorbs them better when you eat them with a meal that includes some fat, though some vitamin D is absorbed even without it." | **OK to scaffold**; RD review before shipping |
| 8 | Eating vitamin C at the same meal improves iron absorption | ODS iron consumer [M12] (Aug 17 2023) + iron HP [M11] (Sep 4 2025); MedlinePlus iron in diet [M13] (Jan 21 2025) | **Supported** | "Iron from plant foods is easier to absorb when you eat it with something high in vitamin C — for example lentils with orange slices, or spinach with tomatoes." | **OK to scaffold**; RD review |
| 9 | Tea reduces iron absorption | MedlinePlus [M13] (Jan 21 2025) — black tea binds dietary iron; ODS iron HP [M11] — polyphenols in cereals/legumes reduce nonheme iron | **Limited** — mechanism named for tea; ODS notes typical-diet effects are attenuated | "Some plant compounds — including ones in tea, grains and beans — can reduce how much iron your body absorbs." | **NEEDS REVIEW** — no interval, no rule |
| 10 | Coffee/tea timing for iron | ODS iron sheets [M11][M12] and MedlinePlus [M13] do not name coffee | **No evidence located for coffee specifically** | Say "tea" only. Do not generalise to coffee. | **BLOCKED** for coffee-specific wording |
| 11 | Calcium taken at the same time reduces iron absorption | ODS iron HP [M11] (Sep 4 2025) — "might", "not definitively established", attenuated by typical diet; ODS iron consumer [M12] | **Insufficient / conflicting** | "Some evidence suggests calcium can interfere with iron absorption, but the effect is not firmly established and is usually small in a typical diet. If you take iron and calcium supplements, a pharmacist can tell you how to space them." | **NEEDS REVIEW** — no timing rule for foods |
| 12 | Supplements can interact with medicines | ODS iron [M11][M12], B6 [M9], B12 [M10], magnesium consumer [M2]; NCCIH melatonin [M3]; ODS FAQ [M36] | **Supported** | "Supplements can interact with medicines — for example with levothyroxine, levodopa, some antibiotics and blood thinners. If you take any medicines, talk to your doctor or pharmacist before starting a supplement, and tell them about everything you take." | **OK** — education only; never assume the user's medication list |
| 13 | High-dose supplement harms (B6 neuropathy, iron toxicity in children, vitamin D upper limit) | ODS B6 HP [M9]; ODS iron HP [M11]; ODS vitamin D consumer [M8] (Nov 8 2022) | **Supported** | "Large doses of vitamin B6 taken over time can damage nerves, and many products contain B6, so intake can add up. Iron supplements are dangerous for children — keep them out of reach. These are general safety facts, not personal limits." | **OK** as education; **never** display as a personal ceiling |
| 14 | Magnesium from food is safe; the upper limit applies only to supplements/medicines | ODS magnesium consumer [M2] (Mar 22 2021); NCCIH [M5] | **Supported** | "Magnesium in food is not a concern. Very high doses from supplements can cause stomach upset and cramping." | **OK**; do not show 350 mg as a personal limit |
| 15 | Avoid a large meal and caffeine before bed; adults need 7–8 hours | NHLBI healthy sleep habits [M6] (Mar 24 2022); NCCIH sleep disorders [M4] | **Supported** (behavioural guidance) | "For a calmer night, try to avoid a large meal within a few hours of bed — a light snack is fine. Caffeine is a stimulant and can stay active in your body for up to about 8 hours. Adults need at least 7 to 8 hours of sleep each night to be well rested." | **OK** — this is what the bedtime constraint is for |
| 16 | "You are deficient" / "you must catch up" / deficit framing | NCI food record primer [M34]; prior research §2 [S1][S2][S4] | **Not supported** — a single self-reported record cannot establish usual intake, let alone clinical deficiency | Never. Same-day opportunities may say "a food that contributes X" and may show general-reference progress only. | **BLOCKED** |
| 17 | Unknown nutrient values / unlogged meals mean zero | Repo convention: `src/lib/nutrition.ts` (`null` ≠ `0`); prior research §4 [S10][S12] | **Product decision** (data integrity) | "We only report what the source database actually provides. Unknown stays unknown." | **OK** — never round unknown to zero |
| 18 | "Allergen-free" / "safe for you" | The 28-food catalogue carries **only** explicit preference tags (`dairy`, `eggs`, `fish`, `peanuts`, `treeNuts`, `gluten`, `meat`); absence of a tag is not an allergen declaration | **Not supported** — allergen metadata is a known gap | "Based on the exclusions you set" — never "allergen-free", never "safe for you", never "contains no …" | **BLOCKED** until allergen metadata exists |
| 19 | FDA intended-use framing for a US 18+ food app | FDA general wellness final guidance [M19] (Jan 2026, content current 2026-01-06); FDA label claims [M17] and structure/function [M18] (both content current 2024-03-28) | **Regulatory fact** | "Bloom helps you log food and see general nutrient reference progress." No diagnosis, treatment, mitigation, prevention or cure language. | **LEGAL REVIEW** before launch |
| 20 | Claim substantiation standard that governs our copy | FTC health products compliance guidance [M20] (accessed 2026-11-16) | **Regulatory fact** | Internal rule: no objective health-benefit claim ships without documented substantiation; vague qualifiers are not adequate disclosure; implied claims count. | **LEGAL REVIEW** — this is why rows 1–5 are blocked rather than softened |

### 2.1 Scaffold now vs. blocked — explicit split

**Scaffoldable now (still subject to RD + legal review before the copy ships to users):**

- Food-contribution wording computed from the verified catalogue, with units, serving labels and source provenance.
- General-reference progress against the FDA Daily Value, labelled "general reference", never a target.
- Fat-soluble-vitamin-with-fat education (§ row 7).
- Vitamin-C-with-iron education (row 8) and the general polyphenol/tea note (row 9).
- Medication-interaction caution (row 12) and high-dose safety education (rows 13, 14).
- Behavioural bedtime guidance: large meals, caffeine, light, 7–8 hours (row 15).
- All reminder scheduling, notification and privacy mechanics (see the plan document) — these carry no health claims.

**Blocked — must not be scaffolded, not even behind a flag:**

- Any nutrient→sleep benefit statement for magnesium (row 1) or B6/B12 (rows 4, 5).
- Any time-of-day supplement instruction (row 6).
- Any supplement suggestion, dose, timing or brand for any user (all rows; scope rule).
- Deficit framing, "must catch up", "you're low in X", "catch up on your iron" (row 16).
- Coffee-specific iron timing rules (row 10) and hard calcium/iron spacing rules for foods (row 11).
- Allergen-free or "safe for you" statements (row 18).
- Any statement that a notification was delivered when only a preview was produced (plan doc §6.12).

---

## 3. Sleep, bedtime and supplement-timing evidence in detail

### 3.1 Magnesium — the case we could not make

**What the sources say.** NCCIH's dedicated note on magnesium and sleep disorders states there is very little research and not enough rigorous scientific evidence to determine whether magnesium supplements are effective, and that one 2021 review of three studies with 151 participants suggested possible help with sleep-onset latency in older adults but that the reviewers judged the studies low quality and inadequate for making decisions; a second 2022 review of nine studies with 7,582 participants found conflicting findings, with the authors calling for larger well-designed trials running longer than 12 weeks [M5]. The NCCIH sleep-disorders fact sheet repeats the same position and adds that the magnesium upper limit applies to supplements and medicines [M4].

**What the ODS sheets say.** The ODS magnesium health-professional sheet was updated on 6 January 2026 and contains **no sleep claim**; its interaction section lists bisphosphonates, some antibiotics, diuretics and reflux medicines, plus very high zinc doses interfering with magnesium [M1]. The consumer sheet (updated 22 March 2021) lists food sources, notes that magnesium from food is not harmful, and sets a 350 mg adult upper limit that applies **only** to supplements and medicines [M2].

**Assessment: Insufficient.** There is no version of "magnesium before bed supports sleep" that Bloom can ship, with or without qualifiers, because the FTC guidance says vague qualifiers are not adequate disclosure of limited evidence [M20] and an ODS-grade source declines to make the claim at all [M1]. If the owner wants the topic covered, the honest form is a **"what the evidence says" card**, not a tip:

> "Magnesium and sleep: what the research says. There is very little research on magnesium supplements for sleep, and the reviews that exist disagree with each other. Big, well-designed studies lasting more than about three months have not been done. If sleep is a concern for you, talk to your doctor or pharmacist — including about any supplement you are considering."

That copy states the limitation and refers out. It makes **no** claim that magnesium helps.

### 3.2 Melatonin — defensible as education only

NCCIH reports that melatonin may help with jet lag (medium-sized reviews), delayed sleep-wake phase disorder and some sleep disorders in children, and that practice guidelines from AASM (2017) and VA/DoD (2019) recommend **against** melatonin for chronic insomnia; that long-term safety is not established; that short-term use appears safe for most adults; that the supplement market has widespread label inaccuracy, including serotonin contamination and gummy products ranging from 74% to 347% of the labelled amount; and that people with epilepsy or on blood thinners need medical supervision [M3][M4].

**Assessment: Limited, condition-specific, not applicable to the general Bloom user.** Ship as education with a referral; never as "consider melatonin for your sleep". The condition-specific framing (jet lag, shift work) is also the reason the "shift work" meal-schedule mode is a *scheduling* feature and not a melatonin feature.

### 3.3 Vitamin D — the one permissible sleep-adjacent sentence

NCCIH's sleep-disorders sheet records a 2022 review of 19 studies with over 18,000 participants suggesting vitamin D may help improve sleep quality, while its effect on sleep quantity and on sleep disorders is not clear [M4]. The ODS vitamin D health-professional sheet (27 June 2025) contains no sleep content and states that the expert committee found the evidence inadequate or too contradictory to conclude effects on a long list of health outcomes other than bone health [M7].

**Assessment: Limited.** One defensible sentence exists and it must name the limitation:

> "Vitamin D and sleep: some research has found a possible link with sleep quality, but the reviews disagree, and there is no clear effect on how much you sleep. Vitamin D is also a fat-soluble vitamin — your body absorbs it better when you eat it with a meal that contains some fat."

### 3.4 Vitamin B6 and vitamin B12 — nothing

Neither the ODS B6 sheet (16 June 2023) nor the B12 sheet (2 July 2025) mentions sleep, insomnia or circadian rhythm [M9][M10]. B6's documented safety profile (chronic high doses causing sensory neuropathy, adult upper limit 100 mg/day across food and supplements) and B12's (no upper limit established, sharp absorption fall-off at high doses, interactions with gastric acid inhibitors and metformin) are general education and are *not* sleep education [M9][M10].

**Assessment: No evidence located. BLOCKED.** Any "B12 in the morning" or "B6 for a calmer evening" line is invented. This is the single most likely way this feature introduces a fabricated claim, so it is listed as an explicit prohibition (§10).

### 3.5 What bedtime *is* allowed to constrain

This is the load-bearing distinction for the whole feature.

**Allowed (behavioural, guideline-level) [M6][M4]:**
- Avoid heavy or large meals within a few hours of bedtime; a light snack is acceptable.
- Avoid nicotine and caffeine; caffeine effects can last up to 8 hours, so a late-afternoon coffee can make it hard to fall asleep.
- Avoid intense exercise and bright artificial light in the hour before bed.
- Keep the bedroom quiet, cool and dark; keep a consistent sleep schedule.
- Shift workers: limit caffeine to the first part of the shift.
- Most adults need 7–8 hours of sleep.

**Not allowed:** any statement that a nutrient, a pill or a food must be taken at a particular hour to help sleep.

**Design consequence.** The plan document (§6.9) therefore makes bedtime the primary constraint on **notification windows** and on **caffeine-heavy / large-late-meal advice**, and forbids it from producing time-of-day vitamin instructions.

### 3.6 The "increasingly direct later in the day" rule, made precise

The owner-confirmed product rule is that tone may become more concrete later in the day, meaning **more specific dinner-food actions** — not more urgency, more frequency, risk language, or pill promotion. Operationally:

| Allowed to escalate with meal order | Never allowed to escalate |
|---|---|
| More specific food suggestions ("baked sweet potato with avocado and cooked broccoli" → "add olive oil to the broccoli and a glass of water with it") | More urgent verbs ("last chance", "you still need…", "don't miss out") |
| More concrete preparation steps and timing of the meal itself | More frequent notifications (frequency is capped separately, §6.10) |
| A single concrete dinner-food action per opportunity | Any risk, deficiency, deficit or health-warning language |
| Pointing at the *catalogue* foods the user already has | Any mention of supplements, pills, doses or products |
| Reminding what is *already logged* for that meal | Any statement about what the user needs to "catch up" on |

---

## 4. Fat-soluble vitamins and meals that contain fat

**Evidence — Supported (mechanism), consistent across four ODS fact sheets.**
- Vitamin D is a fat-soluble vitamin; fat present in the gut enhances its absorption, although some is absorbed even without dietary fat; absorption depends on the gut's ability to absorb fat [M7].
- Vitamin E is fat-soluble and the digestive tract requires fat to absorb it, so fat-malabsorption disorders raise the risk of inadequacy [M14].
- Vitamin K is fat-soluble and, like dietary lipids and other fat-soluble vitamins, is incorporated into mixed micelles via bile and pancreatic enzymes and absorbed by the small intestine [M15].
- Vitamin A is fat-soluble; its upper limit applies only to preformed retinol, not carotenoids [M16].

**Safe product wording.**
> "Vitamin A, D, E and K are fat-soluble vitamins — they need dietary fat to be absorbed well. Eating them alongside a meal with some fat — a little oil, avocado, nuts, or a dairy food — can help your body take them up. Some vitamin D is absorbed even without fat in the meal."

**Constraints that follow from the repo's own data.**
- Bloom's catalogue carries **no vitamin A, E or K values** (`src/data/nutrients.ts`). The app therefore cannot say "this food provides vitamin A" — it may only give the *general* fat-soluble education. Any line implying a per-food contribution of a nutrient the catalogue does not carry is a fabrication.
- The catalogue *does* carry vitamin D (milk 1.2 mcg/100 g, egg 2.2 mcg/100 g) and magnesium, and the food set includes avocado, almonds, peanut butter and sunflower seed kernels, which are the natural carriers for "add some fat" advice.
- The catalogue's foods are already `null` where USDA has no row (for example light tuna has no vitamin D row) — the planner must never treat that as zero (§5, plan §4.4).

---

## 5. Iron absorption — general education only

**Evidence summary.**

| Factor | Direction | Source | Strength |
| --- | --- | --- | --- |
| Vitamin C (ascorbic acid) | enhances nonheme iron absorption | [M11][M12][M13] | Supported |
| Meat, poultry, seafood (heme iron) | enhances nonheme iron absorption | [M11][M12][M13] | Supported |
| Phytate (grains, beans) | reduces absorption | [M11] | Supported (mechanism) |
| Polyphenols in cereals, legumes | reduces absorption | [M11] | Supported (mechanism) |
| Black tea | binds dietary iron so the body cannot use it | [M13] | Limited (named for tea only) |
| Coffee | **not addressed** by the sources reviewed | [M11][M12][M13] | No evidence located |
| Calcium | might reduce both heme and nonheme bioavailability, effect not definitively established, attenuated in a typical diet | [M11][M12] | Insufficient / conflicting |

**Safe product wording.**
> "Iron from plant foods is easier to absorb when you eat it with something high in vitamin C — citrus, strawberries, tomatoes, broccoli — or with meat, poultry or seafood. Some plant compounds, including ones in tea, grains and beans, can reduce how much iron your body absorbs. If you take iron and calcium supplements, a pharmacist can tell you how to space them out."

**Hard prohibitions.**
- No "wait an hour", "wait two hours", "leave a gap between tea and your iron-rich meal" rule. The sources support direction, not intervals, and the ODS sheet explicitly says typical-diet effects are attenuated [M11].
- No coffee-specific wording — the reviewed sources name tea only [M13].
- Never "your iron is low", "you need more iron", or any instruction to take iron.
- Never an upper limit as a personal ceiling: the iron upper limit (45 mg/day for adults) exists, but it is general educational context, and iron supplement overdose is a real hazard that warrants a plain safety statement — "Iron supplements are one of the most common causes of serious poisoning in young children. Keep them out of reach and sight of children" [M11][M12].

---

## 6. Medication caveats — the one safety note we must always be able to show

**Evidence — Supported.** ODS documents specific, named interactions: iron with levodopa, levothyroxine and proton pump inhibitors [M11][M12]; magnesium with bisphosphonates, antibiotics, diuretics and reflux medicines [M2]; vitamin B6 with several anti-epileptics and theophylline [M9]; vitamin B12 with gastric acid inhibitors and metformin [M10]; vitamin D with orlistat and related products [M8]; melatonin with blood thinners and with epilepsy [M3]. The ODS FAQ tells readers to tell their doctor, pharmacist and other providers about every supplement and medicine they take [M36].

**Safe product wording.**
> "Supplements can interact with medicines — for example with levothyroxine, levodopa, some antibiotics and blood thinners. If you take any medicines, talk to your doctor or pharmacist before starting a supplement, and tell them about everything you take. This app does not know your medicines and cannot give personal advice."

**Rules that make this safe by construction.**
- Never infer, assume, or "reasonably suggest" that the user takes any medicine, has any condition, is pregnant, or has any symptom.
- Never present an interaction list as a personalised risk list. The list is a general education panel.
- Always reachable from any supplement/timing content; the referral line is mandatory, not optional.

---

## 7. Regulatory framing — FDA and FTC

### 7.1 What FDA's general-wellness guidance does and does not cover

FDA's final guidance *General Wellness: Policy for Low Risk Devices* (January 2026; content current 6 January 2026) explains that software intended for maintaining or encouraging a healthy lifestyle that is unrelated to the diagnosis, cure, mitigation, prevention or treatment of a disease or condition is not a device [M19]. The same page states the guidance **does not apply** to drugs, biologics, dietary supplements, foods or cosmetics regulated by other FDA centers [M19].

**Consequence for Bloom:** because Bloom is a food application, its content is governed primarily by **food labeling rules** [M17][M18] and **FTC advertising law** [M20], not by the device guidance. The general-wellness *framing* is still the right mental model for the product: intended use is "log food, see general nutrient reference progress, get food ideas" — nothing about a disease, a diagnosis, a treatment decision or a risk score.

### 7.2 The claim taxonomy Bloom must write against

FDA's label-claims page defines three categories and draws the line explicitly [M17]:
- A **health claim** requires both a substance and a disease or health-related condition. A statement missing either component is not a health claim.
- Statements about the role of dietary patterns or general categories of foods in maintaining good health are **dietary guidance**, not health claims — and must be truthful and not misleading.
- **Structure/function claims** describe the role of a nutrient affecting the *normal* structure or function of the body and may not explicitly or implicitly link the effect to a disease or to a state of health leading to a disease. For supplements they need substantiation, an FDA notification, and the standard disclaimer that FDA has not evaluated the claim and that the product is not intended to diagnose, treat, cure or prevent disease; for conventional foods FDA requires no notification and no disclaimer [M18].

**Bloom's practical rules.**
- "Lentils contribute iron" — dietary guidance, no disease component, truthful and non-misleading. **Allowed.**
- "Lentils help prevent iron-deficiency anaemia" — substance + disease. **Blocked.**
- "Magnesium supports normal nerve and muscle function" — structure/function framing, no disease. **Allowed as general education** (ODS describes magnesium's role in muscle and nerve function, blood sugar and blood pressure regulation [M2]).
- "Magnesium helps you sleep" — a condition-linked benefit that ODS declines to make [M1] and that the FTC standard will not support [M20]. **Blocked.**

### 7.3 The FTC standard that actually decides our wording

FTC staff guidance requires advertising to be truthful and not misleading and requires adequate substantiation for all objective claims conveyed expressly **or by implication**, held **before** dissemination; health claims need competent and reliable scientific evidence, generally from randomized controlled human clinical trials [M20]. Three specific passages drive Bloom's editing rules:

1. **Public-health recommendations alone are not substantiation** [M20]. So "NIH says so" is not a licence — every claim needs the underlying evidence, not the recommendation.
2. **Vague qualifiers are inadequate** [M20]. "May help", "helps", "promising", "preliminary" do not disclose the state of the science. Therefore limited-evidence items are **omitted**, not hedged.
3. **The net impression governs and implied claims count**; a disclaimer that contradicts the claim is ineffective [M20]. Therefore a card that shows a big "Better Sleep" headline with a small caveat is deceptive even if every sentence is individually defensible — the *design* carries the claim.

### 7.4 What must be reviewed before production claims ship

| Gate | Applies to | Reviewer | Status |
| --- | --- | --- | --- |
| Evidence-to-copy trace for every user-facing sentence | all copy in this feature | Research (done for this doc) | Complete for this document |
| Registered dietitian / clinician sign-off | all nutrient education sentences, all sleep-adjacent copy, all safety copy | RD or clinician | **Not started — required** |
| Legal review of intended use and claim classification | all copy and all notification payloads | Counsel | **Not started — required** |
| Legal review of privacy obligations (HBNR, MHMDA) — carried over from the prior research | schedule, consent and notification data flows | Counsel | **Open, unchanged** |
| Substantiation file (claim → source → evidence strength → reviewer sign-off) | each shipped claim | Research + RD | **To be created** |

**What can be scaffolded before review:** the mechanism, the state machine, the scheduler, the transport adapters, the payload privacy model, the audit trail, and copy held in a versioned registry that is **not yet rendered to users**. The registry version can ship; the copy cannot.

---

## 8. Copy and state inventory (input for the Figma design)

### 8.1 Notification permission & consent states

The web and native APIs disagree in vocabulary, so the UI must normalise them. Mapping is from the Apple `UNAuthorizationStatus` enumeration [M24], the Apple authorization-options documentation [M26], the Apple permission article [M25], and the web Notifications API's permission model and secure-context/gesture requirements [M21].

| UI state | Web mapping (`Notification.permission`) | Native mapping | What the user sees | What Bloom may claim |
| --- | --- | --- | --- | --- |
| `unsupported` | API absent or not a secure context | n/a (web only) | "This browser can't show notifications." Link to in-app use | Nothing about delivery |
| `off` | `default`, and no schedule saved | `notDetermined` | Reminders are off. Set your meals first | "Reminders are off" |
| `pending` | dialog open, `default` | `notDetermined` while the sheet is up | OS/browser permission sheet is showing | "Waiting for your choice" |
| `granted` | `granted` | `authorized` | "Reminders are on." | "Reminders are on" |
| `granted_provisional` | n/a | `provisional` | "Reminders are on, quietly — they won't buzz." | "Reminders are on (quiet)" |
| `denied` | `denied`, never granted | `denied`, never granted | "Notifications are blocked for Bloom." + how to re-enable per browser/OS | "Notifications are blocked" |
| `revoked` | `denied`, previously `granted` | `denied`, previously `authorized` | "Notifications were turned off." + re-enable instructions | "Notifications were turned off" |
| `preview_only` | n/a | n/a | "Preview only — notifications aren't switched on yet." | **"Preview only" only. Never "sent", "scheduled" or "will remind you"** |

**Consent sub-states (orthogonal to permission):**
- `not_requested` — the consent copy has not been shown.
- `requested` — the consent panel has been shown at least once.
- `granted` — a consent row exists for the current policy version.
- `stale` — a consent row exists for an **older** policy version; the new panel must be shown before any new reminder set.
- `revoked` — a consent row records revocation; reminders stop immediately.

**The hard gate (product rule, binding):** reminders remain OFF until **both** a schedule is saved **and** an explicit consent row exists for the current consent version. Missing either ⇒ no permission prompt, no notification request, no scheduled job, and no "you'll be reminded" language anywhere in the UI.

### 8.2 Schedule editor states

| State | Trigger | UI treatment |
| --- | --- | --- |
| `empty` | no schedule yet | "Add your meals" — the only enabled action |
| `editing` | schedule open for edit | Rows of named meals with times; add / remove / reorder |
| `saved` | persisted | Show the next 3 opportunities with local times and the timezone label |
| `invalid_time` | a time is missing or malformed | Inline error on the row; save disabled |
| `duplicate_time` | two meals at the same wall-clock time | Inline warning; the user may keep both (e.g. small snack + main) — do not block, but do not create two identical reminders; see plan §6.10 |
| `crosses_midnight` | a meal's time is earlier in the day than the previous one | Badge "next day" on that row; confirm explicitly — this is the shift-worker / late-dinner case |
| `inside_quiet_hours` | reminder time falls in the user's quiet window | Warning with one-tap "remind me after quiet hours instead"; do not silently move it |
| `too_close` | two reminders less than 30 minutes apart | Warning + suggest merging, because duplicate-time notifications are a hard-capped failure mode |
| `reminder_before_now` | a newly set meal's reminder time is already in the past today | Note: "starts tomorrow" — do not create a retroactive catch-up |
| `changed` | unsaved edits exist | Show "unsaved changes"; opportunities shown are stale until saved |

**Per-row fields for Figma:** meal name (user-authored, free text), role label (user-chosen or from the standard set `breakfast / lunch / dinner / snacks`), local time, reminder lead time (default 60 minutes), enabled toggle, day-offset badge.

### 8.3 Quiet hours, snooze, skip and pause

| Concept | State values | Rules |
| --- | --- | --- |
| Quiet hours | `off`, `configured`, `active_now`, `overridden_once` | Reminders inside the window are suppressed, not deferred. A one-time override is allowed per opportunity and is recorded. |
| Snooze | `available`, `snoozed`, `snooze_expired` | At most **one** snooze per opportunity, with a fixed offset (default 30 minutes). A snoozed reminder may not cross into quiet hours or past bedtime. |
| Skip | `skipped` | No further opportunity for that meal today. The meal can still be logged manually. |
| Pause | `paused`, `resumed` | A global pause suspends all reminders immediately, cancels pending jobs, and shows exactly what was cancelled. Pause state is per user and persists across devices. |
| Per-meal disable | `disabled` | A meal row can be switched off without removing it from the schedule. |

### 8.4 Stale, offline and clock states

| State | Detection | Behaviour |
| --- | --- | --- |
| `offline` | `navigator.onLine === false`, or a failed fetch | Do not schedule or deliver. Show "You're offline — we'll catch you when you're back." |
| `stale_plan` | the plan's `scheduleRevision` no longer matches the current schedule | Cancel the pending job, regenerate, and never deliver the stale payload (plan §6.7) |
| `stale_catalogue` | the plan's `catalogueVersion` is behind the published catalogue | Re-plan before the next opportunity |
| `stale_consent` | the consent row is revoked or its version is older than the current policy version | Stop immediately; show the consent panel |
| `stale_permission` | permission changed away from `granted` | Stop; move the UI to `denied` or `revoked` |
| `clock_skew` | device clock differs from server time by more than 5 minutes | Suppress delivery, show "Your device time looks off — check your settings", re-sync from the server |
| `past_due` | the job's time passed while the app was closed | Drop it. **Never** deliver a catch-up after the bedtime boundary (plan §6.8) |

### 8.5 No-suitable-food states

| State | Cause | Behaviour |
| --- | --- | --- |
| `no_candidate` | no catalogue food matches the meal role after diet + exclusion filters | **Do not notify.** Show an in-app empty state offering "Add your own food" instead of a fabricated suggestion |
| `all_excluded` | every candidate is filtered by the user's exclusions | Same as above, with the reason stated: "Everything we have for that meal is in your exclusions" |
| `insufficient_data` | the day has no logged entries and no exclusions set | Offer general education only; no food suggestion (matches the existing "empty diary ⇒ no suggestions" rule in `src/lib/recommendations.ts`) |
| `insufficient_coverage` | the meal's nutrient coverage is unknown for the chosen foods | Say what is known and say plainly what is not — never silently substitute |

### 8.6 Already-logged states

| State | Behaviour |
| --- | --- |
| `already_logged` | The meal slot already has entries today ⇒ suppress the opportunity entirely. No notification, no card. |
| `partially_logged` | The slot has some entries ⇒ the opportunity becomes a *completion* idea, not an addition, and must not repeat a food already logged. |
| `meal_marked_done` | The user explicitly marked the meal done ⇒ suppress, permanently for that occurrence. |

### 8.7 Tone staging by configured meal order (not clock urgency)

| Stage | Condition | Tone | Example shape (Bloom copy) |
| --- | --- | --- | --- |
| `first_meal` | first planned meal of the day | Inviting, plain | "Your meal idea is ready." |
| `mid_day` | a meal in the middle of the configured order | Practical, slightly more specific | "Your meal idea is ready — plus one small thing to add." |
| `last_meal` | the last planned meal before bedtime | Concrete and specific about the *food* | "Your meal idea is ready — here's the full plate." |
| `final_meal` | the last meal AND within the bedtime window | Calm, no urgency, no push toward supplements | "Your meal idea is ready." + optional bedtime education card in-app |

**Never used:** "last chance", "before it's too late", "you need to make up for", "don't miss", any countdown, any red/urgent styling, any supplement mention. The staging key is the **configured meal order and the number of planned meals remaining**, never the wall clock.

### 8.8 In-app surfaces the Figma pass will need

1. Notification permission & consent card (states §8.1).
2. Schedule editor (states §8.2) — named meals, times, lead time, quiet hours, bedtime.
3. Reminder opportunities list / today's opportunities (states §8.5, §8.6).
4. Meal opportunity detail card — food suggestion + nutrient contribution + provenance (§9).
5. Bedtime education card (§10).
6. Supplement education sheet (general only; medication caveat always attached).
7. Empty / suppressed / stale states, including "why you didn't get a reminder".

---

## 9. Sample copy — private lock-screen payload + safe in-app detail

**Privacy rule (binding, owner-confirmed):** the lock-screen payload contains **no food, no nutrient, no meal name and no health content**. It says only that an idea is ready. Details appear only after the user opens the app.

### 9.1 Lock-screen payload (private, generic)

| Meal | Title | Body | Notes |
| --- | --- | --- | --- |
| Morning | `Bloom` | `Your meal idea is ready` | The payload is identical for every meal; the arrival time is the only differentiator |
| Lunch | `Bloom` | `Your meal idea is ready` | Same payload — no "lunch", no "dinner", no time-of-day label |
| Dinner | `Bloom` | `Your meal idea is ready` | Same payload |

**Two payload tiers (a design decision the primary should pick):**

- **Tier A — owner-confirmed style.** Title `Bloom`, body `Your meal idea is ready`. Reveals only that a meal idea exists.
- **Tier B — maximum privacy.** Title `Bloom`, body `Open Bloom for a food idea`. Reveals nothing at all.

**Honest caveat for the design review:** the *arrival time* of the notification already reveals the approximate meal time, and a regular pattern of arrivals reveals the user's schedule. Tier B removes the content signal but not the timing signal; the only real mitigation for timing is the user's own quiet hours. Bloom should not claim Tier B is "anonymous".

**Payload contents that are allowed (and only these):** a generic title, a generic body, an opaque opportunity id, and a deep link into the app. No food name, no nutrient, no portion, no calorie, no meal name, no "you are low in…", no supplement name, no brand, no health term of any kind. Transport-level payloads must be identical for all meals and all users' meals.

### 9.2 In-app detail for each meal (safe food and nutrient detail)

All nutrient numbers below come from the 28-food verified catalogue (`src/data/foods.ts`) at the catalogue's own household serving, with `null` treated as unknown, and all wording is Bloom's own.

**Morning — breakfast**
> **Breakfast idea: oatmeal with banana.**
> Oatmeal, cooked (1 serving, 234 g) with 1 medium banana (118 g).
> From the USDA FoodData Central source values, this pair contributes folate and iron from the oatmeal, and vitamin C from the banana. Vitamin C can help your body absorb iron from plant foods — so a fruit alongside an iron-containing meal is a simple pairing.
> Sources: USDA FoodData Central, SR Legacy (April 2018). Values are estimates for the listed portions and will vary with the food you actually eat.

**Midday — lunch**
> **Lunch idea: chickpeas, greens and orange.**
> Chickpeas, cooked (1 serving, 82 g), with raw spinach (1 cup, 30 g) and 1 medium orange (131 g).
> From the source values, chickpeas and spinach contribute iron and folate, and the orange contributes vitamin C — which helps with absorption of iron from plant foods. These are general reference values, not a personal target, and they describe only what you eat.
> Sources: USDA FoodData Central, SR Legacy (April 2018).

**Evening — dinner**
> **Dinner idea: baked sweet potato with avocado and broccoli.**
> Sweet potato, baked in skin (1 medium, 114 g), avocado (half, 100 g) and cooked broccoli (1 serving, 91 g).
> From the source values, sweet potato and broccoli contribute folate, and avocado adds fibre and vitamin C.
> A general note on fat-soluble vitamins: vitamins A, D, E and K are absorbed better when you eat them with a meal that contains some fat — a little oil on the vegetables, or the avocado alongside. Some vitamin D is absorbed even without fat in the meal.
> Sources: USDA FoodData Central, SR Legacy (April 2018).

**Why these three are shaped this way.**
- Each uses **only** foods and serving sizes already in the catalogue, so no value has to be invented.
- Each names a **food contribution**, never a **user need**: no "your iron is low", no "you need more folate".
- Each attaches the **source and the caveat** that values are estimates for the listed portion.
- Each offers **one concrete food action** — the fat pairing for dinner, the fruit pairing for the others — which is the "increasingly direct later in the day" behaviour expressed as a food action rather than urgency.
- The dinner card's fat-soluble note is general education and is **not** attached to a specific nutrient value, because the catalogue carries no vitamin A, E or K data.

**What must never appear in these cards:** "deficient", "low in", "short of", "must catch up", "you're missing", "aim for X mg", "take a supplement", any brand, "clinically proven", "boosts", "detox", "heals".

---

## 10. Bedtime and sleep education wording (cautious, sourced)

**The card (in-app, after the user opens the app):**

> **A calmer evening**
> • Try to avoid a large meal within a few hours of bedtime. A light snack is fine.
> • Caffeine is a stimulant — coffee, tea, cola and chocolate all count — and its effects can last up to about 8 hours, so a late-afternoon cup can make it harder to fall asleep at night.
> • Keep the hour before bed quiet: avoid intense exercise and bright artificial light.
> • Adults need at least 7 to 8 hours of sleep each night to be well rested.
>
> **If you are thinking about supplements for sleep**
> Some people ask about magnesium or melatonin. The research on magnesium and sleep is very limited and the reviews disagree with each other. For melatonin, the clearest evidence is for jet lag; the research on shift work is limited and inconclusive, and health guidelines do not recommend it for chronic insomnia. Long-term safety of melatonin supplements is not established, and product labels are often inaccurate.
> Supplements can interact with medicines. Please talk to your doctor or pharmacist before starting any supplement, and tell them about everything you take.

**Claim-by-claim provenance.**

| Sentence | Source | Strength |
| --- | --- | --- |
| avoid a large meal within a few hours of bed; a light snack is fine | NHLBI [M6] | Supported (behavioural guidance) |
| caffeine is a stimulant; effects can last up to 8 hours | NHLBI [M6] | Supported |
| avoid intense exercise and bright artificial light before bed | NHLBI [M6] | Supported |
| most adults need about 7–8 hours of sleep | NCCIH [M4] | Supported |
| research on magnesium and sleep is very limited and reviews disagree | NCCIH [M4][M5] | Insufficient — stated as a limitation |
| melatonin evidence clearest for jet lag; shift-work evidence limited and inconclusive; guidelines do not recommend for chronic insomnia | NCCIH [M3][M4] | Limited, correctly bounded |
| long-term melatonin safety not established; labels often inaccurate | NCCIH [M3] | Supported |
| supplements can interact with medicines | ODS [M2][M9][M10][M11][M12]; NCCIH [M3]; ODS FAQ [M36] | Supported |

**No sentence in this card claims that any nutrient improves sleep.** That is the whole point: the card is about behaviour and about honest limits, and it routes the user to a human for anything further.

---

## 11. Prohibited wording (copy review checklist)

Absolute bans, checked on every user-facing string in this feature:

1. Deficiency, inadequacy or status language about the user — "deficient", "low in", "short of", "at risk of deficiency", "your levels are low".
2. Catch-up or deficit framing — "must catch up", "make up for", "you're missing", "catch up on your iron", "you skipped yesterday".
3. Any nutrient → sleep benefit claim (all nutrients).
4. Any time-of-day supplement instruction.
5. Any dose, any product, any brand, any supplement recommendation.
6. Any disease, condition or symptom reference, including "fatigue", "immunity", "energy", "recovery", "stress".
7. Allergen-free / "safe for you" / "contains no …" statements.
8. Any statement implying a notification was delivered while in preview mode.
9. Any personal ceiling presented as the user's limit (upper levels are education only).
10. Any implication that the app knows the user's medicines, symptoms, blood results or diagnoses.

---

## 12. Open questions for the primary and for clinical review

| # | Question | Who answers | Blocking? |
| --- | --- | --- | --- |
| 1 | Lock-screen payload: Tier A ("Your meal idea is ready") or Tier B ("Open Bloom for a food idea")? | Owner | Blocking for Figma |
| 2 | Should the meal name (user-authored) appear on the *in-app* opportunity card? Recommendation: yes, it is user-authored and not health data | Primary | Blocking for Figma |
| 3 | Default lead time confirmed at 60 minutes before the meal? | Owner | Blocking for Figma |
| 4 | Is "up to 3 opportunities per day" the right initial cap, and is 1 per meal the right per-meal cap? | Owner | Blocking for Figma |
| 5 | Snooze offset default (30 minutes suggested) and whether one snooze is enough | Owner | Blocking for Figma |
| 6 | Do we show a bedtime "education" card at all, or only the behavioural line? Recommendation: show it, it is the only honest sleep content we have | Primary + RD | Blocking for Figma |
| 7 | Does the app ever name a *meal role* (breakfast/lunch/dinner) it inferred, or only the user's own name? Recommendation: only the user's own name; roles are labels, not inferences | Primary | Blocking for Figma |
| 8 | Is the magnesium "what the research says" card (in §3.1) wanted, given it names a supplement Bloom otherwise never mentions? | Owner + RD | Not blocking |
| 9 | Whether to add an allergen metadata source before any meal-reminder feature ships | Owner | Blocking for allergen claims, not for the feature |
| 10 | Whether the 28-food catalogue is large enough to serve three meals a day without repetition — the planner must avoid repeating the same food or nutrient across a day, and 28 foods is tight | Engineering + Primary | Blocking for the ranking rule |

---

## 13. Sources — what was fetched, and what was not verified

**Verified in this session (fetched 2026-11-16):** all sources M1–M34 and M37 are listed with URL, publisher and the source's own revision date in [`meal-reminders-sources.json`](meal-reminders-sources.json). The ODS revision dates recorded are the ones printed on each fact sheet.

**Reused from the prior research session (2026-11-15), not re-fetched here:** M35 (ODS fact-sheet index), M36 (ODS FAQ), M37 (FDA digital-health navigator Step 3). These are marked in the sources file with `retrieval_status`.

**Could not be verified in this session:**
- `https://www.nccih.nih.gov/health/magnesium` — **404** on 2026-11-16. The magnesium content used here comes from the ODS magnesium sheets [M1][M2] and the NCCIH sleep-disorders and magnesium-news pages [M4][M5] instead. No claim in this document depends on the missing URL.
- `https://www.niddk.nih.gov/health-information/anemia-diseases/iron-deficiency-anemia` — **404** on 2026-11-16. Iron content comes from the ODS iron sheets [M11][M12] and MedlinePlus [M13].
- `https://www.fda.gov/food/labeling-nutrition/structurefunction-claims` content and `https://www.fda.gov/food/food-labeling-nutrition/label-claims-conventional-foods-and-dietary-supplements` content were retrieved as rendered pages with a stated "content current as of" date; the underlying regulation (21 CFR 101.93) was **not** re-read in this session and is referenced only as it is described by the FDA pages [M17][M18].
- Apple's documentation pages render client-side; the content cited was read through Apple's public documentation JSON endpoints for the same pages, so page wording is the authoritative text but the page-render layout was not visually inspected.
- No source was found, in the pages reviewed, that supports **coffee-specific** iron timing, **time-of-day** supplement dosing, or any **nutrient→sleep** claim for magnesium, B6 or B12. This is recorded as an absence of evidence, not as evidence of absence.

---

*This document is product and evidence research. It is not medical advice and does not ensure regulatory compliance. Compliance determinations require qualified legal and clinical review.*
