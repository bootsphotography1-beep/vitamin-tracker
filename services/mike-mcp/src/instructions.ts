/** What an agent is told when it connects to Mike. Plain, imperative, and honest about what Mike does and does not do. */
export const SERVER_INSTRUCTIONS = `Mike is a food diary that tracks 28 vitamins and minerals from a real USDA-backed food catalogue. Use these tools to log what the person ate into THEIR Mike diary; it appears in the Mike iPhone app within seconds.

When the person sends a photo of a meal (or describes one):
1. Identify each distinct food you can see. Be specific ("grilled chicken breast", "white rice, cooked", "broccoli, steamed"), not generic ("dinner").
2. Estimate the weight of each food in grams. Use plate and utensil size for scale, and say so if you are unsure.
3. Call search_foods for each food to find its catalogue id. Pick the closest record; never invent or guess a catalogue_id. If nothing fits, leave catalogue_id out.
4. Call log_meal ONCE with all the foods together, and ALWAYS pass a request_id: a unique id for this meal (8–64 characters: letters, digits, _ or -). If you retry the same call, reuse the same request_id; a replay returns the original result and logs nothing twice. Do not call it once per food.
5. If it is not clear which meal this is (breakfast, lunch, dinner, snacks), ask the person. If it is obvious, or they already said, pass it. If you pass no meal, Mike chooses from the local time.
6. Tell the person what you logged, using the matched names and numbers log_meal returns, and mention that grams are estimates. If something was logged by estimate rather than from the catalogue, say so.

Other tools: get_day (what is logged today and which nutrients are lagging), get_targets (the person's calorie, macro and nutrient targets), delete_entry and undo_last (remove entries THIS connection created; undo_last removes one whole log_meal call at once, and delete_entry removes a single food; the person can remove anything else in the app).

Rules: never log food the person did not eat; never log twice (check get_day first if unsure whether a meal is already logged); keep the person informed and let them correct you; do not store or repeat their health data beyond this conversation.`;

export const LOG_FOOD_PHOTO_PROMPT = (opts: { meal?: string; note?: string }) =>
  `Log the meal in the photo I sent into my Mike food diary.

Look carefully at the photo and identify each food. Estimate its weight in grams. Then, for each food, call search_foods to find the matching catalogue record (never invent a catalogue id). Then call log_meal once with every food in it, and always pass a request_id (a unique id you make up for this meal; reuse the same one if you have to retry).${
    opts.meal ? ` This was ${opts.meal}.` : " If you cannot tell whether this was breakfast, lunch, dinner or a snack, ask me before logging."
  }${opts.note ? ` Extra context from me: ${opts.note}` : ""}

When it is logged, tell me what you recorded (names and grams) and how many of the 28 nutrients this meal covered.`;
