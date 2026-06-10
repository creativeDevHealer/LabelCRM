-- ============================================================================
-- Spec 15 follow-up — per-user dashboard widget layout.
--
-- Stores the widget order + hidden-set as a JSONB payload. One row
-- per user. RLS enforces "you can only read/write your own".
--
-- Shape of `layout`:
--   {
--     "order":  ["kpis", "lead_sources", ...],
--     "hidden": ["upcoming_meetings"]
--   }
--
-- Keeping it as a single JSONB column (rather than a row-per-widget
-- table) lets the client save the whole layout in one upsert and
-- avoids race conditions when drag-and-drop fires many quick saves.
-- ============================================================================

create table if not exists public.dashboard_layouts (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  layout      jsonb not null default '{"order":[],"hidden":[]}'::jsonb,
  updated_at  timestamptz not null default now()
);

alter table public.dashboard_layouts enable row level security;

drop policy if exists dl_select_own on public.dashboard_layouts;
create policy dl_select_own
  on public.dashboard_layouts
  for select
  using (user_id = auth.uid());

drop policy if exists dl_insert_own on public.dashboard_layouts;
create policy dl_insert_own
  on public.dashboard_layouts
  for insert
  with check (user_id = auth.uid());

drop policy if exists dl_update_own on public.dashboard_layouts;
create policy dl_update_own
  on public.dashboard_layouts
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists dl_delete_own on public.dashboard_layouts;
create policy dl_delete_own
  on public.dashboard_layouts
  for delete
  using (user_id = auth.uid());
