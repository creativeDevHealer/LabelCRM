-- ============================================================================
-- Personal vs Team AI insights (client request, Ron 2026-10-22).
--
--   1. New role capability `view_team_ai_insights` in
--      `team_roles.system_permissions` ("צפייה בתובנות AI של הצוות").
--      Seeded ON for the system admin role, OFF for every other role, for
--      EXISTING roles (backfill below) and for future workspaces
--      (seed_default_team_roles). The team owner always has it — that is
--      decided by ownership, not by any role row.
--   2. `ai_insights` — server-side store for generated insights:
--        scope 'personal' → one row per (team, user, kind, subject); only that
--                           user can read/write it. Replaces the per-browser
--                           localStorage cache, so it follows the user across
--                           devices.
--        scope 'team'     → one shared row per (team, kind, subject); readable
--                           and writable only by holders of the capability.
--      `input_hash` is a hash of exactly what the prompt was built from, so a
--      row is reused (no OpenAI call) until the underlying data changes.
--   3. Helpers `can_view_team_ai_insights(team_id)` (read side, also used by
--      the server action as its permission check) and
--      `can_write_team_ai_insights(team_id)` (write side; excludes read-only
--      Super Admin impersonation, mirroring readable/writable_team_ids).
--
-- Per-member overrides: the permission model is per ROLE only (team_roles →
-- team_memberships.role_id); there is no per-member override column anywhere,
-- so none is introduced here. Granting/revoking = editing the role.
-- ============================================================================

/* ========================================================================== */
/* STEP 1 — the capability flag on existing roles.                            */
/*                                                                            */
/* Only roles that don't carry the key yet are touched, so re-running this    */
/* (or running it after an owner already toggled the flag) never overrides a  */
/* deliberate choice.                                                         */
/*                                                                            */
/* "Admin" = the seeded system admin role. It is matched by its seeded name   */
/* OR — to survive an owner renaming it — by being a system role that holds   */
/* `architecture_changes` (only the admin role is seeded with it).            */
/* ========================================================================== */

update public.team_roles
   set system_permissions =
         coalesce(system_permissions, '{}'::jsonb)
         || jsonb_build_object(
              'view_team_ai_insights',
              is_system and (
                name = 'מנהל מערכת'
                or coalesce(system_permissions ->> 'architecture_changes', 'false') = 'true'
              )
            )
 where not (coalesce(system_permissions, '{}'::jsonb) ? 'view_team_ai_insights');

/* New workspaces: same seed as 20260606140000 plus the new key. */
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
      jsonb_build_object('export_import', true, 'architecture_changes', true,
                         'view_team_ai_insights', true)),
    (uid, 'מנהל מכירות', true,
      jsonb_build_object(
        'dashboard', 'view',
        'contacts',  'edit',
        'tasks',     'edit',
        'pipeline',  'edit',
        'documents', 'view',
        'calendar',  'edit'
      ),
      jsonb_build_object('export_import', true, 'architecture_changes', false,
                         'view_team_ai_insights', false)),
    (uid, 'איש מכירות', true,
      jsonb_build_object(
        'dashboard', 'view',
        'contacts',  'edit',
        'tasks',     'edit',
        'pipeline',  'edit',
        'documents', 'view',
        'calendar',  'edit'
      ),
      jsonb_build_object('export_import', false, 'architecture_changes', false,
                         'view_team_ai_insights', false)),
    (uid, 'תמיכה', true,
      jsonb_build_object(
        'dashboard', 'view',
        'contacts',  'view',
        'tasks',     'view',
        'pipeline',  'view',
        'documents', 'view',
        'calendar',  'view'
      ),
      jsonb_build_object('export_import', false, 'architecture_changes', false,
                         'view_team_ai_insights', false))
  on conflict do nothing;
end;
$$;

/* ========================================================================== */
/* STEP 2 — permission helpers.                                               */
/*                                                                            */
/* security definer for the same reason as readable_team_ids: they read       */
/* teams / team_memberships / team_roles without RLS recursion. A missing key */
/* or a member without a role counts as NO permission (fail closed) — unlike  */
/* module permissions, where a missing key means 'view'.                      */
/* ========================================================================== */

create or replace function public.can_view_team_ai_insights(p_team_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
           select 1 from public.teams t
            where t.id = p_team_id and t.owner_user_id = auth.uid()
         )
      or exists (
           select 1
             from public.team_memberships m
             join public.team_roles r on r.id = m.role_id
            where m.team_id = p_team_id
              and m.user_id = auth.uid()
              and r.system_permissions ->> 'view_team_ai_insights' = 'true'
         )
      -- Super Admin §23/§24: both impersonation modes may read.
      or exists (
           select 1 from public.impersonated_team_ids(false) i where i = p_team_id
         )
