-- ============================================================================
-- Spec 14 follow-up — enable Supabase Realtime on the notifications table.
--
-- The notification bell + center subscribe to `postgres_changes` on rows
-- where `user_id = self`, which gives us live INSERT events the moment an
-- event source fires `createNotification(...)`. Without this publication,
-- the realtime subscription on the client succeeds but never fires for
-- this table.
--
-- `supabase_realtime` is the canonical publication name Supabase looks at.
-- Adding the table is idempotent.
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'notifications'
  ) then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;
