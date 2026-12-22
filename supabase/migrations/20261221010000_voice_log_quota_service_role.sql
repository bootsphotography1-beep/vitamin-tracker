-- delete-account clears this table by owner before it removes the auth user.
-- State the service role's rights instead of relying on default privileges.
-- Apply before deploying the delete-account function that lists the table.
grant select, delete on public.voice_log_quota to service_role;
