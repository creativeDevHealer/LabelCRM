-- User-defined custom columns for tasks (mirrors contacts.custom_fields).
-- Values are stored per task as a JSON map keyed by custom-field id.
-- Column definitions themselves live in the client (localStorage view prefs).

alter table public.tasks
  add column if not exists custom_fields jsonb not null default '{}'::jsonb;
