-- Mike · "Don't add to public database" follows the account, not the phone.
--
-- The choice was stored only on the device that made it, so a second signed-in device received the food without it and could
-- submit a private food for the public database.
--
-- share_opt_out: true  = never submit this food (the person opted out, or it is a quick macro entry)
--                false = the person left it shareable
--                null  = not recorded (rows from before this column, older app versions, connected agents). The app treats
--                        null as private: a device that did not create the food does not submit it.
-- Nullable with no default on purpose: a default of false would claim consent nobody gave.
--
-- An app that sends the column to a database without it gets PostgREST PGRST204 and retries without it, and until then other
-- devices see null and do not submit. So this is safe to apply before or after the build ships. The device that made the
-- choice fills in rows it finds null.
--
-- APPROVAL: waiting for Fin. Do NOT apply it to the remote project before that. It has not been applied anywhere remote.
--
-- Additive and re-runnable. Owner-only RLS (202611150003, 202612110002) already covers every column of the row.

alter table public.custom_foods
  add column if not exists share_opt_out boolean;

comment on column public.custom_foods.share_opt_out is
  'true = never submit to the public food database; false = shareable; null = not recorded, treated as private by devices that did not create the food.';
