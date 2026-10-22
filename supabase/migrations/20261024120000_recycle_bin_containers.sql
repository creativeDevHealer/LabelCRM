-- ============================================================================
-- Recycle Bin, part 2 — whole pipelines and whole calendars (Ron, follow-up
-- to 20261023120000).
--
-- Deleting a pipeline used to cascade-delete every project in it (and their
-- activities / attachments); deleting a calendar cascade-deleted every event.
-- Both now go to the bin as ONE row each — entity_type 'pipeline' /
-- 'calendar' — whose payload holds the container row plus everything that
-- cascades from it, so a single restore brings the whole thing back.
--
--   · entity_type check widened to the two new types.
--   · `details`: a short display line captured at delete time
--     ("12 פרויקטים", "3 אירועים") so the bin can show what's inside without
--     reading the payload.
--   · SELECT policy: the new types follow the same rule as the rest — the
--     caller must be allowed to delete them, i.e. the table's DELETE policy:
--     pipelines → writable_team_ids('pipeline'), calendars →
--     writable_team_ids('calendar') (20260710140000 team_delete policies).
--
-- 20261023120000 is already applied on live — this migration only widens.
-- ============================================================================

-- Drop the old entity_type check by what it checks, not by its name: the
-- first migration declared it inline (auto-named, normally
-- recycle_bin_entity_type_check), and a name mismatch would leave the narrow
-- check in place — container deletes would then fail on every attempt.
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.recycle_bin'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%entity_type%'
  loop
    execute format('alter table public.recycle_bin drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.recycle_bin
  add constraint recycle_bin_entity_type_check
  check (entity_type in (
    'contact', 'pipeline_item', 'task', 'document', 'calendar_event',
    'pipeline', 'calendar'
  ));

alter table public.recycle_bin
  add column if not exists details text not null default '';

drop policy if exists "team_select_deletable" on public.recycle_bin;
create policy "team_select_deletable" on public.recycle_bin
  for select using (
       (entity_type = 'contact'
          and team_id in (select public.writable_team_ids('contacts')))
    or (entity_type in ('pipeline_item', 'pipeline')
          and team_id in (select public.writable_team_ids('pipeline')))
    or (entity_type = 'task'
          and team_id in (select public.writable_team_ids('tasks')))
    or (entity_type = 'document'
          and team_id in (select public.writable_team_ids('documents')))
    or (entity_type in ('calendar_event', 'calendar')
          and team_id in (select public.writable_team_ids('calendar')))
  );
