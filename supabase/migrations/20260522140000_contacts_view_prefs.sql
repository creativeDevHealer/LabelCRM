-- Per-user contacts grid preferences (custom column definitions, etc.).

alter table public.profiles
  add column if not exists contacts_view_prefs jsonb not null default '{}'::jsonb;
