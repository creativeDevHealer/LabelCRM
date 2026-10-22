-- ============================================================================
-- Calendar sync scope (BUG-014, Ron 2026-10-23) — Google calendars removed
-- from Label.
--
-- Removing a connected Google calendar from Label puts the Label copy in the
-- Recycle Bin and must NEVER touch Google. But the importer
-- (syncGoogleCalendarAction) mirrors every owner/writer calendar in the
-- user's Google calendar list, so without a record of the removal it simply
-- re-created the mirror — and re-imported every event — on the next sync.
--
-- One row per (team, Google calendar id) the team removed. The importer skips
-- those calendars. A row is cleared when:
--   · the removed calendar is restored from the Recycle Bin (sync resumes
--     from its saved sync token, deduped on the Google event id), or
--   · the Google account that mirrors it reconnects (a fresh full import,
--     also deduped on the Google event id).
-- Purging the bin entry keeps the row: the calendar stays removed, it does not
-- silently come back 30 days later.
--
-- Access follows the calendars table: read with calendar view, write with
-- calendar edit (the permission deleting a calendar needs).
-- ============================================================================

create table if not exists public.removed_google_calendars (
  team_id              uuid not null references public.teams(id) on delete cascade,
  -- Google calendar id (or the "__google_tasks__" tag of the Tasks mirror).
  external_calendar_id text not null,
  -- The Label calendar that was removed (now in the Recycle Bin).
  calendar_id          uuid,
  -- Whose Google account the mirror belonged to (calendars.user_id).
  owner_user_id        uuid references auth.users(id) on delete cascade,
  removed_by           uuid references auth.users(id) on delete set null,
  removed_at           timestamptz not null default now(),
  primary key (team_id, external_calendar_id)
);

create index if not exists removed_google_calendars_owner_idx
  on public.removed_google_calendars (owner_user_id);

alter table public.removed_google_calendars enable row level security;

drop policy if exists "team_select" on public.removed_google_calendars;
create policy "team_select" on public.removed_google_calendars
  for select using (team_id in (select public.readable_team_ids('calendar')));

drop policy if exists "team_insert" on public.removed_google_calendars;
create policy "team_insert" on public.removed_google_calendars
  for insert with check (team_id in (select public.writable_team_ids('calendar')));

drop policy if exists "team_update" on public.removed_google_calendars;
create policy "team_update" on public.removed_google_calendars
  for update using (team_id in (select public.writable_team_ids('calendar')))
  with check (team_id in (select public.writable_team_ids('calendar')));

drop policy if exists "team_delete" on public.removed_google_calendars;
create policy "team_delete" on public.removed_google_calendars
  for delete using (team_id in (select public.writable_team_ids('calendar')));

comment on table public.removed_google_calendars is
  'Google calendars a team removed from Label (BUG-014). The Google import '
  'skips them; cleared on restore from the Recycle Bin or Google reconnect.';
