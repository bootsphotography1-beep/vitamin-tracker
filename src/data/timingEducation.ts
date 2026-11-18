/** Source-linked general education for the timing screen.
 *
 *  Two registries live here and they are deliberately different:
 *
 *  1. `TIMING_EDUCATION` — the five source-linked cards the v5 design
 *     approved for display. They are general information reviewed against
 *     their sources; clinical (dietitian) review is still PENDING, so they
 *     carry `reviewStatus: "research_reviewed"` and the screen says so.
 *  2. `PENDING_EDUCATION` — copy that exists in the research but is NOT
 *     cleared for display (clinical review pending, or blocked outright).
 *     Nothing here is ever rendered, and the planner never attaches it.
 *
 *  Nothing in this file claims a nutrient improves sleep, gives a dose,
 *  names a brand, or turns a clock time into a nutrient instruction. */

export type EducationReviewStatus = "approved" | "research_reviewed" | "clinical_pending";

export interface EducationEntry {
  key: string;
  /** Small all-caps label above the title. */
  eyebrow: string;
  title: string;
  body: string;
  sourceLabel: string;
  sourceUrl: string;
  /** Which source registry entry this came from. */
  sourceId: string;
  reviewStatus: EducationReviewStatus;
  /** Visual family: plum / blue / teal / amber / soft. */
  tone: "plum" | "blue" | "teal" | "amber" | "soft";
}

export const EDUCATION_REGISTRY_VERSION = "bloom-timing-education-1.0.0";

/** The five final cards from the v5 light/dark timing contexts. */
export const TIMING_EDUCATION: EducationEntry[] = [
  {
    key: "calmer_evening",
    eyebrow: "AS BEDTIME APPROACHES",
    title: "Leave room for rest",
    body: "Caffeine can affect sleep for up to 8 hours. Avoid large meals close to bedtime; a light snack is fine.",
    sourceLabel: "NHLBI · Healthy sleep habits",
    sourceUrl: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
    sourceId: "M6",
    reviewStatus: "research_reviewed",
    tone: "plum",
  },
  {
    key: "vitamin_d_fat",
    eyebrow: "WITH FOOD",
    title: "Vitamin D & dietary fat",
    body: "Dietary fat improves vitamin D absorption; some is absorbed without it. This is general information, not a reason to start a supplement.",
    sourceLabel: "NIH ODS · Vitamin D",
    sourceUrl: "https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/",
    sourceId: "M7",
    reviewStatus: "research_reviewed",
    tone: "blue",
  },
  {
    key: "vitamin_c_plant_iron",
    eyebrow: "PAIR FOODS",
    title: "Vitamin C with plant iron",
    body: "Vitamin C helps your body absorb iron from plant foods. An orange alongside cooked lentils is one example.",
    sourceLabel: "NIH ODS · Iron",
    sourceUrl: "https://ods.od.nih.gov/factsheets/Iron-Consumer/",
    sourceId: "M12",
    reviewStatus: "research_reviewed",
    tone: "teal",
  },
  {
    key: "supplement_timing",
    eyebrow: "IF YOU USE A SUPPLEMENT",
    title: "Follow your own care plan",
    body: "A food log cannot tell us a supplement dose or best clock time. Ask your clinician or pharmacist about timing and medicine interactions.",
    sourceLabel: "NIH ODS · Supplement questions",
    sourceUrl: "https://ods.od.nih.gov/HealthInformation/ODS_Frequently_Asked_Questions.aspx",
    sourceId: "M36",
    reviewStatus: "research_reviewed",
    tone: "amber",
  },
  {
    key: "magnesium_and_sleep",
    eyebrow: "",
    title: "What about magnesium and sleep?",
    body: "Research is limited and reviews disagree. Mike does not recommend magnesium to improve sleep.",
    sourceLabel: "NCCIH · What the research says",
    sourceUrl: "https://www.nccih.nih.gov/health/in-the-news-magnesium-supplements-for-sleep-disorders",
    sourceId: "M5",
    reviewStatus: "research_reviewed",
    tone: "soft",
  },
];

/** Copy the research produced but that is NOT cleared for display.
 *
 *  It is kept in the repository (so the review trail is visible) and it is
 *  never rendered, never attached to a plan and never sent anywhere. */
export const PENDING_EDUCATION: EducationEntry[] = [
  {
    key: "melatonin_evidence",
    eyebrow: "IF YOU ARE THINKING ABOUT SLEEP SUPPLEMENTS",
    title: "Melatonin: what the evidence says",
    body: "Research is clearest for jet lag; the research on shift work is limited and inconclusive, and health guidelines do not recommend it for chronic insomnia.",
    sourceLabel: "NCCIH · Melatonin",
    sourceUrl: "https://www.nccih.nih.gov/health/melatonin-what-you-need-to-know",
    sourceId: "M3",
    reviewStatus: "clinical_pending",
    tone: "soft",
  },
  {
    key: "calcium_iron_spacing",
    eyebrow: "IF YOU TAKE SUPPLEMENTS",
    title: "Calcium and iron together",
    body: "Some evidence suggests calcium can interfere with iron absorption, but the effect is not firmly established and is usually small in a typical diet.",
    sourceLabel: "NIH ODS · Iron",
    sourceUrl: "https://ods.od.nih.gov/factsheets/Iron-Consumer/",
    sourceId: "M12",
    reviewStatus: "clinical_pending",
    tone: "soft",
  },
];

/** Education the planner is allowed to attach to a live plan.
 *
 *  Nothing is clinically approved yet, so this is empty — and that is the
 *  point: pending copy is never promoted into a live surface. */
export function approvedEducation(): EducationEntry[] {
  return TIMING_EDUCATION.filter((e) => e.reviewStatus === "approved");
}

/** Education a user may read on the timing screen. */
export function displayableEducation(): EducationEntry[] {
  return TIMING_EDUCATION.filter((e) => e.reviewStatus !== "clinical_pending");
}
