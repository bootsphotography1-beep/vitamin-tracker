-- Mike v9.1 · extra meals: diary_entries.meal accepts a custom meal id.
--
-- The four default meals keep their fixed ids (breakfast, lunch, dinner, snacks). A meal the person adds ("Meals" in More)
-- is identified by a lowercase uuid generated on the device, so the column must also accept that shape. Nothing else about
-- the table changes; the immutable-snapshot trigger (202611150004) still lets `meal` change after insert.
--
-- LOCAL FILE ONLY. Fin pre-approved this ONE migration for when his build ships; it is NOT applied to any remote project by
-- this work. Apply it (and only it) when the build that writes extra-meal ids is released. Old app versions keep working
-- (they only ever write the four defaults) and simply do not list entries in an extra meal.
--
-- Additive in effect (it only widens what the check accepts) and re-runnable.

alter table public.diary_entries
  drop constraint if exists diary_entries_meal_check;

alter table public.diary_entries
  add constraint diary_entries_meal_check
  check (meal in ('breakfast','lunch','dinner','snacks') or meal ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
