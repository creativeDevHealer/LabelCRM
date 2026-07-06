-- ============================================================================
-- Per-occurrence reminders for recurring events.
--
-- `reminder_sent_at` is a one-shot marker — fine for single events but it
-- permanently silences recurring ones after the first fire. This column
-- tracks the last *occurrence* (its start timestamp) we reminded for, so a
-- weekly/daily/monthly event reminds again for each new occurrence.
-- ============================================================================

alter table public.calendar_events
  add column if not exists reminder_last_occurrence timestamptz;
