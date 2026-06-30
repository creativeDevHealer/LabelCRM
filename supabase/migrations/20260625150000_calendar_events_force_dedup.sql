-- ============================================================================
-- Aggressive calendar_events dedup — for users still seeing duplicates after
-- the 20260625140000 migration ran. The earlier dedup only caught:
--   (1) duplicates that share an external_id, and
--   (2) duplicates with NULL/empty external_id matched by shape.
-- It missed the case where each duplicate row has a DIFFERENT external_id
-- (e.g. the sync wrote a fresh row every run because the DAL's
-- `eventSelectHasSpec91` flag flipped off — see calendars.ts header).
--
-- This migration dedupes by shape ALONE: (user_id, calendar_id, title,
-- starts_at, ends_at). Keeps the oldest row per group.
--
-- Then it re-asserts the unique index in case the previous migration's
-- index creation was skipped due to existing duplicates.
-- ============================================================================

-- Brute-force dedup by shape. Same-titled, same-time event in the same
-- calendar = duplicate, regardless of external_id state.
delete from public.calendar_events a
using public.calendar_events b
where a.id <> b.id
  and a.user_id = b.user_id
  and a.calendar_id = b.calendar_id
  and coalesce(a.title, '') = coalesce(b.title, '')
  and a.starts_at = b.starts_at
  and a.ends_at = b.ends_at
  and (
    a.created_at > b.created_at
    or (a.created_at = b.created_at and a.id > b.id)
  );

-- Re-assert the partial unique index. Idempotent — does nothing if it
-- already exists from the previous migration.
create unique index if not exists calendar_events_unique_google_external
  on public.calendar_events (user_id, external_id)
  where source = 'google'
    and external_id is not null
    and external_id <> '';
