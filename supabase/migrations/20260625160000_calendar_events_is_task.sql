-- ============================================================================
-- Add `is_task` flag to calendar_events so Google Tasks (separate API from
-- Google Calendar events) can be mirrored into the same table and rendered
-- with the circle (○) icon styling that Google Calendar's own grid uses.
--
-- Tasks vs Events:
--   - Events come from `calendar.googleapis.com/calendar/v3/events`
--   - Tasks come from `tasks.googleapis.com/tasks/v1/lists/.../tasks`
--   - Google Calendar's UI overlays both — we replicate by storing tasks
--     in calendar_events with `source='google_tasks'` + `is_task=true`.
--
-- The renderer keys off `is_task` to draw the distinct chip style. Local
-- CRM events default `is_task=false` so nothing existing changes.
-- ============================================================================

alter table public.calendar_events
  add column if not exists is_task boolean not null default false;

-- Index for the grid's per-day query so the is_task filter is fast
-- when we add a "hide completed tasks" toggle later.
create index if not exists calendar_events_is_task_idx
  on public.calendar_events (user_id, is_task)
  where is_task = true;
