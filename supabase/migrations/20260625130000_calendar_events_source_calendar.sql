-- ============================================================================
-- Add `source_calendar_id` to calendar_events so the Google Calendar sync
-- can reconcile deletions correctly.
--
-- Why: Google's `events.list?syncToken=…` returns incremental changes
-- (including `status: "cancelled"` for deletions). When the syncToken
-- is invalidated (HTTP 410), we fall back to a full pull via
-- `timeMin=30daysAgo` — which only returns events that currently
-- exist. Deletions that happened during the token-invalid window are
-- absent from the response, so the CRM keeps the orphaned mirror row.
--
-- The fix: after a full-pull recovery, sweep CRM events that were
-- previously mirrored FROM the freshly-resynced Google calendar but
-- ISN'T in the response anymore → those were deleted in Google.
-- That sweep needs to scope to one Google calendar at a time so we
-- don't accidentally delete events from a different calendar whose
-- sync hasn't run yet (or that was filtered out by the owner/writer
-- rule). Hence this column.
--
-- Nullable + defaults to NULL for backward compat — existing rows
-- predating this migration won't be eligible for reconciliation until
-- they're re-synced (or the user runs Reset Sync). New rows written
-- by `syncGoogleCalendarAction` will carry the Google calendar id.
-- ============================================================================

alter table public.calendar_events
  add column if not exists source_calendar_id text;

create index if not exists calendar_events_source_calendar_idx
  on public.calendar_events (source_calendar_id)
  where source = 'google' and source_calendar_id is not null;
