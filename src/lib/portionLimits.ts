/** Beyond 10 kg a diary portion is a data-entry mistake, not a meal. The limit is inclusive: exactly 10 kg is accepted. */
export const MAX_PLAUSIBLE_GRAMS = 10_000;

/** A typed gram amount is capped at 3 kg. A serving count may reach the 10 kg limit. */
export const MAX_TYPED_GRAMS = 3000;