$$;

create or replace function public.can_write_team_ai_insights(p_team_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
           select 1 from public.teams t
            where t.id = p_team_id and t.owner_user_id = auth.uid()
         )
      or exists (
           select 1
             from public.team_memberships m
             join public.team_roles r on r.id = m.role_id
            where m.team_id = p_team_id
              and m.user_id = auth.uid()
              and r.system_permissions ->> 'view_team_ai_insights' = 'true'
         )
      -- Super Admin §24 only — a read-only §23 session must not write.
      or exists (
           select 1 from public.impersonated_team_ids(true) i where i = p_team_id
         )
$$;

/* Personal rows: the caller must still belong to the team the row was
   generated in (the text is derived from that team's data — leaving the team
   must cut access to it). */
create or replace function public.ai_insights_team_member(
  p_team_id uuid,
  p_require_write boolean
)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
           select 1 from public.teams t
            where t.id = p_team_id and t.owner_user_id = auth.uid()
         )
      or exists (
           select 1 from public.team_memberships m
            where m.team_id = p_team_id and m.user_id = auth.uid()
         )
      or exists (
           select 1 from public.impersonated_team_ids(p_require_write) i
            where i = p_team_id
         )
$$;

/* ========================================================================== */
/* STEP 3 — the store.                                                        */
/* ========================================================================== */

create table if not exists public.ai_insights (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid not null references public.teams(id) on delete cascade,
  scope        text not null check (scope in ('personal', 'team')),
  /* Required for personal rows, null for team rows (check below). */
  user_id      uuid references auth.users(id) on delete cascade,
  kind         text not null check (kind in ('dashboard', 'event')),
  /* 'dashboard:<start>:<end>' for the dashboard widget (one row per date
     range, so flipping ranges doesn't thrash a single row), the calendar
     event id for event insights. */
  subject_key  text not null check (char_length(subject_key) between 1 and 200),
  input_hash   text not null check (char_length(input_hash) between 1 and 200),
  content      jsonb not null,
  /* Unique-key helper: Postgres treats NULLs as distinct, and PostgREST's
     upsert can only target plain columns, so the "coalesce(user_id)" of the
     spec is materialised here. */
  user_key     uuid generated always as (
                 coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)
               ) stored,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint ai_insights_scope_user_ck
    check ((scope = 'personal') = (user_id is not null)),
  constraint ai_insights_subject_uq
    unique (team_id, scope, user_key, kind, subject_key)
);

create index if not exists ai_insights_user_idx
  on public.ai_insights (user_id) where user_id is not null;

drop trigger if exists on_ai_insights_update on public.ai_insights;
create trigger on_ai_insights_update
  before update on public.ai_insights
  for each row execute function public.touch_updated_at();

alter table public.ai_insights enable row level security;

drop policy if exists "ai_insights_select" on public.ai_insights;
create policy "ai_insights_select" on public.ai_insights
  for select using (
    (scope = 'personal'
      and user_id = auth.uid()
      and public.ai_insights_team_member(team_id, false))
    or
    (scope = 'team' and public.can_view_team_ai_insights(team_id))
  );

drop policy if exists "ai_insights_insert" on public.ai_insights;
create policy "ai_insights_insert" on public.ai_insights
  for insert with check (
    (scope = 'personal'
      and user_id = auth.uid()
      and public.ai_insights_team_member(team_id, true))
    or
    (scope = 'team' and user_id is null
      and public.can_write_team_ai_insights(team_id))
  );

drop policy if exists "ai_insights_update" on public.ai_insights;
create policy "ai_insights_update" on public.ai_insights
  for update
  using (
    (scope = 'personal'
      and user_id = auth.uid()
      and public.ai_insights_team_member(team_id, true))
    or
    (scope = 'team' and public.can_write_team_ai_insights(team_id))
  )
  with check (
    (scope = 'personal'
      and user_id = auth.uid()
      and public.ai_insights_team_member(team_id, true))
    or
    (scope = 'team' and user_id is null
      and public.can_write_team_ai_insights(team_id))
  );

/* Users may clear their own personal rows; team rows are only replaced, never
   deleted from the app (team deletion cascades). */
drop policy if exists "ai_insights_delete_own" on public.ai_insights;
create policy "ai_insights_delete_own" on public.ai_insights
  for delete using (scope = 'personal' and user_id = auth.uid());

comment on table public.ai_insights is
  'Generated AI insights. scope=personal: per user (RLS: owner only). '
  'scope=team: shared, RLS-gated by can_view_team_ai_insights / '
  'can_write_team_ai_insights (role capability view_team_ai_insights, owner '
  'always). Rows are reused while input_hash matches.';
