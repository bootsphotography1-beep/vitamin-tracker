import "../../styles/v7/v7.css";
import { FoodRowIcon } from "../ui/FoodRowIcon";
import oats from "../../assets/v7/foods/oats.svg";
import egg from "../../assets/v7/foods/egg.svg";
import avocado from "../../assets/v7/foods/avocado.svg";
import salmon from "../../assets/v7/foods/salmon.svg";
import banana from "../../assets/v7/foods/banana.svg";
import yogurt from "../../assets/v7/foods/yogurt.svg";
import orange from "../../assets/v7/foods/orange.svg";
import blueberries from "../../assets/v7/foods/blueberries.svg";

const ART: ReadonlyArray<{ pattern: RegExp; src: string }> = [
  { pattern: /\b(oats?|oatmeal)\b/i, src: oats },
  { pattern: /\beggs?\b/i, src: egg },
  { pattern: /\bavocados?\b/i, src: avocado },
  { pattern: /\bsalmon\b/i, src: salmon },
  { pattern: /\bbananas?\b/i, src: banana },
  { pattern: /\byogh?urt\b/i, src: yogurt },
  { pattern: /\boranges?\b/i, src: orange },
  { pattern: /\bblueberr(y|ies)\b/i, src: blueberries },
];

export function foodArt(name: string): string | null {
  return ART.find((a) => a.pattern.test(name))?.src ?? null;
}

/** The rounded square a food sits in. Foods without v7 art fall back to the app's food-group glyph. */
export function FoodTile({ name, id, size, radius, fluid = false }: { name: string; id?: string; size: number; radius: number; /** Fill the parent (square) instead of a fixed size. */ fluid?: boolean }) {
  const art = foodArt(name);
  return (
    <span className="v7 v7-tile" style={fluid ? { width: "100%", aspectRatio: "1", borderRadius: radius } : { width: size, height: size, borderRadius: radius }} aria-hidden="true">
      {art ? <img src={art} alt="" /> : <FoodRowIcon name={name} id={id} size={Math.round(size * 0.52)} className="v7-glyph" />}
    </span>
  );
}
