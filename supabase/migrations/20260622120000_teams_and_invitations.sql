-- ============================================================================
-- Phase 1 of multi-tenancy refactor — TEAM IDENTITY + INVITATIONS.
--
-- This migration introduces the Vercel/Resend-style team model: every auth
-- user owns one personal team by default and can be a member of additional
-- teams via invitations. The schema for *business data* (contacts, tasks,
-- pipelines, documents, calendars, etc.) is unchanged in this migration —
-- those tables still scope by `user_id = auth.uid()` and remain per-user.
-- Phase 2 of the refactor will add `team_id` columns + rewrite RLS on those
-- tables to grant access across all members of the same team.
--
-- Schema overview:
--   teams              — one row per team. `owner_user_id` is the admin.
--   team_memberships   — auth.users × teams with a role assignment.
--                        Required source-of-truth for "who's on this team".
--   team_invitations   — pending email invitations with a random token.
--                        On accept, a `team_memberships` row is inserted
--                        and the invitation is marked accepted.
--
-- Side effects on existing tables: none — `team_roles` and `team_members`
-- remain workspace-scoped during Phase 1 and are migrated in Phase 2.
--
-- Backfill: for every existing auth user we create a personal team named
-- after their profile (company_name → full_name → "Team") and insert an
-- owner membership. After Phase 1 ships, every user has at least one team
-- they can switch to.
--
-- Order matters here: all CREATE TABLE statements come first (since
-- policies reference cross-table EXISTS subqueries), then the RLS
-- policies that wire the access rules between them, then the RPCs and
-- triggers that depend on everything else being in place.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- STEP 1 — Tables (no cross-references yet, just the schema)
-- ----------------------------------------------------------------------------

