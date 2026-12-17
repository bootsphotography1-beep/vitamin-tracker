/** The v9.1 macro colours (Figma: food detail, Today macro tier, Daily targets, Trends donut): protein green, carbs blue, fat
 *  coral. The same in light and dark. One source: the Today summary card, the Daily targets screen and the Trends macro donut
 *  all read these, and the Trends stylesheet carries the same three values (a test keeps them equal). */
export const MACRO_COLORS = {
  protein: "#5DBB3F",
  carbohydrates: "#4C7DF0",
  totalFat: "#F0604D",
} as const;

export type MacroColorId = keyof typeof MACRO_COLORS;
