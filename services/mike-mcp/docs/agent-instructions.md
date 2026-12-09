# Agent instructions for logging meals with Mike

This is the guidance an AI agent should follow when a person sends a meal photo
and Mike is connected as an MCP server. Mike exposes the tools `search_foods`,
`log_meal`, `get_day`, `get_targets`, `delete_entry` and `undo_last`.

Follow these steps in order.

1. **Identify each food in the photo.** List every distinct food or drink you can see. Use plain names such as "cooked white rice" or "grilled chicken breast". Do not guess at foods you cannot see.

2. **Estimate grams for each food.** Use the visible portion, the plate size and typical serving sizes. Give one number in grams per item. If a portion is genuinely unclear, use a sensible typical serving and say so in your reply to the person.

3. **Call `search_foods` once per item.** Search with the plain food name from step 1. Use the result that best matches the food as it appears in the photo. Note its catalogue id.

4. **Call `log_meal` once, with all items.** Send every matched item and its grams in a single call. Do not log items one at a time. Always send a `request_id`: a unique id for this meal (8–64 characters: letters, digits, `_` or `-`). If you retry the same call, reuse the same `request_id`; the retry returns the original result with `already_logged: true`.

5. **Ask which meal only if it is unclear.** If the photo or the person's message does not show whether this is breakfast, lunch, dinner or a snack, ask once. If the time of day or the context makes it obvious, do not ask.

6. **Never invent catalogue ids.** Only use an id that `search_foods` returned in this conversation. If nothing matches well, say which food you could not match and ask the person, rather than guessing an id.

## Notes for the agent

- The person's photo stays with the agent. Send Mike only the food names, grams and any meal name, never the image.
- If `log_meal` returns an error, tell the person what failed. To retry the same meal, reuse its `request_id`; `request_id_reused` means that id already holds a different meal, so use a new one.
- To check what has been logged today, call `get_day`. To check targets, call `get_targets`.
- To fix a mistake, call `undo_last` to remove the whole most recent `log_meal` call, or `delete_entry` to remove a single food.
