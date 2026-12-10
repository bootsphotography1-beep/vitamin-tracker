// Seeds a signed-in, onboarded Mike with a realistic day (2026-12-10) and a chosen buddy.
export const DAY = "2026-12-10";
const diary = [
  ["b1", "breakfast", "usda-173904", "Rolled oats, dry", 28],
  ["b2", "breakfast", "usda-173944", "Banana", 118],
  ["b3", "breakfast", "usda-173424", "Egg, hard-boiled", 50],
  ["l1", "lunch", "usda-171477", "Chicken breast, roasted", 120],
  ["l2", "lunch", "usda-169704", "Brown rice, cooked", 150],
  ["l3", "lunch", "usda-171705", "Avocado, raw", 50],
  ["s1", "snacks", "usda-170567", "Almonds", 28],
  ["s2", "snacks", "usda-169097", "Orange", 130],
];
const favs = ["usda-173904", "usda-173424", "usda-171705", "usda-173944", "usda-169097"].map((id, i) => ({ foodId: id, name: id, starredAt: 100 - i }));

export async function seed(page, { buddy = "cap", hour = 8, minute = 12, withDiary = true, withFavs = true, intro = true, premium = true } = {}) {
  await page.clock.setFixedTime(new Date(2026, 11, 10, hour, minute));
  await page.addInitScript(({ diary, DAY, buddy, withDiary, favs, withFavs, intro, premium }) => {
    if (localStorage.getItem("bloom:v1") || localStorage.getItem("mike.seeded")) return;
    localStorage.setItem("mike.seeded", "1");
    const CLAIMED = "2026-12-01T10:00:00.000Z";
    if (intro) {
      localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1,
        diary: withDiary ? diary.map(([id, meal, foodId, name, grams], i) => ({ id, date: DAY, meal, foodId, name, grams, addedAt: i + 1 })) : [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }));
      localStorage.setItem("mike:auth-session:v1", JSON.stringify({
        accessToken: "local-v7", refreshToken: "local-v7-r", expiresAt: Date.now() + 86_400_000,
        user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: premium ? CLAIMED : undefined },
      }));
      localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: CLAIMED, dismissedAt: CLAIMED, claimedAt: premium ? CLAIMED : undefined }));
      if (withFavs) localStorage.setItem("mike:favourite-foods:v1", JSON.stringify(favs));
      if (buddy) localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy, glp1: "no", glp1Schedule: null, introDone: true }));
    }
  }, { diary, DAY, buddy, withDiary, favs, withFavs, intro, premium });
}
