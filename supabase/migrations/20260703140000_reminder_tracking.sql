-- ============================================================================
-- Reminder delivery tracking.
--
-- A scheduled job (/api/cron/reminders) scans for events/tasks whose reminder
-- time has arrived and fans out an in-app notification (+ optional email).
-- These columns are the idempotency marker so a reminder fires exactly once
-- even if the cron runs every few minutes.
--
--   calendar_events.reminder_sent_at → stamped when the event's
--     `starts_at - reminder_minutes` reminder was delivered.
--   tasks.reminder_sent_at → stamped when the task's explicit `reminder_at`
--     reminder was delivered.
-- ============================================================================

alter table public.calendar_events
  add column if not exists reminder_sent_at timestamptz;

alter table public.tasks
  add column if not exists reminder_sent_at timestamptz;

-- Partial indexes so the cron's "due but not yet reminded" scan stays cheap
-- as the tables grow.
create index if not exists calendar_events_reminder_pending_idx
  on public.calendar_events (starts_at)
  where reminder_sent_at is null;

create index if not exists tasks_reminder_pending_idx
  on public.tasks (reminder_at)
  where reminder_sent_at is null;
