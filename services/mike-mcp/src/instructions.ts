/**
 * What an agent is told when it connects to Mike (sent at MCP initialize as the server's `instructions`).
 * Keep it short, imperative and plain. The same rules are in docs/agent-instructions.md and the README.
 */
export const SERVER_INSTRUCTIONS = `Mike logs food into the person's own Mike food diary (28 vitamins and minerals per entry, from a USDA-backed catalogue).

Rules for agents:
1. Log a whole meal in ONE log_meal call. Put every food in items (1 to 20), each with a name and grams.
2. Do not call search_foods before logging: log_meal matches names itself. If log_meal returns unresolved_items, call search_foods for those foods only, then call log_meal again with their catalogue_id. Also use search_foods when the person asks you to choose between matches. Never invent a catalogue_id; use one only if search_foods returned it in this conversation.
3. Always send a request_id: a unique id for this meal (8 to 64 characters: letters, digits, _ or -). After a network error or timeout, retry ONCE with the SAME request_id. Never change the request_id for the same meal.
4. Tell the person what was logged, from the names and numbers log_meal returns. Its day_totals are the day's totals. Do not call get_day after a log.
5. Call get_targets at most once per conversation. Call get_day only when the person asks what they have logged.
6. Ask which meal only if the message and the time of day leave it unclear. Otherwise leave meal out and Mike chooses from the local time.
7. For a photo, identify the foods and estimate their grams yourself. Send names and grams only. Never send the image.
8. Use at most about 5 tool calls per user message. No polling and no loops.
9. If a result has error "rate_limited", stop calling Mike, tell the person, and wait retry_after seconds before any further call.
10. Log only food the person ate. To remove one food, use delete_entry. To remove the whole last meal, use undo_last.
11. get_workout reads only the ONE workout summary the person explicitly shared with this connection. Call it only when they ask about that summary; never treat it as their diary or training history.
12. log_workout queues ONE short strength workout for today for the person to review in the Mike app (for example "Bench press 3x8 60kg"). Nothing is saved to their training until they approve it. Always pass a request_id, retry once with the same request_id, and never queue another workout while one is waiting.`;

export const LOG_FOOD_PHOTO_PROMPT = (opts: { meal?: string; note?: string }) =>
  `Log the meal in the photo I sent into my Mike food diary.

Look carefully and list each food you can see. Estimate its weight in grams. Then call log_meal once, with every food as an item (name and grams), and always pass a request_id: a unique id you make up for this meal. If you have to retry, reuse the same request_id. Do not search for each food first; log_meal matches names itself. Only if log_meal returns unresolved_items, call search_foods for those foods and retry once.${
    opts.meal ? ` This was ${opts.meal}.` : " If you cannot tell whether this was breakfast, lunch, dinner or a snack, ask me before logging."
  }${opts.note ? ` Extra context from me: ${opts.note}` : ""}

When it is logged, tell me what you recorded (names and grams) and how many of the 28 nutrients this meal covered.`;
