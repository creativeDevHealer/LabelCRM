-- ============================================================================
-- user_integrations — per-workspace connection state for the integration
-- catalog shown on /dashboard/integrations.
--
-- The catalog itself (id, name, description, icon, category) is static
-- and lives in src/lib/db/integrations-catalog.ts; this table only
-- stores what the user has CONFIGURED for each integration:
--   - state           : 'connected' | 'waiting' (post-setup but not
--                       active yet) | 'disconnected' (default; row may
--                       not even exist).
--   - config          : provider-specific JSON (webhook URL, page id,
--                       OAuth tokens, etc).
--   - connected_at    : timestamp when the user finished setup.
-- A row is keyed by (workspace_user_id, integration_id) — at most one
-- per integration per workspace.
-- ============================================================================

create table if not exists public.user_integrations (
  workspace_user_id  uuid not null references auth.users(id) on delete cascade,
  integration_id     text not null,

  state              text not null default 'disconnected'
                       check (state in ('connected', 'waiting', 'disconnected')),
  config             jsonb not null default '{}'::jsonb,

  connected_at       timestamptz,
  updated_at         timestamptz not null default now(),

  primary key (workspace_user_id, integration_id)
);

create index if not exists user_integrations_workspace_idx
  on public.user_integrations (workspace_user_id);

alter table public.user_integrations enable row level security;

drop policy if exists "own_select_user_integrations" on public.user_integrations;
create policy "own_select_user_integrations" on public.user_integrations
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_user_integrations" on public.user_integrations;
create policy "own_insert_user_integrations" on public.user_integrations
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_user_integrations" on public.user_integrations;
create policy "own_update_user_integrations" on public.user_integrations
  for update using (auth.uid() = workspace_user_id) with check (auth.uid() = workspace_user_id);

drop policy if exists "own_delete_user_integrations" on public.user_integrations;
create policy "own_delete_user_integrations" on public.user_integrations
  for delete using (auth.uid() = workspace_user_id);

drop trigger if exists on_user_integrations_update on public.user_integrations;
create trigger on_user_integrations_update
  before update on public.user_integrations
  for each row execute function public.touch_updated_at();
