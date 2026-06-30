-- ============================================================================
-- Calendar events — dedupe runaway Google duplicates + add a unique index so
-- it can't happen again.
--
-- Bug recap:
--   - `createCalendarEvent` short-circuits the insert when an event with the
--     same `external_id` already exists. The lookup used `maybeSingle()`,
--     which RAISES when more than one matching row is found. That raise was
--     untyped — the catch fell through to the INSERT, adding another copy.
--     Every sync then hit the same wall and added another. With auto-sync
--     firing on focus + every 30 seconds, the same event ended up with
--     36+ duplicates in days.
--   - No DB-level constraint prevented the multiplication; the only guard
--     was application-level dedup that broke the moment N>1.
--
-- This migration:
--   1. Dedupes by (user_id, external_id) for source='google' rows — keeps
--      the earliest created_at copy of each external id, deletes the rest.
--   2. Dedupes by (user_id, calendar_id, title, starts_at, ends_at) for
--      rows where the external_id is missing OR empty-string — same
--      shape, almost certainly a duplicate of an actual local/google
--      event that lost its tag.
--   3. Adds a partial UNIQUE index on (user_id, external_id) WHERE
--      source='google' AND external_id IS NOT NULL AND external_id != ''.
--      Belt-and-suspenders: even if app dedup regresses again, the DB
--      rejects the second insert.
-- ============================================================================

-- Step 1 — keep the oldest per (user_id, external_id) for google sources.
delete from public.calendar_events a
using public.calendar_events b
where a.id <> b.id
  and a.user_id = b.user_id
  and a.source = 'google'
  and b.source = 'google'
  and a.external_id is not null
  and a.external_id <> ''
  and a.external_id = b.external_id
  and (
    a.created_at > b.created_at
    or (a.created_at = b.created_at and a.id > b.id)
  );

-- Step 2 — same-shape dedup for rows that have no external_id. This
-- catches the mistagged-as-local copies of synced events.
delete from public.calendar_events a
using public.calendar_events b
where a.id <> b.id
  and a.user_id = b.user_id
  and a.calendar_id = b.calendar_id
  and coalesce(a.title, '') = coalesce(b.title, '')
  and a.starts_at = b.starts_at
  and a.ends_at = b.ends_at
  and (a.external_id is null or a.external_id = '')
  and (
    a.created_at > b.created_at
    or (a.created_at = b.created_at and a.id > b.id)
  );

-- Step 3 — partial unique index. Only enforces uniqueness when the
-- relevant columns are populated for a Google-sourced row; local rows
-- and pre-spec-9.1 legacy rows are unaffected.
create unique index if not exists calendar_events_unique_google_external
  on public.calendar_events (user_id, external_id)
  where source = 'google'
    and external_id is not null
    and external_id <> '';
