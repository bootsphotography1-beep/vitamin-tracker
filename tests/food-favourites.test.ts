import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FAVOURITES_KEY,
  favouriteAdd,
  isFavourite,
  isFavouriteIn,
  parseFavourites,
  readFavourites,
  toggleFavourite,
  toggleFavouriteIn,
} from "../src/lib/foodFavourites";
import { FavouriteStar, FoodRowIcon, foodIconCategory } from "../src/components/ui/FoodRowIcon";
import type { DiaryEntry, SavedPortion } from "../src/lib/storage";

const OATS = { foodId: "usda-173904", name: "Rolled oats, dry" };
const BANANA = { foodId: "usda-173944", name: "Banana", qualifier: "raw" };

function entry(id: string, foodId: string, grams: number, addedAt: number): DiaryEntry {
  return { id, date: "2026-11-15", foodId, grams, name: "x", meal: "breakfast", addedAt };
}
function saved(id: string, foodId: string, grams: number, savedAt: number): SavedPortion {
  return { id, foodId, grams, name: "x", savedAt };
}

describe("favourite foods store", () => {
  beforeEach(() => localStorage.clear());

  it("stars and un-stars a food, newest star first", () => {
    let list = toggleFavouriteIn([], OATS, 1);
    list = toggleFavouriteIn(list, BANANA, 2);
    expect(list.map((f) => f.foodId)).toEqual([BANANA.foodId, OATS.foodId]);
    expect(list[0].qualifier).toBe("raw");
    list = toggleFavouriteIn(list, OATS, 3);
    expect(list.map((f) => f.foodId)).toEqual([BANANA.foodId]);
    expect(isFavouriteIn(list, OATS.foodId)).toBe(false);
  });

  it("persists in its own device key and survives a reload", () => {
    expect(toggleFavourite(OATS, 10)).toBe(true);
    expect(toggleFavourite(BANANA, 20)).toBe(true);
    expect(localStorage.getItem("bloom:v1")).toBeNull();
    // A reload re-reads exactly what was written.
    const afterReload = parseFavourites(localStorage.getItem(FAVOURITES_KEY));
    expect(afterReload.map((f) => f.foodId)).toEqual([BANANA.foodId, OATS.foodId]);
    expect(isFavourite(OATS.foodId)).toBe(true);

    expect(toggleFavourite(OATS, 30)).toBe(false);
    expect(parseFavourites(localStorage.getItem(FAVOURITES_KEY)).map((f) => f.foodId)).toEqual([BANANA.foodId]);
    expect(isFavourite(OATS.foodId)).toBe(false);
  });

  it("returns a stable snapshot until something changes", () => {
    toggleFavourite(OATS, 1);
    const first = readFavourites();
    expect(readFavourites()).toBe(first);
    toggleFavourite(BANANA, 2);
    expect(readFavourites()).not.toBe(first);
  });

  it("drops malformed and duplicate rows instead of throwing", () => {
    expect(parseFavourites("not json")).toEqual([]);
    expect(parseFavourites(JSON.stringify({ a: 1 }))).toEqual([]);
    const list = parseFavourites(
      JSON.stringify([
        { foodId: "a", name: "A", starredAt: 5 },
        { foodId: "a", name: "A again", starredAt: 6 },
        { foodId: "", name: "no id", starredAt: 1 },
        { foodId: "b", name: "  ", starredAt: 1 },
        null,
        7,
        { foodId: "c", name: "C", starredAt: "late" },
      ]),
    );
    expect(list.map((f) => f.foodId)).toEqual(["a", "c"]);
  });

  it("keeps the star working for the session when the device refuses the write", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      expect(toggleFavourite(OATS, 1)).toBe(true);
      expect(isFavourite(OATS.foodId)).toBe(true);
      expect(toggleFavourite(OATS, 2)).toBe(false);
    } finally {
      setItem.mockRestore();
    }
  });
});

