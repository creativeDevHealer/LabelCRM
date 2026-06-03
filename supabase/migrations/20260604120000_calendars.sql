-- ============================================================================
-- Calendars module — multiple per-user named calendars and the events that
-- live inside them. Modeled after the Google Calendar mental model:
--
--   * calendar = a named, color-coded container the user (or their team)
--     owns. The user picks which calendars are visible in the sidebar.
--
--   * calendar_event = a single dated entry inside one calendar. Events
--     carry a title, a start/end timestamp, an optional all-day flag, an
--     optional location, and an optional description. Recurrence and Google-
--     Meet integration come in a later migration.
-- ============================================================================

create table if not exists public.calendars (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,

  name        text not null,
  -- Hex color for the dot/badge displayed next to the calendar name.
  color       text not null default '#7DD3FC',
  -- "team / permissions" text label (free-form for now — concrete sharing
  -- comes when we wire the team / users module).
  team_label  text not null default '',
  -- Visibility in the right-rail "my calendars" list. Hidden calendars stop
  -- contributing events to the grid but are kept for future re-enable.
  is_visible  boolean not null default true,
  -- Display order in the sidebar list — populated on insert so newer
  -- calendars land at the bottom.
  position    int not null default 0,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists calendars_user_idx
  on public.calendars (user_id, position, created_at);

alter table public.calendars enable row level security;

drop policy if exists "own_select_calendars" on public.calendars;
create policy "own_select_calendars" on public.calendars
  for select using (auth.uid() = user_id);

drop policy if exists "own_insert_calendars" on public.calendars;
create policy "own_insert_calendars" on public.calendars
  for insert with check (auth.uid() = user_id);

drop policy if exists "own_update_calendars" on public.calendars;
create policy "own_update_calendars" on public.calendars
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_delete_calendars" on public.calendars;
create policy "own_delete_calendars" on public.calendars
  for delete using (auth.uid() = user_id);

drop trigger if exists on_calendars_update on public.calendars;
create trigger on_calendars_update
  before update on public.calendars
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- Events
-- ----------------------------------------------------------------------------
create table if not exists public.calendar_events (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  calendar_id  uuid not null references public.calendars(id) on delete cascade,

  title        text not null default '',
  description  text not null default '',
  location     text not null default '',

  -- Start / end stored as full timestamps. For all-day events both
  -- timestamps fall on the day boundary; the all_day flag distinguishes
  -- them from timed events so we can render them as full-row chips in the
  -- grid instead of as time slots.
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  all_day      boolean not null default false,

  -- Reminder lead time in minutes (e.g. 30 → notify 30 minutes before).
  -- 0 means "no reminder".
  reminder_minutes int not null default 30,

  -- Free-form "linked entity" — usually a contact or pipeline ticket label
  -- the event relates to. Reserved for future structured linking; for v1
  -- it's a text field on the form.
  linked_entity text not null default '',

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists calendar_events_user_idx
  on public.calendar_events (user_id, starts_at);
create index if not exists calendar_events_calendar_idx
  on public.calendar_events (calendar_id, starts_at);

alter table public.calendar_events enable row level security;

drop policy if exists "own_select_events" on public.calendar_events;
create policy "own_select_events" on public.calendar_events
  for select using (auth.uid() = user_id);

drop policy if exists "own_insert_events" on public.calendar_events;
create policy "own_insert_events" on public.calendar_events
  for insert with check (auth.uid() = user_id);

drop policy if exists "own_update_events" on public.calendar_events;
create policy "own_update_events" on public.calendar_events
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_delete_events" on public.calendar_events;
create policy "own_delete_events" on public.calendar_events
  for delete using (auth.uid() = user_id);

drop trigger if exists on_calendar_events_update on public.calendar_events;
create trigger on_calendar_events_update
  before update on public.calendar_events
  for each row execute function public.touch_updated_at();