create table if not exists public.teams (
  id              uuid primary key default gen_random_uuid(),
  owner_user_id   uuid not null references auth.users(id) on delete cascade,
  /* Display name shown in the team switcher. The personal team that gets
     auto-created on signup defaults to the profile's `company_name` or
     full_name; the user can rename later. */
  name            text not null default 'Team',
  /* Url-safe slug for future use (e.g. /dashboard/teams/<slug>/settings).
     Not enforced unique yet — kept for future routing. */
  slug            text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists teams_owner_idx
  on public.teams (owner_user_id, created_at);

create table if not exists public.team_memberships (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references public.teams(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role_id     uuid references public.team_roles(id) on delete set null,
  joined_at   timestamptz not null default now(),

  -- A user can only have ONE membership row per team. Re-accepting the
  -- same invitation must be idempotent — this constraint plus
  -- `on conflict (team_id, user_id) do nothing` in the accept code
  -- handles that.
  unique (team_id, user_id)
);

create index if not exists team_memberships_user_idx
  on public.team_memberships (user_id);

create table if not exists public.team_invitations (
  id              uuid primary key default gen_random_uuid(),
  team_id         uuid not null references public.teams(id) on delete cascade,
  email           text not null,
  role_id         uuid references public.team_roles(id) on delete set null,
  /* Long random token used in the invitation URL. The accept page reads
     it from the path and we look up the invitation by token. 32 bytes
     of randomness rendered as hex → 64 chars. Generated server-side in
     the action via `crypto.randomBytes`. */
  token           text not null,
  invited_by      uuid not null references auth.users(id) on delete cascade,
  expires_at      timestamptz not null default (now() + interval '14 days'),
  accepted_at     timestamptz,
  revoked_at      timestamptz,
  created_at      timestamptz not null default now(),

  -- Tokens are globally unique. Stored as plain text since they're
  -- already cryptographically random — no need to hash.
  unique (token),
  -- Spec: lowercase the email before storing so case differences
  -- don't slip past the unique check.
  email_lower     text generated always as (lower(email)) stored
);

-- Only one PENDING invite per (team, email). Re-inviting an already-
-- pending email collides on this partial unique index instead of
-- silently creating duplicates.
create unique index if not exists team_invitations_unique_pending
  on public.team_invitations (team_id, email_lower)
  where accepted_at is null and revoked_at is null;

create index if not exists team_invitations_token_idx
  on public.team_invitations (token);

create index if not exists team_invitations_team_idx
  on public.team_invitations (team_id, created_at desc);

-- ----------------------------------------------------------------------------
-- STEP 2 — Triggers (touch_updated_at on teams; rls toggled in step 3)
-- ----------------------------------------------------------------------------

drop trigger if exists on_teams_update on public.teams;
create trigger on_teams_update
  before update on public.teams
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- STEP 3 — Enable RLS + write policies. Policies can now reference all
-- three tables since the schema is in place.
-- ----------------------------------------------------------------------------

alter table public.teams enable row level security;
alter table public.team_memberships enable row level security;
alter table public.team_invitations enable row level security;

-- ---- teams ----------------------------------------------------------------

-- Membership-based access — you can see a team if you're a member of it.
drop policy if exists "member_select_teams" on public.teams;
create policy "member_select_teams" on public.teams
  for select using (
    exists (
      select 1 from public.team_memberships m
      where m.team_id = teams.id and m.user_id = auth.uid()
    )
  );

-- A user can create a team (becomes the owner). Used by the
-- new-user signup trigger; not exposed to clients directly in Phase 1
-- (the personal team is auto-created and that's the only team-creation
-- path for now — multi-team-creation per user is Phase 3).
drop policy if exists "self_insert_teams" on public.teams;
create policy "self_insert_teams" on public.teams
  for insert with check (auth.uid() = owner_user_id);

-- Only the owner can rename / delete the team.
drop policy if exists "owner_update_teams" on public.teams;
create policy "owner_update_teams" on public.teams
  for update using (auth.uid() = owner_user_id)
  with check (auth.uid() = owner_user_id);

drop policy if exists "owner_delete_teams" on public.teams;
create policy "owner_delete_teams" on public.teams
  for delete using (auth.uid() = owner_user_id);

-- ---- team_memberships -----------------------------------------------------

-- A user can see their OWN memberships + memberships in any team they
-- belong to (so the team-management UI can list all teammates).
drop policy if exists "self_or_teammate_select_memberships" on public.team_memberships;
create policy "self_or_teammate_select_memberships" on public.team_memberships
  for select using (
    user_id = auth.uid()
    or exists (
      select 1 from public.team_memberships my
      where my.team_id = team_memberships.team_id
        and my.user_id = auth.uid()
    )
  );

-- The accept flow inserts on behalf of the joining user (themselves) —
-- the security-definer rpc validates the invitation token, then this
-- self-insert policy lets the membership row land.
drop policy if exists "self_insert_memberships" on public.team_memberships;
create policy "self_insert_memberships" on public.team_memberships
  for insert with check (user_id = auth.uid());

-- Only the team owner can change a member's role.
drop policy if exists "owner_update_memberships" on public.team_memberships;
create policy "owner_update_memberships" on public.team_memberships
  for update using (
    exists (
      select 1 from public.teams t
      where t.id = team_memberships.team_id and t.owner_user_id = auth.uid()
    )
  );

-- Removing OTHER members requires owner; a member can remove themselves
-- (leave the team).
drop policy if exists "owner_or_self_delete_memberships" on public.team_memberships;
create policy "owner_or_self_delete_memberships" on public.team_memberships
  for delete using (
    user_id = auth.uid()
    or exists (
      select 1 from public.teams t
      where t.id = team_memberships.team_id and t.owner_user_id = auth.uid()
    )
  );

-- ---- team_invitations -----------------------------------------------------

-- Team members can see the invitations on their team. The accept page
-- needs to look up invitations BY TOKEN without being a member yet —
-- that's served by `lookup_invitation_by_token` rpc instead of relaxing
-- this policy.
drop policy if exists "member_select_invitations" on public.team_invitations;
create policy "member_select_invitations" on public.team_invitations
  for select using (
    exists (
      select 1 from public.team_memberships m
      where m.team_id = team_invitations.team_id and m.user_id = auth.uid()
    )
  );

-- Only the team owner sends invitations. invited_by must be the caller.
drop policy if exists "owner_insert_invitations" on public.team_invitations;
create policy "owner_insert_invitations" on public.team_invitations
  for insert with check (
    invited_by = auth.uid()
    and exists (
      select 1 from public.teams t
      where t.id = team_invitations.team_id and t.owner_user_id = auth.uid()
    )
  );

-- Only the team owner can update / revoke invitations.
drop policy if exists "owner_update_invitations" on public.team_invitations;
create policy "owner_update_invitations" on public.team_invitations
  for update using (
    exists (
      select 1 from public.teams t
      where t.id = team_invitations.team_id and t.owner_user_id = auth.uid()
    )
  );

drop policy if exists "owner_delete_invitations" on public.team_invitations;
create policy "owner_delete_invitations" on public.team_invitations
  for delete using (
    exists (
      select 1 from public.teams t
      where t.id = team_invitations.team_id and t.owner_user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- STEP 4 — RPCs (security definer functions for cross-team-scope operations)
-- ----------------------------------------------------------------------------

-- The accept-invitation page needs to look up an invitation by token
-- WITHOUT being a team member yet. RLS would block the SELECT, so we
-- expose a tightly-scoped rpc that returns just the metadata the accept
-- page needs (team name, role name, expires_at, accepted/revoked
-- flags). The token is the access credential — it's a 64-char random
-- string, treat it like an unguessable bearer token.
create or replace function public.lookup_invitation_by_token(p_token text)
returns table (
  invitation_id   uuid,
  team_id         uuid,
  team_name       text,
  email           text,
  role_id         uuid,
  role_name       text,
  expires_at      timestamptz,
  accepted_at     timestamptz,
  revoked_at      timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    i.id,
    i.team_id,
    t.name,
    i.email,
    i.role_id,
    coalesce(r.name, ''),
    i.expires_at,
    i.accepted_at,
    i.revoked_at
  from public.team_invitations i
  join public.teams t on t.id = i.team_id
  left join public.team_roles r on r.id = i.role_id
  where i.token = p_token
  limit 1
$$;

-- Accept an invitation: validate token + email match + still-pending,
-- insert the membership, mark the invitation accepted. Runs as
-- security definer so the joining user (who isn't yet a member) can
-- insert their own membership row. Idempotent via the unique
-- (team_id, user_id) constraint.
create or replace function public.accept_team_invitation(p_token text)
returns table (
  team_id   uuid,
  team_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invitation record;
  v_user_email text;
begin
  -- Pull invitation by token.
  select i.id, i.team_id, i.email, i.role_id, i.accepted_at, i.revoked_at, i.expires_at
    into v_invitation
    from public.team_invitations i
    where i.token = p_token
    limit 1;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0001';
  end if;
  if v_invitation.accepted_at is not null then
    raise exception 'Invitation already accepted' using errcode = 'P0002';
  end if;
  if v_invitation.revoked_at is not null then
    raise exception 'Invitation revoked' using errcode = 'P0003';
  end if;
  if v_invitation.expires_at < now() then
    raise exception 'Invitation expired' using errcode = 'P0004';
  end if;

  -- Email must match the signed-in user's auth email. This stops user A
  -- from accepting user B's invitation just because they grabbed B's
  -- link.
  select email into v_user_email
    from auth.users
    where id = auth.uid()
    limit 1;
  if v_user_email is null or lower(v_user_email) <> lower(v_invitation.email) then
    raise exception 'Email mismatch' using errcode = 'P0005';
  end if;

  -- Insert membership (idempotent thanks to unique constraint).
  insert into public.team_memberships (team_id, user_id, role_id)
  values (v_invitation.team_id, auth.uid(), v_invitation.role_id)
  on conflict (team_id, user_id) do nothing;

  -- Mark invitation accepted.
  update public.team_invitations
    set accepted_at = now()
    where id = v_invitation.id;

  return query
    select t.id, t.name
    from public.teams t
    where t.id = v_invitation.team_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- STEP 5 — Backfill: create a personal team for every existing auth user,
-- plus their owner membership.
-- ----------------------------------------------------------------------------
do $$
declare u record;
declare v_team_id uuid;
declare v_team_name text;
begin
  for u in select id, email from auth.users loop
    -- Skip if this user already owns a team (e.g. backfill ran before).
    if exists (select 1 from public.teams where owner_user_id = u.id) then
      continue;
    end if;

    -- Try to use the profile's company name or full name as the team
    -- name. Fall back to "Team" if neither is set.
    select coalesce(
             nullif(trim(p.company_name), ''),
             nullif(trim(p.full_name), ''),
             'Team'
           )
      into v_team_name
      from public.profiles p
      where p.id = u.id
      limit 1;
    if v_team_name is null then v_team_name := 'Team'; end if;

    insert into public.teams (owner_user_id, name)
      values (u.id, v_team_name)
      returning id into v_team_id;

    -- Owner gets a membership with the system 'מנהל מערכת' (admin) role
    -- so role-based UI doesn't break. The role row was seeded by the
    -- earlier `seed_default_team_roles` trigger.
    insert into public.team_memberships (team_id, user_id, role_id)
      values (
        v_team_id,
        u.id,
        (select id from public.team_roles
          where workspace_user_id = u.id and name = 'מנהל מערכת'
          limit 1)
      )
      on conflict (team_id, user_id) do nothing;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- STEP 6 — New-user signup hook — create the personal team + owner
-- membership for every newly registered auth user.
-- ----------------------------------------------------------------------------
create or replace function public.on_auth_user_created_provision_team()
returns trigger language plpgsql security definer
set search_path = public
as $$
declare
  v_team_id   uuid;
  v_team_name text;
begin
  -- Profile row may not exist yet at trigger time (profile creation
  -- runs in a parallel trigger) so we default to "Team" — the user
  -- can rename later from team settings.
  v_team_name := 'Team';

  insert into public.teams (owner_user_id, name)
    values (new.id, v_team_name)
    returning id into v_team_id;

  -- Role seeding runs in a separate trigger; defer the admin
  -- membership until it has run. We re-fetch the admin role here —
  -- if it doesn't exist yet, leave role_id null and the team admin
  -- UI will pick up the owner relationship from `teams.owner_user_id`.
  insert into public.team_memberships (team_id, user_id, role_id)
    values (
      v_team_id,
      new.id,
      (select id from public.team_roles
        where workspace_user_id = new.id and name = 'מנהל מערכת'
        limit 1)
    )
    on conflict (team_id, user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_team on auth.users;
create trigger on_auth_user_created_team
  after insert on auth.users
  for each row execute function public.on_auth_user_created_provision_team();
