-- ============================================================================
-- Add a real `participants` column to calendar_events.
--
-- Until now the NewEventDialog's participant chips were local-only state and
-- the quick-view reverse-engineered attendees from `linked_entity`. This
-- stores the attendee list properly as a JSON array of strings (names /
-- emails), defaulting to an empty array so existing rows are unaffected.
-- ============================================================================

alter table public.calendar_events
  add column if not exists participants jsonb not null default '[]'::jsonb;
