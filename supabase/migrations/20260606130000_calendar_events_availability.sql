-- ============================================================================
-- calendar_events.availability
-- Adds the "Busy / Free" attribute every calendar event carries: events
-- default to "busy" (the historic implicit behavior), and the dialog now
-- lets the user mark an event as "free" so the slot stays available for
-- scheduling (vacation reminder, out-of-office banner, etc).
-- ============================================================================

alter table public.calendar_events
  add column if not exists availability text not null default 'busy';

alter table public.calendar_events
  drop constraint if exists calendar_events_availability_check;

alter table public.calendar_events
  add constraint calendar_events_availability_check
  check (availability in ('busy', 'free'));
