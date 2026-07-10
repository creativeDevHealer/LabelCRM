-- ============================================================================
-- Phase 2 of the multi-tenancy refactor — TEAM-SCOPED BUSINESS DATA.
--
-- Phase 1 (20260622120000) added teams / memberships / invitations but left
-- every business table scoped `user_id = auth.uid()`. This migration:
--
--   1. Adds `team_id` to every business table (7 core + 11 child tables)
--      and backfills it to the creator's personal team (earliest owned).
--   2. Installs a BEFORE INSERT trigger that fills a missing team_id —
--      child rows inherit from their parent row; core rows fall back to
--      the creator's personal team (covers service-role paths like the
--      Facebook lead webhook that don't know about teams yet).
--   3. Replaces the per-user RLS policies with team policies driven by the
--      EXISTING role permission model: `team_roles.module_permissions`
--      ('none' | 'view' | 'edit' per module). The team owner always has
--      full access; members get their role's module permission; a member
--      with no role is read-only.
--   4. Re-keys the human-facing document counter unique(user_id, doc_number)
--      → unique(team_id, doc_number). Safe on backfilled data: personal
--      teams are 1:1 with users, so no collisions can exist yet.
--   5. Adds ADDITIVE storage read policies so teammates can open files
--      stored under `<uploader_user_id>/...` paths. Writes stay owner-only.
--   6. Lets members read the team_roles rows of teams they belong to (the
--      switcher was showing "חבר/ה" because the role row was RLS-hidden).
--
-- Deliberately untouched:
--   - Token-based SECURITY DEFINER RPCs (document signing, invitation
--     accept) — they bypass RLS by design.
--   - PERSONAL tables (profiles, notifications, settings, api keys,
--     integrations, dashboard layout, assistant chat) — stay per-user.
--   - Google-sync dedup constraints unique(user_id, external_id) — sync is
--     per Google ACCOUNT, which belongs to a user, not a team.
--   - Billing — the subscription belongs to the paying user.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- STEP 1 — Permission helpers.
--
-- `security definer` so they can read teams / team_memberships / team_roles
-- without RLS recursion. They take no table columns as input in policy
-- bodies (`team_id in (select ...)`), so Postgres evaluates them once per
-- statement (InitPlan), not once per row.
-- ----------------------------------------------------------------------------

