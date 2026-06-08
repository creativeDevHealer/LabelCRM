-- ============================================================================
-- User Management — workspace-scoped team members + roles with module &
-- system permissions. The owner (auth.users.id = workspace_user_id) creates
-- roles and team members under their workspace. Per-row RLS is keyed off
-- workspace_user_id so the existing single-tenant model carries over until
-- the broader multi-user / shared-workspace work lands.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- roles
-- ----------------------------------------------------------------------------
create table if not exists public.team_roles (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,

  name                text not null,
  /* Marks rows that the system seeded — protected from rename / delete so
     the "Admin" / "Sales Manager" / "Salesman" / "Support" defaults always
     exist. Custom roles are is_system = false. */
  is_system           boolean not null default false,

  /* Per-module permission map. Keys are module ids (dashboard, contacts,
     tasks, pipeline, documents, calendar). Values are one of
     'none' | 'view' | 'edit'. Stored as jsonb so adding a new module
     doesn't require a schema migration. */
  module_permissions  jsonb not null default '{}'::jsonb,

  /* System-wide capability flags — true grants the action. Today:
       export_import           — bulk data import / export
       architecture_changes    — can create/edit segments, fields, pipelines,
                                 settings (the "Architecture" superpower)
     New flags slot in by adding a key — no migration required. */
  system_permissions  jsonb not null default jsonb_build_object(
    'export_import', false,
    'architecture_changes', false
  ),

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists team_roles_workspace_idx
  on public.team_roles (workspace_user_id, created_at);

alter table public.team_roles enable row level security;

drop policy if exists "own_select_team_roles" on public.team_roles;
create policy "own_select_team_roles" on public.team_roles
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_team_roles" on public.team_roles;
create policy "own_insert_team_roles" on public.team_roles
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_team_roles" on public.team_roles;
create policy "own_update_team_roles" on public.team_roles
  for update using (auth.uid() = workspace_user_id) with check (auth.uid() = workspace_user_id);

drop policy if exists "own_delete_team_roles" on public.team_roles;
create policy "own_delete_team_roles" on public.team_roles
  for delete using (auth.uid() = workspace_user_id and is_system = false);

drop trigger if exists on_team_roles_update on public.team_roles;
create trigger on_team_roles_update
  before update on public.team_roles
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- team_members
-- ----------------------------------------------------------------------------
create table if not exists public.team_members (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,

  full_name           text not null default '',
  email               text not null default '',
  phone               text not null default '',
  /* Storage path inside the `avatars` bucket or full URL; empty string
     means "show the initials avatar." */
  avatar_url          text not null default '',

  role_id             uuid references public.team_roles(id) on delete set null,
  /* Cached role name — denormalised so the users grid can render without
     a join. Refreshed whenever role_id changes. */
  role_name           text not null default '',

  status              text not null default 'active'
                        check (status in ('active', 'suspended')),
  last_login_at       timestamptz,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists team_members_workspace_idx
  on public.team_members (workspace_user_id, created_at desc);
create index if not exists team_members_role_idx
  on public.team_members (role_id);

alter table public.team_members enable row level security;

drop policy if exists "own_select_team_members" on public.team_members;
create policy "own_select_team_members" on public.team_members
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_team_members" on public.team_members;
create policy "own_insert_team_members" on public.team_members
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_team_members" on public.team_members;
create policy "own_update_team_members" on public.team_members
  for update using (auth.uid() = workspace_user_id) with check (auth.uid() = workspace_user_id);

drop policy if exists "own_delete_team_members" on public.team_members;
create policy "own_delete_team_members" on public.team_members
  for delete using (auth.uid() = workspace_user_id);

drop trigger if exists on_team_members_update on public.team_members;
create trigger on_team_members_update
  before update on public.team_members
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- Seed system roles for every existing + future workspace.
-- ----------------------------------------------------------------------------
create or replace function public.seed_default_team_roles(uid uuid)
returns void language plpgsql security definer as $$
begin
  insert into public.team_roles (workspace_user_id, name, is_system, module_permissions, system_permissions)
  values
    (uid, 'מנהל מערכת', true,
      jsonb_build_object(
        'dashboard', 'edit',
        'contacts',  'edit',
        'tasks',     'edit',
        'pipeline',  'edit',
        'documents', 'edit',
        'calendar',  'edit'
      ),
      jsonb_build_object('export_import', true, 'architecture_changes', true)),
    (uid, 'מנהל מכירות', true,
      jsonb_build_object(
        'dashboard', 'view',
        'contacts',  'edit',
        'tasks',     'edit',
        'pipeline',  'edit',
        'documents', 'view',
        'calendar',  'edit'
      ),
      jsonb_build_object('export_import', true, 'architecture_changes', false)),
    (uid, 'איש מכירות', true,
      jsonb_build_object(
        'dashboard', 'view',
        'contacts',  'edit',
        'tasks',     'edit',
        'pipeline',  'edit',
        'documents', 'view',
        'calendar',  'edit'
      ),
      jsonb_build_object('export_import', false, 'architecture_changes', false)),
    (uid, 'תמיכה', true,
      jsonb_build_object(
        'dashboard', 'view',
        'contacts',  'view',
        'tasks',     'view',
        'pipeline',  'view',
        'documents', 'view',
        'calendar',  'view'
      ),
      jsonb_build_object('export_import', false, 'architecture_changes', false))
  on conflict do nothing;
end;
$$;

-- Backfill for users that signed up before this migration ran.
do $$
declare u record;
begin
  for u in select id from auth.users loop
    perform public.seed_default_team_roles(u.id);
  end loop;
end $$;

-- Hook into new signups so freshly-onboarded workspaces start with the
-- system roles in place. Folds into the existing on_auth_user_created
-- trigger (defined alongside profiles) — we just append our seeder.
create or replace function public.on_auth_user_created_seed_team_roles()
returns trigger language plpgsql security definer as $$
begin
  perform public.seed_default_team_roles(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_team_roles on auth.users;
create trigger on_auth_user_created_team_roles
  after insert on auth.users
  for each row execute function public.on_auth_user_created_seed_team_roles();
