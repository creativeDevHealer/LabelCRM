-- ============================================================================
-- Spec 14 follow-up — per-user notification CATEGORY preferences.
--
-- ⚠️ NAME-COLLISION FIX
-- The first attempt used the name `notification_preferences`, which
-- ALREADY exists in this project from the system-settings feature
-- (20260608120000_system_settings.sql — one row per user with master
-- email/in-app toggles). That table has a different shape
-- (`workspace_user_id` PK, multiple boolean columns) and is consumed
-- by `src/lib/db/settings.ts`. To avoid clobbering it we use a
-- distinct name: `notification_category_prefs`.
--
-- Schema: one row per (user, category) with an `enabled` flag.
-- Missing rows default to ENABLED in the DAL via `coalesce` semantics
-- — new users opt into every category automatically and muting is
-- the explicit action.
-- ============================================================================

create table if not exists public.notification_category_prefs (
  user_id     uuid not null references auth.users (id) on delete cascade,
  category    text not null,
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now(),
  primary key (user_id, category)
);

alter table public.notification_category_prefs enable row level security;

drop policy if exists ncp_select_own on public.notification_category_prefs;
create policy ncp_select_own
  on public.notification_category_prefs
  for select
  using (user_id = auth.uid());

drop policy if exists ncp_insert_own on public.notification_category_prefs;
create policy ncp_insert_own
  on public.notification_category_prefs
  for insert
  with check (user_id = auth.uid());

drop policy if exists ncp_update_own on public.notification_category_prefs;
create policy ncp_update_own
  on public.notification_category_prefs
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists ncp_delete_own on public.notification_category_prefs;
create policy ncp_delete_own
  on public.notification_category_prefs
  for delete
  using (user_id = auth.uid());
