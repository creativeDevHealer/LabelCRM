-- ============================================================================
-- Phase 1 fix-up — the backfill inside 20260622120000 ran in the migration
-- session, but the INSERT into team_memberships goes through its
-- `self_insert_memberships` RLS policy which requires `user_id = auth.uid()`.
-- `auth.uid()` is NULL in a migration session, so on some Supabase
-- environments those INSERTs were silently skipped while the teams
-- INSERTs (which check `auth.uid() = owner_user_id` for the
-- `self_insert_teams` policy) were also skipped — leaving the schema in
-- place but the data missing.
--
-- This migration replays the provisioning logic through a SECURITY
-- DEFINER function so it bypasses RLS, and walks every existing
-- auth.users row. Idempotent — re-running is safe.
--
-- Also re-runs the new-user trigger setup so freshly-onboarded users
-- get the same treatment even if the earlier trigger creation lost a
-- row for any reason.
-- ============================================================================

-- Helper — provision a team + owner membership for the given user.
-- Security definer so it can write to teams + team_memberships even
-- though auth.uid() is null in a migration context.
create or replace function public.provision_personal_team(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_id   uuid;
  v_team_name text;
  v_role_id   uuid;
begin
  -- If they already own a team, just make sure they have a membership row
  -- and return early. Idempotent.
  select id into v_team_id
    from public.teams
    where owner_user_id = p_user_id
    order by created_at asc
    limit 1;

  if v_team_id is null then
    -- Look up a reasonable name from the profile.
    select coalesce(
             nullif(trim(p.company_name), ''),
             nullif(trim(p.full_name), ''),
             'Team'
           )
      into v_team_name
      from public.profiles p
      where p.id = p_user_id
      limit 1;
    if v_team_name is null or v_team_name = '' then
      v_team_name := 'Team';
    end if;

    insert into public.teams (owner_user_id, name)
      values (p_user_id, v_team_name)
      returning id into v_team_id;
  end if;

  -- Look up the admin role for this user's workspace. Safe to leave
  -- null if the role isn't seeded yet (the team_roles seeder may run
  -- in a later trigger).
  select id into v_role_id
    from public.team_roles
    where workspace_user_id = p_user_id and name = 'מנהל מערכת'
    limit 1;

  insert into public.team_memberships (team_id, user_id, role_id)
    values (v_team_id, p_user_id, v_role_id)
    on conflict (team_id, user_id) do nothing;

  return v_team_id;
end;
$$;

-- Replay across every existing auth user. The function is idempotent,
-- so users who already got fully provisioned by the earlier migration
-- (if any) are no-ops.
do $$
declare u record;
begin
  for u in select id from auth.users loop
    perform public.provision_personal_team(u.id);
  end loop;
end $$;

-- Repoint the new-signup trigger at the same helper so the future
-- code path matches the backfill exactly. The previous version
-- inlined the inserts; this version delegates to the helper so any
-- bug-fix lives in one place.
create or replace function public.on_auth_user_created_provision_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.provision_personal_team(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_team on auth.users;
create trigger on_auth_user_created_team
  after insert on auth.users
  for each row execute function public.on_auth_user_created_provision_team();