describe("favouriteAdd", () => {
  it("uses the portion last logged, as a Recent pick", () => {
    const diary = [entry("a", OATS.foodId, 30, 1), entry("b", OATS.foodId, 40, 9), entry("c", BANANA.foodId, 118, 20)];
    expect(favouriteAdd(OATS.foodId, diary, [])).toEqual({
      kind: "pick",
      pick: { kind: "recent", foodId: OATS.foodId, grams: 40 },
      grams: 40,
    });
  });

  it("falls back to the newest saved portion, as a Saved pick", () => {
    const portions = [saved("s1", OATS.foodId, 50, 1), saved("s2", OATS.foodId, 60, 7)];
    expect(favouriteAdd(OATS.foodId, [], portions)).toEqual({
      kind: "pick",
      pick: { kind: "saved", savedId: "s2" },
      grams: 60,
    });
  });

  it("never invents an amount for a food with no history", () => {
    expect(favouriteAdd(OATS.foodId, [entry("c", BANANA.foodId, 118, 1)], [])).toEqual({ kind: "choose" });
    expect(favouriteAdd(OATS.foodId, [entry("bad", OATS.foodId, 0, 5)], [])).toEqual({ kind: "choose" });
  });
});

describe("food icon groups", () => {
  it.each([
    ["Banana", "fruit"],
    ["Apple, raw", "fruit"],
    ["Orange juice", "drink"],
    ["Carrots, raw", "vegetable"],
    ["Sweet potato, baked", "vegetable"],
    ["Rolled oats, dry", "grain"],
    ["Brown rice, cooked", "grain"],
    ["Greek yogurt, plain", "dairy"],
    ["Cheddar cheese", "dairy"],
    ["Egg, whole, raw", "egg"],
    ["Eggplant, cooked", "vegetable"],
    ["Chicken breast, roasted", "meat"],
    ["Salmon, Atlantic", "fish"],
    ["Peanut butter", "legume"],
    ["Black beans", "legume"],
    ["Ice cream, vanilla", "sweet"],
    ["Olive oil", "oil"],
    ["Mystery casserole", "meal"],
    ["", "meal"],
  ])("%s is %s", (name, category) => {
    expect(foodIconCategory(name)).toBe(category);
  });
});

describe("food row components", () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    host.remove();
    vi.unstubAllGlobals();
  });

  it("FoodRowIcon is a decorative glyph tile named by group", () => {
    const root = createRoot(host);
    act(() => root.render(createElement(FoodRowIcon, { name: "Banana", id: BANANA.foodId })));
    const icon = host.querySelector<HTMLElement>(".food-row-icon")!;
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.getAttribute("data-food-icon")).toBe("fruit");
    expect(icon.querySelector("svg path")?.getAttribute("d")).toBeTruthy();
    act(() => root.unmount());
  });

  it("FavouriteStar is a pressed-state toggle that persists and does not leak the click", () => {
    const onRowClick = vi.fn();
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(
          "div",
          { onClick: onRowClick },
          createElement(FavouriteStar, { foodId: BANANA.foodId, name: "Banana", qualifier: "raw" }),
        ),
      ),
    );
    const star = () => host.querySelector<HTMLButtonElement>('button[aria-label="Favourite Banana"]')!;
    expect(star().getAttribute("aria-pressed")).toBe("false");

    act(() => star().click());
    expect(star().getAttribute("aria-pressed")).toBe("true");
    expect(parseFavourites(localStorage.getItem(FAVOURITES_KEY))).toMatchObject([{ foodId: BANANA.foodId, name: "Banana" }]);
    expect(onRowClick).not.toHaveBeenCalled();

    act(() => star().click());
    expect(star().getAttribute("aria-pressed")).toBe("false");
    expect(parseFavourites(localStorage.getItem(FAVOURITES_KEY))).toEqual([]);
    act(() => root.unmount());
  });

  it("FavouriteStar runs onWillStar only when starring", () => {
    const onWillStar = vi.fn();
    const root = createRoot(host);
    act(() => root.render(createElement(FavouriteStar, { foodId: OATS.foodId, name: OATS.name, onWillStar })));
    const star = host.querySelector<HTMLButtonElement>("button")!;
    act(() => star.click());
    expect(onWillStar).toHaveBeenCalledTimes(1);
    act(() => star.click());
    expect(onWillStar).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
