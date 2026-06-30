-- ============================================================================
-- Tag each CRM calendar with the Google calendar id it mirrors, so the
-- sync can:
--   1. Find the right CRM mirror by external id instead of by name (which
--      drifts when Google renames a calendar or the user renames it in
--      the CRM).
--   2. Reconcile deletions — if a Google calendar disappears from the
--      `calendarList` response, the matching CRM mirror gets removed too.
--   3. Disconnect — wipe every CRM calendar tagged with a Google id,
--      leaving the user's pure-CRM calendars untouched.
--
-- Nullable + default NULL: existing pure-CRM calendars (the user's own
-- "פגישות עבודה" etc.) leave this column NULL and stay forever.
-- ============================================================================

alter table public.calendars
  add column if not exists external_calendar_id text;

-- Unique per user — one CRM mirror per Google calendar, no duplicates.
create unique index if not exists calendars_user_external_unique
  on public.calendars (user_id, external_calendar_id)
  where external_calendar_id is not null;
