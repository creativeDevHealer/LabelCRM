/*
 * Where a calendar / calendar event was CREATED: 'crm' (in Label) or 'google'
 * (imported by the Google sync). Client request, 2026-10-02: disconnecting
 * Google must remove everything that came from Google and keep everything
 * created in Label.
 *
 * Why not `calendar_events.source`: it means "currently synced with Google"
 * and is stamped 'google' on a Label meeting the moment it is pushed to Google
 * (calendar/actions.ts), so it cannot tell the two apart. It also stays the AI
 * privacy boundary (lib/ai/workspace-isolation.ts) — unchanged here.
 *
 * New rows are classified by triggers, so no application write path has to
 * remember: the sync inserts Google events with source = 'google' and creates
 * Google calendars with external_calendar_id set, while Label inserts both
 * as local. Later UPDATEs (a push stamping source, the sync adopting a Label
 * calendar by name) do not change where the row came from.
 */

alter table public.calendars
  add column if not exists origin text not null default 'crm'
    check (origin in ('crm', 'google'));

alter table public.calendar_events
  add column if not exists origin text not null default 'crm'
    check (origin in ('crm', 'google'));

create or replace function public.calendars_origin_on_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.external_calendar_id is not null then
    new.origin := 'google';
  end if;
  return new;
end;
$$;

drop trigger if exists calendars_origin_on_insert on public.calendars;
create trigger calendars_origin_on_insert
  before insert on public.calendars
  for each row execute function public.calendars_origin_on_insert();

create or replace function public.calendar_events_origin_on_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.source = 'google' then
    new.origin := 'google';
  end if;
  return new;
end;
$$;

drop trigger if exists calendar_events_origin_on_insert on public.calendar_events;
create trigger calendar_events_origin_on_insert
  before insert on public.calendar_events
  for each row execute function public.calendar_events_origin_on_insert();

/* ---------------------------------------------------------------------------
 * Backfill.
 *
 * Calendars: anything the sync linked to Google. (A Label calendar the sync
 * adopted by name is indistinguishable after the fact and is counted as
 * Google; disconnect keeps it anyway while it still holds Label meetings.)
 * ------------------------------------------------------------------------- */

update public.calendars
set origin = 'google'
where external_calendar_id is not null;

/* Events — Google-origin when:
 *   - it carries the pre-spec-9.1 `gcal:` tag, or
 *   - it is synced (source = 'google') AND sits in a Google-linked calendar
 *     (the sync never writes anywhere else, so a synced meeting in a Label
 *     calendar was created in Label and pushed) AND Label's product analytics
 *     never recorded creating it — `calendar_event_created` is tracked for
 *     in-app creations only, never for sync inserts (lib/db/calendars.ts).
 * analytics_events is optional (20260811120000_super_admin.sql may not be
 * applied everywhere), hence the dynamic SQL. */
do $$
begin
  if to_regclass('public.analytics_events') is not null then
    execute $q$
      update public.calendar_events e
      set origin = 'google'
      where e.linked_entity like '%gcal:%'
         or (
           e.source = 'google'
           and exists (
             select 1 from public.calendars c
             where c.id = e.calendar_id and c.external_calendar_id is not null
           )
           and not exists (
             select 1 from public.analytics_events a
             where a.event_type = 'calendar_event_created'
               and a.object_id = e.id::text
           )
         )
    $q$;
  else
    update public.calendar_events e
    set origin = 'google'
    where e.linked_entity like '%gcal:%'
       or (
         e.source = 'google'
         and exists (
           select 1 from public.calendars c
           where c.id = e.calendar_id and c.external_calendar_id is not null
         )
       );
  end if;
end;
$$;

create index if not exists calendar_events_user_origin_idx
  on public.calendar_events (user_id, origin)
  where origin = 'google';
