-- ============================================================================
-- calendar_events.recurrence
-- Persist the user's repeat preset on each event so the calendar can expand
-- a single row into virtual occurrences when rendering month / week / day
-- views. Without this column, picking "יומי" in the new-event dialog only
-- ever placed the event on its literal start date.
-- ============================================================================

alter table public.calendar_events
  add column if not exists recurrence text not null default 'none';

alter table public.calendar_events
  drop constraint if exists calendar_events_recurrence_check;

alter table public.calendar_events
  add constraint calendar_events_recurrence_check
  check (recurrence in ('none', 'daily', 'weekly', 'monthly', 'yearly', 'custom'));
