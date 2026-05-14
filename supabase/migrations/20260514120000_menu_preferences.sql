-- ============================================================================
-- profiles.menu_preferences: per-user sidebar menu prefs (order + hidden).
-- Stored as JSONB so the client can write the full shape in one update.
-- RLS already gates SELECT/UPDATE to the row's own user.
-- ============================================================================

alter table public.profiles
  add column if not exists menu_preferences jsonb not null default '{}'::jsonb;
