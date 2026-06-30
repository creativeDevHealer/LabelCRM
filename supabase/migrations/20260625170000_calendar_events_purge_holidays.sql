-- ============================================================================
-- Purge any holiday/shared-calendar events that landed in calendar_events
-- during the brief window when the sync filter included reader-role
-- calendars. Identified by the source_calendar_id pattern Google uses for
-- subscription calendars: those ids contain "@group.v.calendar.google.com"
-- or "@holiday.calendar.google.com". The user's own owned calendars use
-- "primary" or "<account>@gmail.com" — neither matches.
--
-- Safe: only deletes rows where source = 'google' AND the source_calendar_id
-- matches the subscription/holiday pattern. Owned-calendar rows are
-- untouched. Local CRM-authored rows are untouched.
-- ============================================================================

delete from public.calendar_events
where source = 'google'
  and source_calendar_id is not null
  and (
    source_calendar_id like '%@group.v.calendar.google.com'
    or source_calendar_id like '%@holiday.calendar.google.com'
    or source_calendar_id like '%#holiday@group.v.calendar.google.com'
  );
