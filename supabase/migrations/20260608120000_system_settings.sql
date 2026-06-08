-- ============================================================================
-- System Settings — per-workspace configuration plus the small set of
-- tables the settings UI consumes.
--
--   system_settings           — one row per workspace; logo, company info
--   notification_preferences  — flags for the notification cards + their
--                               sub-option checkboxes
--   api_keys                  — personal API tokens (one default + zero+
--                               extras per workspace)
--   activity_log              — login / IP audit trail; rows are inserted
--                               by the auth pipeline, settings only reads
-- ============================================================================

-- ----------------------------------------------------------------------------
-- system_settings — singleton-per-workspace
-- ----------------------------------------------------------------------------
create table if not exists public.system_settings (
  workspace_user_id  uuid primary key references auth.users(id) on delete cascade,

  -- Branding
  logo_url           text not null default '',

  -- Business details (per the design's "פרטי העסק בסיסיים" group)
  company_name       text not null default '',
  business_id        text not null default '', -- ח.פ / ע.מ
  phone              text not null default '',
  email              text not null default '',
  city               text not null default '',
  address            text not null default '',
  postal_code        text not null default '',

  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

alter table public.system_settings enable row level security;

drop policy if exists "own_select_system_settings" on public.system_settings;
create policy "own_select_system_settings" on public.system_settings
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_system_settings" on public.system_settings;
create policy "own_insert_system_settings" on public.system_settings
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_system_settings" on public.system_settings;
create policy "own_update_system_settings" on public.system_settings
  for update using (auth.uid() = workspace_user_id) with check (auth.uid() = workspace_user_id);

drop trigger if exists on_system_settings_update on public.system_settings;
create trigger on_system_settings_update
  before update on public.system_settings
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- notification_preferences — also singleton-per-workspace
-- ----------------------------------------------------------------------------
create table if not exists public.notification_preferences (
  workspace_user_id            uuid primary key references auth.users(id) on delete cascade,

  -- "התראות על משימות במייל" card master toggle + sub options
  email_tasks_enabled          boolean not null default true,
  email_assigned               boolean not null default true,
  email_due_reminder           boolean not null default true,
  email_daily_summary          boolean not null default false,

  -- "הגדרות התראות" (in-app) card master toggle + sub options
  inapp_enabled                boolean not null default true,
  inapp_assigned               boolean not null default true,
  inapp_due_reminder           boolean not null default true,
  inapp_daily_summary          boolean not null default false,

  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;

drop policy if exists "own_select_notification_preferences" on public.notification_preferences;
create policy "own_select_notification_preferences" on public.notification_preferences
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_notification_preferences" on public.notification_preferences;
create policy "own_insert_notification_preferences" on public.notification_preferences
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_notification_preferences" on public.notification_preferences;
create policy "own_update_notification_preferences" on public.notification_preferences
  for update using (auth.uid() = workspace_user_id) with check (auth.uid() = workspace_user_id);

drop trigger if exists on_notification_preferences_update on public.notification_preferences;
create trigger on_notification_preferences_update
  before update on public.notification_preferences
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- api_keys — personal access tokens used by Zapier / Make / custom code.
-- We persist a sha-256 hash; the plaintext is shown ONCE on creation. The
-- `last_chars` column stores the trailing 6 chars so the UI can display a
-- recognisable suffix without exposing the secret.
-- ----------------------------------------------------------------------------
create table if not exists public.api_keys (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,

  name                text not null default 'מפתח API אישי',
  key_hash            text not null,
  /* First 8 + masked + last 6 chars, e.g. "69e6cf88…******" — used by the
     settings UI to render a recognisable preview. */
  preview             text not null default '',

  created_at          timestamptz not null default now(),
  last_used_at        timestamptz,
  revoked_at          timestamptz
);

create index if not exists api_keys_workspace_idx
  on public.api_keys (workspace_user_id, created_at desc);

alter table public.api_keys enable row level security;

drop policy if exists "own_select_api_keys" on public.api_keys;
create policy "own_select_api_keys" on public.api_keys
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_api_keys" on public.api_keys;
create policy "own_insert_api_keys" on public.api_keys
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_api_keys" on public.api_keys;
create policy "own_update_api_keys" on public.api_keys
  for update using (auth.uid() = workspace_user_id) with check (auth.uid() = workspace_user_id);

drop policy if exists "own_delete_api_keys" on public.api_keys;
create policy "own_delete_api_keys" on public.api_keys
  for delete using (auth.uid() = workspace_user_id);

-- ----------------------------------------------------------------------------
-- activity_log — login / IP audit trail. The settings UI is READ-only;
-- rows are inserted by the auth pipeline whenever a session opens.
-- (Until that pipeline lands, the table is simply empty.)
-- ----------------------------------------------------------------------------
create table if not exists public.activity_log (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,
  actor_email         text not null default '',
  actor_name          text not null default '',

  ip_address          text not null default '',
  device              text not null default '',
  browser             text not null default '',
  status              text not null default 'success'
                        check (status in ('success', 'failure', 'unknown')),

  created_at          timestamptz not null default now()
);

create index if not exists activity_log_workspace_idx
  on public.activity_log (workspace_user_id, created_at desc);

alter table public.activity_log enable row level security;

drop policy if exists "own_select_activity_log" on public.activity_log;
create policy "own_select_activity_log" on public.activity_log
  for select using (auth.uid() = workspace_user_id);

-- Inserts come from server-side code with a service-role key, so the
-- table needs no insert policy for clients.
