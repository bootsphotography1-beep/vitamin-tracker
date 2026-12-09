import { beforeEach, describe, expect, it } from "vitest";
import {
  applyTaste,
  learnFromStatement,
  parseTasteStatement,
  readTaste,
  recordRecipeFeedback,
  recordShownRecipes,
  tasteChips,
  tasteForSearch,
  tasteWords,
} from "../src/lib/recipeTaste";

const salmon = { id: "web-1", title: "Honey Garlic Salmon", ingredients: ["4 salmon fillets", "2 tbsp honey", "3 cloves garlic"] };
const mushroom = { id: "web-2", title: "Creamy Mushroom Risotto", ingredients: ["2 cups arborio rice", "8 oz mushrooms", "1 cup parmesan"] };
const tofu = { id: "web-3", title: "Crispy Tofu Bowl", ingredients: ["1 block tofu", "1 cup rice", "2 cups spinach"] };

beforeEach(() => localStorage.clear());

describe("recipe taste", () => {
  it("keeps food words and drops measures and filler", () => {
    expect(tasteWords("2 cups baby spinach, chopped")).toEqual(["baby", "spinach"]);
    expect(tasteWords("8 oz Mushrooms")).toEqual(["mushroom"]);
  });

  it("learns likes and dislikes from feedback and sends them with the next search", () => {
    recordRecipeFeedback(salmon, "like");
    recordRecipeFeedback(mushroom, "dislike");
    const search = tasteForSearch();
    expect(search.likes).toEqual(expect.arrayContaining(["salmon", "garlic", "honey"]));
    expect(search.dislikes).toEqual(expect.arrayContaining(["mushroom", "risotto"]));
  });

  it("hides a turned-down recipe and ranks liked flavours first", () => {
    recordRecipeFeedback(salmon, "like");
    recordRecipeFeedback(mushroom, "dislike");
    const garlicTofu = { ...tofu, id: "web-4", title: "Garlic Salmon Tofu Bowl" };
    const ranked = applyTaste([tofu, mushroom, garlicTofu], readTaste(), Date.now(), () => 0);
    expect(ranked.map((r) => r.id)).toEqual(["web-4", "web-3"]);
  });

  it("holds recently shown recipes back so the next answer is different, unless liked", () => {
    const now = Date.now();
    recordShownRecipes([salmon, tofu], now);
    recordRecipeFeedback(salmon, "like");
    const next = applyTaste([salmon, tofu, mushroom], readTaste(), now + 1000, () => 0);
    expect(next.map((r) => r.id)).toEqual(["web-1", "web-2"]);
    expect(tasteForSearch(readTaste(), now + 1000).avoidTitles).toEqual(["Honey Garlic Salmon", "Crispy Tofu Bowl"]);
    // After three days they may come back.
    expect(applyTaste([tofu], readTaste(), now + 4 * 86_400_000, () => 0).map((r) => r.id)).toEqual(["web-3"]);
  });

  it("understands what people tell Mike in chat", () => {
    expect(parseTasteStatement("I don't like mushrooms but I love salmon")).toEqual({ likes: ["salmon"], dislikes: ["mushroom"] });
    expect(parseTasteStatement("not a fan of cilantro")).toEqual({ likes: [], dislikes: ["cilantro"] });
    expect(learnFromStatement("what's for dinner?")).toBe(false);
    expect(learnFromStatement("I hate olives")).toBe(true);
    expect(tasteForSearch().dislikes).toContain("olive");
  });
});

describe("taste chips", () => {
  it("shows nothing for someone with no taste history", () => {
    expect(tasteChips(readTaste(), [])).toEqual([]);
  });

  it("reports the latest like, the strongest dislike and the hold-out from real data", () => {
    recordRecipeFeedback(salmon, "like");
    recordRecipeFeedback(mushroom, "dislike");
    recordShownRecipes([{ id: "web-9", title: "Old Dish" }]);
    expect(tasteChips(readTaste(), ["web-1"])).toEqual([
      { kind: "liked", text: "Liked Honey Garlic Salmon" },
      { kind: "disliked", text: "No mushroom" },
      { kind: "held", text: "Not shown this week" },
    ]);
  });

  it("does not count the cards on screen as held out, nor shows an expired hold-out", () => {
    const now = Date.now();
    recordShownRecipes([{ id: "web-1", title: "Honey Garlic Salmon" }], now);
    expect(tasteChips(readTaste(), ["web-1"], now)).toEqual([]);
    recordShownRecipes([{ id: "web-2", title: "Old" }], now - 4 * 24 * 60 * 60 * 1000);
    expect(tasteChips(readTaste(), [], now + 4 * 24 * 60 * 60 * 1000)).toEqual([]);
  });

  it("follows the latest like", () => {
    recordRecipeFeedback(salmon, "like");
    recordRecipeFeedback(tofu, "like");
    expect(tasteChips(readTaste())[0]).toEqual({ kind: "liked", text: "Liked Crispy Tofu Bowl" });
    recordRecipeFeedback(tofu, "dislike");
    expect(tasteChips(readTaste())[0]).toEqual({ kind: "liked", text: "Liked Honey Garlic Salmon" });
  });
});
