import type { Food } from "../data/foodTypes";

/* How a food's name reads on the Inspicado search rows and food detail (Figma 288:5424, 288:5601): a short bold name and
 * a quiet variant line. Stored names are never changed; this is display only. */

/** "Plain · nonfat" from a qualifier like "plain, nonfat". */
export function qualifierLine(qualifier: string | undefined): string {
  if (!qualifier) return "";
  const parts = qualifier.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return "";
  parts[0] = parts[0]!.charAt(0).toUpperCase() + parts[0]!.slice(1);
  return parts.join(" · ");
}

/** The row's bold name and its quiet variant line. A food with its own qualifier drops the repeated tail from its name
 *  ("Rolled oats, dry" + "dry" -> "Rolled oats" / "Dry"). A short USDA catalog name splits at its commas, and a single
 *  capitalised second part reads as an adjective ("Yogurt, Greek, plain, nonfat" -> "Greek yogurt" / "Plain · nonfat").
 *  Long or branded names stay whole, so nothing that tells foods apart is hidden. */
export function resultTitleParts(food: Pick<Food, "name" | "qualifier" | "custom">): { title: string; variant: string } {
  const name = food.name.trim();
  if (food.qualifier) {
    const tail = `, ${food.qualifier.trim()}`;
    const title = name.toLowerCase().endsWith(tail.toLowerCase()) ? name.slice(0, -tail.length) : name;
    return { title, variant: qualifierLine(food.qualifier) };
  }
  const bare = name.replace(/\s*\([^)]*\)/g, "").trim();
  if (food.custom || !bare.includes(",")) return { title: name, variant: "" };
  const parts = bare.split(/\s*,\s*/).filter(Boolean);
  // A trailing all-caps brand ("CHOBANI", "DANNON OIKOS") moves to the variant line in sentence case.
  const brand = parts.length > 2 && /^[A-Z0-9][A-Z0-9 &'.-]{2,}$/.test(parts[parts.length - 1]!)
    ? parts.pop()!.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
    : null;
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => p.split(/\s+/).length > 3 || /[A-Z]{3,}/.test(p))) {
    return { title: name, variant: "" };
  }
  let head = parts[0]!;
  let rest = parts.slice(1);
  if (/^[A-Z][a-z]+$/.test(rest[0]!) && rest.length > 1) {
    head = `${rest[0]} ${head.charAt(0).toLowerCase()}${head.slice(1)}`;
    rest = rest.slice(1);
  }
  return { title: head, variant: qualifierLine([...rest, ...(brand ? [brand] : [])].join(", ")) };
}

/** The whole name in two weights: what the food is, then everything that sets it apart ("Chicken" / "broilers or fryers,
 *  breast, meat only, cooked, roasted"). Nothing is dropped, so two similar foods never read the same. */
export function foodNameParts(food: Pick<Food, "name" | "qualifier" | "custom">): { head: string; rest: string } {
  const name = food.name.trim();
  if (food.custom) return { head: name, rest: "" };
  // A qualifier the name already says ("Oatmeal, cooked with water" + "cooked") is not said twice.
  const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}%]+/u).filter(Boolean);
  const { title, variant } = resultTitleParts(food);
  if (food.qualifier && title === name && words(food.qualifier).every((w) => words(name).includes(w))) return foodNameParts({ name });
  // resultTitleParts leaves a parenthesis out of a split name; the whole name keeps it.
  if (variant && (food.qualifier || !name.includes("("))) {
    const lowered = variant.charAt(0).toLowerCase() + variant.slice(1);
    // The variant line starts with a capital; mid-name it goes back to how the food spells it.
    const asWritten = `${name} ${food.qualifier ?? ""}`.includes(lowered.split(/[\s,]/)[0]!) ? lowered : variant;
    return { head: title, rest: asWritten.split(" · ").join(", ") };
  }
  let depth = 0;
  for (let i = 0; i < name.length; i += 1) {
    if (name[i] === "(") depth += 1;
    else if (name[i] === ")") depth -= 1;
    else if (i > 0 && depth <= 0 && name.startsWith(", ", i)) return { head: name.slice(0, i), rest: name.slice(i + 2).trim() };
  }
  return { head: name, rest: "" };
}
