# Agent instructions for logging meals with Mike

This is the guidance an AI agent should follow when a person sends a meal photo (or describes a meal) and Mike is connected as an MCP server. The same rules are sent to the agent when it connects, as the server's instructions.

Mike exposes the tools `log_meal`, `search_foods`, `get_day`, `get_targets`, `delete_entry`, `undo_last`, `get_workout` and `log_workout`.

## Rules

1. **Log a whole meal in ONE `log_meal` call.** Put every food in `items` (1 to 20), each with a `name` and `grams`.
2. **Do not call `search_foods` before logging.** `log_meal` matches names itself. If it returns `unresolved_items`, call `search_foods` for those foods only, then call `log_meal` again with their `catalogue_id`. Also use `search_foods` when the person asks you to choose between matches. Never invent a `catalogue_id`; use one only if `search_foods` returned it in this conversation.
3. **Always send a `request_id`**: a unique id for this meal (8 to 64 characters: letters, digits, `_` or `-`). After a network error or timeout, retry **once** with the **same** `request_id`. Never change the `request_id` for the same meal. A replay returns the original result with `already_logged: true`.
4. **Report from the result.** Tell the person what was logged, from the names and numbers `log_meal` returns. Its `day_totals` are the day's totals. Do not call `get_day` after a log.
5. **Read targets rarely.** Call `get_targets` at most once per conversation. Call `get_day` only when the person asks what they have logged, or to check for a duplicate before logging a meal you are unsure of.
6. **Ask about the meal only when it is unclear.** If the message and the time of day leave breakfast, lunch, dinner or a snack unclear, ask once. Otherwise leave `meal` out and Mike chooses from the local time.
7. **Photos stay with the agent.** Identify the foods and estimate their grams yourself. Send names and grams only. Never send the image.
8. **Keep calls few.** Use at most about 5 tool calls per user message. No polling and no loops.
9. **Respect limits.** If a result has the error `rate_limited`, stop calling Mike, tell the person, and wait `retry_after` seconds before any further call.
10. **Log only what was eaten.** To remove one food, use `delete_entry`. To remove the whole last meal, use `undo_last`.
11. **Read only the workout summary the person shared.** `get_workout` returns the one summary they explicitly shared with this connection, or `null`. Call it only when they ask about that summary; never treat it as their diary or training history.
12. **Queue a workout for review, never directly into training.** `log_workout` takes a `request_id` and `text` (1 to 500 characters). Put today's strength workout in short lines with sets, reps and weight, for example `Bench press 3x8 60kg`. It waits for the person to approve or discard it in the Mike app; nothing is saved until they approve. Only one workout can wait at a time: `pending_exists` means they must review or discard the waiting one first. Retry after a network error once with the same `request_id` and text; a replay returns `already_queued: true` and queues nothing twice.

## Example

A photo of grilled chicken, rice and broccoli:

1. Identify: "grilled chicken breast" 150 g, "white rice, cooked" 180 g, "broccoli, steamed" 90 g.
2. Call `log_meal` once with those three items and a new `request_id`, such as `lunch-2026-12-09-a1`.
3. If the result has `unresolved_items` for one food, call `search_foods` for that food, then `log_meal` again with the same `request_id` and its `catalogue_id`.
4. Tell the person what was logged, the grams are estimates, and how many of the 28 nutrients the meal covered.

## Notes

- If `log_meal` returns an error, tell the person what failed. `request_id_reused` means that id already holds a different meal, so use a new one.
- `undo_last` removes the whole most recent `log_meal` this connection made. `delete_entry` removes one food by `entry_id`.
- Mike never removes entries the person added in the app or that other connections added.
- Workouts use their own opt-in scopes: `workout:read` for `get_workout` and `workout:write` for `log_workout`. A diary-only connection gets `insufficient_scope` for both.
- `log_workout` never overwrites a waiting workout. `request_id_reused` means that id already holds different text, so use a new `request_id` (only after the waiting workout is no longer pending).