-- Teams whose module `p_module` the current user may READ:
--   - teams they own, plus
--   - teams where their membership role grants 'view' or 'edit'.
--     A missing role / missing module key counts as 'view' (read-only).
create or replace function public.readable_team_ids(p_module text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select t.id from public.teams t where t.owner_user_id = auth.uid()
  union
  select m.team_id
    from public.team_memberships m
    left join public.team_roles r on r.id = m.role_id
    where m.user_id = auth.uid()
      and coalesce(r.module_permissions ->> p_module, 'view') in ('view', 'edit')
$$;

-- Teams whose module `p_module` the current user may WRITE:
--   - teams they own, plus
--   - teams where their membership role grants 'edit'. No role → no writes.
create or replace function public.writable_team_ids(p_module text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select t.id from public.teams t where t.owner_user_id = auth.uid()
  union
  select m.team_id
    from public.team_memberships m
    join public.team_roles r on r.id = m.role_id
    where m.user_id = auth.uid()
      and r.module_permissions ->> p_module = 'edit'
$$;

-- The user's personal team = the earliest team they own. Used by the
-- default-stamping trigger and the backfill below.
create or replace function public.personal_team_id(p_user_id uuid)
returns uuid
language sql stable security definer
set search_path = public
as $$
  select t.id from public.teams t
    where t.owner_user_id = p_user_id
    order by t.created_at asc
    limit 1
$$;

-- ----------------------------------------------------------------------------
-- STEP 2 — team_id columns + indexes + backfill.
-- ----------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    -- core
    'contacts', 'tasks', 'pipelines', 'pipeline_items', 'documents',
    'calendars', 'calendar_events',
    -- children (each already denormalises user_id; team_id mirrors that)
    'contact_tasks', 'contact_processes', 'contact_linked_processes',
    'contact_quotes', 'contact_documents', 'contact_meetings',
    'contact_activities', 'task_activities', 'document_activities',
    'pipeline_item_activities', 'pipeline_item_attachments'
  ] loop
    execute format(
      'alter table public.%I add column if not exists team_id uuid references public.teams(id) on delete cascade',
      t);
    execute format(
      'create index if not exists %I on public.%I (team_id)',
      t || '_team_idx', t);
    -- Backfill: every pre-Phase-2 row belongs to its creator's personal team.
    execute format(
      'update public.%I set team_id = public.personal_team_id(user_id) where team_id is null',
      t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- STEP 3 — Default-stamping trigger.
--
-- Generic BEFORE INSERT filler. With trigger args (parent_table, parent_fk
-- column) a child row inherits team_id from its parent; without args (or if
-- the parent lookup finds nothing) it falls back to the creator's personal
-- team. The app layer stamps team_id explicitly — this is the safety net
-- for service-role inserts (webhooks) and any missed code path.
-- ----------------------------------------------------------------------------

create or replace function public.fill_team_id()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_parent_id uuid;
begin
  if new.team_id is not null then
    return new;
  end if;
  if tg_nargs >= 2 then
    v_parent_id := (to_jsonb(new) ->> tg_argv[1])::uuid;
    if v_parent_id is not null then
      execute format('select team_id from public.%I where id = $1', tg_argv[0])
        into new.team_id
        using v_parent_id;
    end if;
  end if;
  if new.team_id is null then
    new.team_id := public.personal_team_id(coalesce(new.user_id, auth.uid()));
  end if;
  return new;
end;
$$;

-- Core tables — personal-team fallback only.
do $$
declare t text;
begin
  foreach t in array array[
    'contacts', 'tasks', 'pipelines', 'documents', 'calendars'
  ] loop
    execute format('drop trigger if exists fill_team_id on public.%I', t);
    execute format(
      'create trigger fill_team_id before insert on public.%I
         for each row execute function public.fill_team_id()', t);
  end loop;
end $$;

-- Tables with a natural parent — inherit the parent's team.
do $$
declare m text[];
begin
  foreach m slice 1 in array array[
    ['pipeline_items',            'pipelines',      'pipeline_id'],
    ['calendar_events',           'calendars',      'calendar_id'],
    ['contact_tasks',             'contacts',       'contact_id'],
    ['contact_processes',         'contacts',       'contact_id'],
    ['contact_linked_processes',  'contacts',       'contact_id'],
    ['contact_quotes',            'contacts',       'contact_id'],
    ['contact_documents',         'contacts',       'contact_id'],
    ['contact_meetings',          'contacts',       'contact_id'],
    ['contact_activities',        'contacts',       'contact_id'],
    ['task_activities',           'tasks',          'task_id'],
    ['document_activities',       'documents',      'document_id'],
    ['pipeline_item_activities',  'pipeline_items', 'item_id'],
    ['pipeline_item_attachments', 'pipeline_items', 'item_id']
  ] loop
    execute format('drop trigger if exists fill_team_id on public.%I', m[1]);
    execute format(
      'create trigger fill_team_id before insert on public.%I
         for each row execute function public.fill_team_id(%L, %L)',
      m[1], m[2], m[3]);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- STEP 4 — RLS rewrite: per-user policies → team + module-permission policies.
--
-- Old policies are dropped by their exact historical names; new policies are
-- uniform. INSERT additionally pins user_id to the caller so the creator
-- stamp can't be forged (service-role writes bypass RLS and are unaffected).
-- ----------------------------------------------------------------------------

-- 4a. Drop the legacy per-user policies.
drop policy if exists "Users can view own contacts"   on public.contacts;
drop policy if exists "Users can insert own contacts" on public.contacts;
drop policy if exists "Users can update own contacts" on public.contacts;
drop policy if exists "Users can delete own contacts" on public.contacts;

drop policy if exists "Users can view own tasks"   on public.tasks;
drop policy if exists "Users can insert own tasks" on public.tasks;
drop policy if exists "Users can update own tasks" on public.tasks;
drop policy if exists "Users can delete own tasks" on public.tasks;

drop policy if exists "Users can view own pipelines"   on public.pipelines;
drop policy if exists "Users can insert own pipelines" on public.pipelines;
drop policy if exists "Users can update own pipelines" on public.pipelines;
drop policy if exists "Users can delete own pipelines" on public.pipelines;

drop policy if exists "Users can view own pipeline items"   on public.pipeline_items;
drop policy if exists "Users can insert own pipeline items" on public.pipeline_items;
drop policy if exists "Users can update own pipeline items" on public.pipeline_items;
drop policy if exists "Users can delete own pipeline items" on public.pipeline_items;

drop policy if exists "Users can view own documents"   on public.documents;
drop policy if exists "Users can insert own documents" on public.documents;
drop policy if exists "Users can update own documents" on public.documents;
drop policy if exists "Users can delete own documents" on public.documents;

drop policy if exists "own_select_calendars" on public.calendars;
drop policy if exists "own_insert_calendars" on public.calendars;
drop policy if exists "own_update_calendars" on public.calendars;
drop policy if exists "own_delete_calendars" on public.calendars;

drop policy if exists "own_select_events" on public.calendar_events;
drop policy if exists "own_insert_events" on public.calendar_events;
drop policy if exists "own_update_events" on public.calendar_events;
drop policy if exists "own_delete_events" on public.calendar_events;

-- Child tables all used the generic own_* names.
do $$
declare t text;
begin
  foreach t in array array[
    'contact_tasks', 'contact_processes', 'contact_linked_processes',
    'contact_quotes', 'contact_documents', 'contact_meetings',
    'contact_activities', 'task_activities', 'document_activities',
    'pipeline_item_activities', 'pipeline_item_attachments'
  ] loop
    execute format('drop policy if exists "own_select" on public.%I', t);
    execute format('drop policy if exists "own_insert" on public.%I', t);
    execute format('drop policy if exists "own_update" on public.%I', t);
    execute format('drop policy if exists "own_delete" on public.%I', t);
  end loop;
end $$;

-- 4b. Create the team policies, table → module mapping.
do $$
declare m text[];
begin
  foreach m slice 1 in array array[
    ['contacts',                  'contacts'],
    ['contact_tasks',             'contacts'],
    ['contact_processes',         'contacts'],
    ['contact_linked_processes',  'contacts'],
    ['contact_quotes',            'contacts'],
    ['contact_documents',         'contacts'],
    ['contact_meetings',          'contacts'],
    ['contact_activities',        'contacts'],
    ['tasks',                     'tasks'],
    ['task_activities',           'tasks'],
    ['pipelines',                 'pipeline'],
    ['pipeline_items',            'pipeline'],
    ['pipeline_item_activities',  'pipeline'],
    ['pipeline_item_attachments', 'pipeline'],
    ['documents',                 'documents'],
    ['document_activities',       'documents'],
    ['calendars',                 'calendar'],
    ['calendar_events',           'calendar']
  ] loop
    execute format(
      'create policy "team_select" on public.%I for select
         using (team_id in (select public.readable_team_ids(%L)))',
      m[1], m[2]);
    execute format(
      'create policy "team_insert" on public.%I for insert
         with check (
           team_id in (select public.writable_team_ids(%L))
           and user_id = auth.uid()
         )',
      m[1], m[2]);
    execute format(
      'create policy "team_update" on public.%I for update
         using (team_id in (select public.writable_team_ids(%L)))
         with check (team_id in (select public.writable_team_ids(%L)))',
      m[1], m[2], m[2]);
    execute format(
      'create policy "team_delete" on public.%I for delete
         using (team_id in (select public.writable_team_ids(%L)))',
      m[1], m[2]);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- STEP 5 — Document numbering becomes per-team.
-- ----------------------------------------------------------------------------

alter table public.documents
  drop constraint if exists documents_user_id_doc_number_key;
create unique index if not exists documents_team_doc_number_unique
  on public.documents (team_id, doc_number);

-- ----------------------------------------------------------------------------
-- STEP 6 — Storage: teammates may READ files under an uploader's folder.
-- Additive policies (RLS policies are OR-ed); uploads/deletes stay owner-only.
-- Buckets store paths as <uploader_user_id>/... — a reader qualifies when
-- they share at least one team with the uploader (owners hold a membership
-- row in their own team, so the self-join covers owner↔member both ways).
-- ----------------------------------------------------------------------------

do $$
declare b text;
begin
  foreach b in array array['contact-documents', 'documents', 'pipeline-attachments'] loop
    execute format('drop policy if exists %I on storage.objects', 'team read ' || b);
    execute format(
      $p$create policy %I on storage.objects for select to authenticated
        using (
          bucket_id = %L
          and exists (
            select 1
              from public.team_memberships mine
              join public.team_memberships theirs on theirs.team_id = mine.team_id
              where mine.user_id = auth.uid()
                and theirs.user_id::text = (storage.foldername(name))[1]
          )
        )$p$,
      'team read ' || b, b);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- STEP 7 — Members can read the role definitions of teams they belong to.
-- (Roles are keyed by the owner's workspace_user_id; without this, a member
-- couldn't even resolve their own role name — the switcher fell back to
-- "חבר/ה" for everyone.)
-- ----------------------------------------------------------------------------

drop policy if exists "member_select_team_roles" on public.team_roles;
create policy "member_select_team_roles" on public.team_roles
  for select using (
    exists (
      select 1
        from public.teams t
        join public.team_memberships m on m.team_id = t.id
        where t.owner_user_id = team_roles.workspace_user_id
          and m.user_id = auth.uid()
    )
  );
