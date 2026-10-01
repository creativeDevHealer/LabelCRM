/*
 * One-time cleanup of Google data left behind by earlier disconnects.
 *
 * Until 2026-10-02 the integrations screen disconnected Google by deleting
 * only the token row: every Google calendar and imported meeting stayed, and
 * so did the mirrored 'gmail' row (still holding a working refresh token, so
 * email broadcasts kept sending through Gmail). This applies what a
 * disconnect now does (lib/google-calendar/disconnect.ts) to every user who
 * has Google data but no live Google connection.
 *
 * Nothing here can reach a connected user: an expired token does not change
 * the row's state — only an explicit disconnect does.
 *
 * Every statement carries its own "no live Google connection" check rather
 * than sharing a temp table, so the file behaves the same whether it runs as
 * one transaction (`supabase db push`) or statement by statement (a SQL
 * editor).
 *
 * Requires 20261002120000_calendar_origin.sql (the `origin` columns).
 */

-- 1. Meetings and tasks that came from Google.
delete from public.calendar_events e
where (e.origin = 'google' or e.linked_entity like '%gcal:%')
  and not exists (
    select 1 from public.user_integrations ui
    where ui.workspace_user_id = e.user_id
      and ui.integration_id = 'google-calendar'
      and ui.state = 'connected'
  );

-- 2. Label's own meetings that had been pushed to Google stay, unsynced.
--    The Google event id is kept so a reconnect re-links instead of
--    duplicating (createCalendarEvent matches on external_id).
update public.calendar_events e
set source = 'local'
where e.source = 'google'
  and not exists (
    select 1 from public.user_integrations ui
    where ui.workspace_user_id = e.user_id
      and ui.integration_id = 'google-calendar'
      and ui.state = 'connected'
  );

-- 3. Google calendars: kept as ordinary Label calendars while they still hold
--    Label meetings (deleting would cascade to them), otherwise removed.
update public.calendars c
set external_calendar_id = null, origin = 'crm'
where (c.origin = 'google' or c.external_calendar_id is not null)
  and exists (select 1 from public.calendar_events e where e.calendar_id = c.id)
  and not exists (
    select 1 from public.user_integrations ui
    where ui.workspace_user_id = c.user_id
      and ui.integration_id = 'google-calendar'
      and ui.state = 'connected'
  );

delete from public.calendars c
where (c.origin = 'google' or c.external_calendar_id is not null)
  and not exists (select 1 from public.calendar_events e where e.calendar_id = c.id)
  and not exists (
    select 1 from public.user_integrations ui
    where ui.workspace_user_id = c.user_id
      and ui.integration_id = 'google-calendar'
      and ui.state = 'connected'
  );

-- 4. The Gmail half of the same Google connection. There is no separate
--    Gmail connect in the app, so a gmail row without a connected Google
--    calendar row is always one of these leftovers.
delete from public.user_integrations ui
where ui.integration_id = 'gmail'
  and not exists (
    select 1 from public.user_integrations g
    where g.workspace_user_id = ui.workspace_user_id
      and g.integration_id = 'google-calendar'
      and g.state = 'connected'
  );
