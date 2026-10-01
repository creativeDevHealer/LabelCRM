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
 * Requires 20261002120000_calendar_origin.sql (the `origin` columns).
 */

create temporary table stale_google_users on commit drop as
select distinct u.user_id
from (
  select user_id from public.calendars where origin = 'google'
  union
  select user_id from public.calendar_events
  where origin = 'google' or linked_entity like '%gcal:%'
) u
where not exists (
  select 1 from public.user_integrations ui
  where ui.workspace_user_id = u.user_id
    and ui.integration_id = 'google-calendar'
    and ui.state = 'connected'
);

-- 1. Meetings and tasks that came from Google.
delete from public.calendar_events e
using stale_google_users s
where e.user_id = s.user_id
  and (e.origin = 'google' or e.linked_entity like '%gcal:%');

-- 2. Label's own meetings that had been pushed to Google stay, unsynced.
--    The Google event id is kept so a reconnect re-links instead of
--    duplicating (createCalendarEvent matches on external_id).
update public.calendar_events e
set source = 'local'
from stale_google_users s
where e.user_id = s.user_id
  and e.source = 'google';

-- 3. Google calendars: kept as ordinary Label calendars while they still hold
--    Label meetings (deleting would cascade to them), otherwise removed.
update public.calendars c
set external_calendar_id = null, origin = 'crm'
from stale_google_users s
where c.user_id = s.user_id
  and (c.origin = 'google' or c.external_calendar_id is not null)
  and exists (select 1 from public.calendar_events e where e.calendar_id = c.id);

delete from public.calendars c
using stale_google_users s
where c.user_id = s.user_id
  and (c.origin = 'google' or c.external_calendar_id is not null)
  and not exists (select 1 from public.calendar_events e where e.calendar_id = c.id);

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
